import {
	UNIFIED_AIRTABLE_BASE_ID,
	UNIFIED_AIRTABLE_TABLE_ID,
	UNIFIED_AIRTABLE_TOKEN
} from '$app/env/private';
import { listRecords } from './airtable';
import { httpUrlOr } from '../validation';

export type UnifiedMatch = {
	recordId: string;
	program: string;
	codeUrl: string;
	playableUrl: string;
	hours: number | null;
	approvedAt: string | null;
	matchedOn: ('code' | 'playable')[];
};

export type DuplicateCheck =
	| { status: 'clear' | 'found'; matches: UnifiedMatch[] }
	| { status: 'unconfigured' | 'inconclusive'; matches: [] };

export const unifiedConfigured = () => Boolean(UNIFIED_AIRTABLE_TOKEN);

/**
 * Comparable form of a project link: lowercase, no scheme, www, query, hash, trailing
 * slash or .git. "https://GitHub.com/a/b.git/" and "github.com/a/b" are the same project.
 */
export function normalizeLink(raw: string) {
	let s = raw.trim().toLowerCase();
	if (!s) return '';
	s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/^www\./, '');
	s = s.split('#')[0]!.split('?')[0]!;
	s = s
		.replace(/\/+$/, '')
		.replace(/\.git$/, '')
		.replace(/\/+$/, '');
	return s;
}

/** Same project if equal, or one is the other plus a sub-path (repo vs repo/tree/main). */
export function sameProject(a: string, b: string) {
	if (!a || !b) return false;
	return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

/** Escapes a value for use inside a double-quoted Airtable formula string. */
export function formulaString(value: string) {
	return (
		value
			// eslint-disable-next-line no-control-regex
			.replace(/[\u0000-\u001f]/g, '')
			.replace(/\\/g, '\\\\')
			.replace(/"/g, '\\"')
	);
}

const cache = new Map<string, { at: number; result: DuplicateCheck }>();
const CACHE_MS = 5 * 60 * 1000;

const asString = (v: unknown): string =>
	Array.isArray(v)
		? v.map(asString).join(', ')
		: typeof v === 'string'
			? v
			: typeof v === 'number' || typeof v === 'boolean'
				? String(v)
				: '';

/**
 * Looks for the same code or playable link in the Unified YSWS database (projects already
 * paid out by any program). A match doesn't block approval; it tells the reviewer that
 * only time after that earlier grant can count.
 */
export async function findUnifiedDuplicates(links: {
	codeUrl: string;
	playableUrl: string;
}): Promise<DuplicateCheck> {
	if (!UNIFIED_AIRTABLE_TOKEN) return { status: 'unconfigured', matches: [] };
	const code = normalizeLink(links.codeUrl);
	const playable = normalizeLink(links.playableUrl);
	// Bare hosts like "github.com" would match everything.
	const needles = [code, playable].filter((n) => n.includes('/'));
	if (!needles.length) return { status: 'clear', matches: [] };

	const key = needles.join('|');
	const hit = cache.get(key);
	if (hit && Date.now() - hit.at < CACHE_MS) return hit.result;

	const clauses = needles.flatMap((n) => [
		`FIND("${formulaString(n)}", LOWER({Code URL}))`,
		`FIND("${formulaString(n)}", LOWER({Playable URL}))`
	]);
	try {
		const records = await listRecords(
			{
				token: UNIFIED_AIRTABLE_TOKEN,
				baseId: UNIFIED_AIRTABLE_BASE_ID,
				table: UNIFIED_AIRTABLE_TABLE_ID
			},
			{
				filterByFormula: `OR(${clauses.join(', ')})`,
				cellFormat: 'string',
				timeZone: 'UTC',
				userLocale: 'en-us'
			}
		);
		const matches: UnifiedMatch[] = [];
		for (const r of records) {
			const codeUrl = asString(r.fields['Code URL']);
			const playableUrl = asString(r.fields['Playable URL']);
			const program = asString(r.fields['YSWS–Name'] ?? r.fields['YSWS'] ?? r.fields['YSWS Name']);
			// Our own ships, under the old name and the new one.
			if (/pawgrammed|tailon/i.test(program)) continue;
			const nc = normalizeLink(codeUrl);
			const np = normalizeLink(playableUrl);
			const matchedOn: UnifiedMatch['matchedOn'] = [];
			if (needles.some((n) => sameProject(n, nc))) matchedOn.push('code');
			if (needles.some((n) => sameProject(n, np))) matchedOn.push('playable');
			if (!matchedOn.length) continue;
			const hours = Number(
				asString(r.fields['Override Hours Spent']) || asString(r.fields['Hours Spent'])
			);
			matches.push({
				recordId: r.id,
				program: program || 'Unknown program',
				// Other programs' links are untrusted; only http(s) ones are ever shown as links.
				codeUrl: httpUrlOr(codeUrl),
				playableUrl: httpUrlOr(playableUrl),
				hours: Number.isFinite(hours) && hours > 0 ? hours : null,
				approvedAt: asString(r.fields['Approved At']) || null,
				matchedOn
			});
		}
		const result: DuplicateCheck = { status: matches.length ? 'found' : 'clear', matches };
		cache.set(key, { at: Date.now(), result });
		return result;
	} catch (err) {
		console.error('Unified duplicate check failed:', (err as Error).message);
		return { status: 'inconclusive', matches: [] };
	}
}
