import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { TOKEN_ENCRYPTION_KEY } from '$app/env/private';

const VERSION = 'v1';
let key: Buffer | undefined;

function getKey() {
	key ??= Buffer.from(TOKEN_ENCRYPTION_KEY, 'base64');
	return key;
}

/** AES-256-GCM. Output: v1.<iv>.<tag>.<ciphertext>, each part base64url. */
export function encrypt(plaintext: string): string;
export function encrypt(plaintext: string | null | undefined): string | null;
export function encrypt(plaintext: string | null | undefined): string | null {
	if (plaintext === null || plaintext === undefined || plaintext === '') return null;
	const iv = randomBytes(12);
	const cipher = createCipheriv('aes-256-gcm', getKey(), iv);
	const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
	return [VERSION, iv, cipher.getAuthTag(), ciphertext]
		.map((part) => (typeof part === 'string' ? part : part.toString('base64url')))
		.join('.');
}

/** Returns null for empty input, or when the value can't be decrypted with the current key. */
export function decrypt(sealed: string | null | undefined): string | null {
	if (!sealed) return null;
	const [version, iv, tag, ciphertext] = sealed.split('.');
	if (version !== VERSION || !iv || !tag || ciphertext === undefined) return null;
	try {
		const decipher = createDecipheriv('aes-256-gcm', getKey(), Buffer.from(iv, 'base64url'));
		decipher.setAuthTag(Buffer.from(tag, 'base64url'));
		return Buffer.concat([
			decipher.update(Buffer.from(ciphertext, 'base64url')),
			decipher.final()
		]).toString('utf8');
	} catch {
		return null;
	}
}

export function sha256(value: string) {
	return createHash('sha256').update(value).digest('hex');
}

export function randomToken(bytes = 32) {
	return randomBytes(bytes).toString('base64url');
}

/** Short random suffix for readable ids like proj_<time>_<suffix>. */
export function makeId(prefix: string) {
	return `${prefix}_${Date.now().toString(36)}${randomBytes(5).toString('hex')}`;
}
