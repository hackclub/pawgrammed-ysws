import { z } from 'zod';

/** Trimmed string, cut to a maximum length. Missing becomes ''. */
export const text = (max: number) =>
	z
		.string()
		.optional()
		.transform((v) => (v ?? '').trim().slice(0, max));

/** An http(s) URL, or '' when empty. */
export const optionalHttpUrl = z
	.string()
	.optional()
	.transform((v) => (v ?? '').trim())
	.refine((v) => v === '' || isHttpUrl(v), { message: 'Links must start with http:// or https://' })
	.transform((v) => v.slice(0, 2000));

export function isHttpUrl(value: string) {
	try {
		const url = new URL(value);
		return url.protocol === 'http:' || url.protocol === 'https:';
	} catch {
		return false;
	}
}

/** The URL if it is http(s), else ''. Use before rendering any stored or third-party link. */
export const httpUrlOr = (value: string | null | undefined) =>
	value && isHttpUrl(value) ? value : '';

/** Checkbox / boolean-ish form values. */
export const checkbox = z
	.union([z.string(), z.boolean()])
	.optional()
	.transform((v) => v === true || v === 'on' || v === 'true' || v === '1');

/** Comma separated or repeated form values → unique, trimmed list. */
export function uniqueList(values: string[], maxItems: number, maxLength: number) {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const raw of values.flatMap((v) => v.split(','))) {
		const value = raw.trim().slice(0, maxLength);
		const key = value.toLowerCase();
		if (!value || seen.has(key)) continue;
		seen.add(key);
		out.push(value);
		if (out.length >= maxItems) break;
	}
	return out;
}

/** Reads FormData into a plain object; repeated keys become arrays. */
export function formToObject(form: FormData) {
	const out: Record<string, string | string[]> = {};
	for (const [key, value] of form.entries()) {
		if (typeof value !== 'string') continue;
		const existing = out[key];
		if (existing === undefined) out[key] = value;
		else if (Array.isArray(existing)) existing.push(value);
		else out[key] = [existing, value];
	}
	return out;
}

/** First validation message, for showing next to a form. */
export function firstIssue(error: z.ZodError) {
	return error.issues[0]?.message ?? 'Some of the details look wrong.';
}

/** Redirect targets after login must stay on this site. */
export function safeReturnTo(value: unknown, fallback = '/dashboard') {
	const s = typeof value === 'string' ? value : '';
	// Browsers drop tabs and newlines and treat \ as /, so "/\t/evil.com" would mean //evil.com.
	const unsafe = [...s].some((c) => c.charCodeAt(0) < 0x20 || c === '\x7f' || c === '\\');
	return s.startsWith('/') && !s.startsWith('//') && !unsafe ? s : fallback;
}
