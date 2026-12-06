import { describe, expect, it } from 'vitest';
import { decrypt, encrypt, sha256 } from './crypto';

describe('token encryption', () => {
	it('round-trips and never stores the plaintext', () => {
		const sealed = encrypt('secret-token');
		expect(sealed).not.toContain('secret-token');
		expect(sealed.startsWith('v1.')).toBe(true);
		expect(decrypt(sealed)).toBe('secret-token');
	});

	it('uses a fresh IV every time', () => {
		expect(encrypt('same')).not.toBe(encrypt('same'));
	});

	it('rejects tampered or foreign values', () => {
		const sealed = encrypt('secret-token');
		const parts = sealed.split('.');
		parts[3] = Buffer.from('tampered').toString('base64url');
		expect(decrypt(parts.join('.'))).toBeNull();
		expect(decrypt('plaintext-token')).toBeNull();
		expect(decrypt(null)).toBeNull();
	});

	it('treats empty values as no token', () => {
		expect(encrypt('')).toBeNull();
		expect(encrypt(null)).toBeNull();
	});

	it('hashes deterministically', () => {
		expect(sha256('a')).toBe(sha256('a'));
		expect(sha256('a')).toHaveLength(64);
	});
});
