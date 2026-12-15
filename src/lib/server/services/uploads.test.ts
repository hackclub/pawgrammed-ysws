import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db';
import { projects, uploads } from '../db/schema';
import { makeUser, resetDatabase } from '../testing/db';
import {
	DAILY_UPLOADS,
	deleteOrphanUploads,
	isAllowedScreenshotUrl,
	sniffImage,
	storeScreenshot
} from './uploads';

describe('sniffImage', () => {
	it('recognises real image bytes', () => {
		expect(
			sniffImage(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]))
		).toBe('png');
		expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpg');
		expect(sniffImage(Buffer.from('GIF89a......'))).toBe('gif');
		expect(sniffImage(Buffer.from('RIFF\0\0\0\0WEBP'))).toBe('webp');
	});
	it('rejects anything else, whatever it claims to be', () => {
		expect(sniffImage(Buffer.from('<html><script>'))).toBeNull();
		expect(sniffImage(new Uint8Array())).toBeNull();
	});
});

describe('isAllowedScreenshotUrl', () => {
	it('only accepts our uploads and the Hack Club CDN', () => {
		expect(isAllowedScreenshotUrl('')).toBe(true);
		expect(isAllowedScreenshotUrl('http://localhost:5173/uploads/screenshots/a.png')).toBe(true);
		expect(isAllowedScreenshotUrl('/uploads/screenshots/a.png')).toBe(true);
		expect(isAllowedScreenshotUrl('https://cdn.hackclub.com/abc/shot.png')).toBe(true);
		expect(
			isAllowedScreenshotUrl('https://pawgrammed.hackclub.com/uploads/screenshots/a.png')
		).toBe(true);
		expect(isAllowedScreenshotUrl('https://pawgrammed.hackclub.com/other/a.png')).toBe(false);
		expect(isAllowedScreenshotUrl('https://evil.example/shot.png')).toBe(false);
		expect(isAllowedScreenshotUrl('javascript:alert(1)')).toBe(false);
	});
});

describe('upload limits and cleanup', () => {
	beforeEach(resetDatabase);

	const png = () =>
		new File(
			[new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])],
			'a.png'
		);

	it('caps screenshots per person per day', async () => {
		const user = await makeUser();
		for (let i = 0; i < DAILY_UPLOADS; i++)
			expect((await storeScreenshot(png(), user.id)).ok).toBe(true);
		expect(await storeScreenshot(png(), user.id)).toMatchObject({ ok: false });
	});

	it('removes day-old uploads that no project uses, and keeps used ones', async () => {
		const user = await makeUser();
		const old = new Date(Date.now() - 2 * 24 * 60 * 60_000);
		const bytes = Buffer.from([1]);
		await db.insert(uploads).values([
			{ name: 'used.png', mime: 'image/png', data: bytes, userId: user.id, createdAt: old },
			{ name: 'orphan.png', mime: 'image/png', data: bytes, userId: user.id, createdAt: old },
			{ name: 'fresh.png', mime: 'image/png', data: bytes, userId: user.id }
		]);
		await db.insert(projects).values({
			id: 'p',
			userId: user.id,
			title: 'P',
			screenshotUrl: 'http://localhost:5180/uploads/screenshots/used.png'
		});
		expect(await deleteOrphanUploads()).toEqual({ removed: 1 });
		const left = await db.select({ name: uploads.name }).from(uploads);
		expect(left.map((u) => u.name).sort()).toEqual(['fresh.png', 'used.png']);
	});
});
