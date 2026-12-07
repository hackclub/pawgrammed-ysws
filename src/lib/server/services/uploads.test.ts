import { describe, expect, it } from 'vitest';
import { isAllowedScreenshotUrl, sniffImage } from './uploads';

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
		expect(isAllowedScreenshotUrl('https://evil.example/shot.png')).toBe(false);
		expect(isAllowedScreenshotUrl('javascript:alert(1)')).toBe(false);
	});
});
