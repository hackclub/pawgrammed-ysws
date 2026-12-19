import { eq, sql } from 'drizzle-orm';
import { CDN_TOKEN, PUBLIC_URL } from '$app/env/private';
import { LEGACY_ORIGINS } from '#lib/server/domains.ts';
import { db } from '../db';
import { rateCounters, uploads } from '../db/schema';
import { makeId } from '../crypto';
import { fetchWithTimeout, readJson } from '../http';

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
/** Per person per day, so one account can't fill the database or use the CDN as free hosting. */
export const DAILY_UPLOADS = 20;

const MIME: Record<string, string> = {
	png: 'image/png',
	jpg: 'image/jpeg',
	gif: 'image/gif',
	webp: 'image/webp'
};

/** What the bytes really are. The browser's claimed type and filename are ignored. */
export function sniffImage(bytes: Uint8Array): keyof typeof MIME | null {
	const b = Buffer.from(bytes.subarray(0, 12));
	if (
		b.length >= 8 &&
		b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
	)
		return 'png';
	if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
	if (b.length >= 6 && /^GIF8[79]a$/.test(b.subarray(0, 6).toString('latin1'))) return 'gif';
	if (
		b.length >= 12 &&
		b.subarray(0, 4).toString('latin1') === 'RIFF' &&
		b.subarray(8, 12).toString('latin1') === 'WEBP'
	)
		return 'webp';
	return null;
}

/** A WebP with the animation flag set (VP8X chunk). HQ wants a still screenshot. */
export function isAnimatedWebp(bytes: Uint8Array): boolean {
	const b = Buffer.from(bytes.subarray(0, 21));
	return (
		b.length >= 21 &&
		b.subarray(0, 4).toString('latin1') === 'RIFF' &&
		b.subarray(8, 16).toString('latin1') === 'WEBPVP8X' &&
		(b[20]! & 0x02) !== 0
	);
}

/**
 * Counts one more use of `key` and returns the total in the current window. Kept in Postgres, so
 * the count survives restarts and is shared by every instance (the in-memory limiter is neither).
 */
export async function countInWindow(key: string, windowMs: number) {
	const resetAt = new Date(Date.now() + windowMs);
	const [row] = await db
		.insert(rateCounters)
		.values({ key, count: 1, resetAt })
		.onConflictDoUpdate({
			target: rateCounters.key,
			set: {
				count: sql`case when ${rateCounters.resetAt} < now() then 1 else ${rateCounters.count} + 1 end`,
				resetAt: sql`case when ${rateCounters.resetAt} < now() then ${resetAt.toISOString()}::timestamptz else ${rateCounters.resetAt} end`
			}
		})
		.returning({ count: rateCounters.count });
	return row?.count ?? 1;
}

export type UploadResult = { ok: true; url: string } | { ok: false; error: string };

/**
 * Stores a screenshot. With CDN_TOKEN set it goes to the Hack Club CDN (permanent public
 * URL); otherwise it's kept in Postgres and served from /uploads/screenshots/<name>.
 */
export async function storeScreenshot(file: File, userId: string): Promise<UploadResult> {
	if ((await countInWindow(`uploads-day:${userId}`, 24 * 60 * 60_000)) > DAILY_UPLOADS)
		return { ok: false, error: `That's ${DAILY_UPLOADS} screenshots today. Try again tomorrow.` };
	if (file.size === 0) return { ok: false, error: 'That file is empty.' };
	if (file.size > MAX_UPLOAD_BYTES) return { ok: false, error: 'Screenshots can be at most 5 MB.' };
	const bytes = new Uint8Array(await file.arrayBuffer());
	const ext = sniffImage(bytes);
	if (!ext || ext === 'gif' || isAnimatedWebp(bytes))
		return { ok: false, error: 'Screenshots must be still PNG, JPG or WebP images.' };
	const name = `${makeId('screenshot')}.${ext}`;

	if (CDN_TOKEN) {
		const form = new FormData();
		form.append('file', new Blob([bytes], { type: MIME[ext] }), name);
		try {
			const res = await fetchWithTimeout(
				'https://cdn.hackclub.com/api/v4/upload',
				{ method: 'POST', headers: { Authorization: `Bearer ${CDN_TOKEN}` }, body: form },
				30_000
			);
			const data = await readJson<{ url?: string; code?: string }>(res);
			if (res.ok && data?.url?.startsWith('https://')) return { ok: true, url: data.url };
			console.error('CDN upload failed:', res.status, data?.code);
		} catch (err) {
			console.error('CDN upload failed:', (err as Error).message);
		}
		return { ok: false, error: 'The upload failed. Please try again.' };
	}

	await db.insert(uploads).values({ name, mime: MIME[ext]!, data: Buffer.from(bytes), userId });
	return { ok: true, url: `${PUBLIC_URL}/uploads/screenshots/${name}` };
}

/** Hourly: drops stored screenshots that no project uses a day after they were uploaded. */
export async function deleteOrphanUploads() {
	const removed = await db.execute(sql`
		delete from ${uploads} u
		where u.created_at < now() - interval '1 day'
		and not exists (
			select 1 from projects p
			where p.screenshot_url like '%/uploads/screenshots/' || u.name
		)`);
	await db.execute(sql`delete from ${rateCounters} where reset_at < now()`);
	return { removed: removed.count };
}

export async function getUpload(name: string) {
	if (!/^[\w.-]+$/.test(name)) return null;
	const [row] = await db.select().from(uploads).where(eq(uploads.name, name));
	return row ?? null;
}

/** Screenshot links must be our own uploads or on the Hack Club CDN. */
export function isAllowedScreenshotUrl(url: string) {
	if (!url) return true;
	try {
		const u = new URL(url, PUBLIC_URL);
		const ours = u.origin === PUBLIC_URL || LEGACY_ORIGINS.includes(u.origin);
		if (ours && /^\/uploads\/screenshots\/[\w.-]+$/.test(u.pathname)) return true;
		return u.protocol === 'https:' && u.hostname === 'cdn.hackclub.com';
	} catch {
		return false;
	}
}
