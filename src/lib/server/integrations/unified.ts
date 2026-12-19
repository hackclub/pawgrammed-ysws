import {
	UNIFIED_AIRTABLE_BASE_ID,
	UNIFIED_AIRTABLE_TABLE_ID,
	UNIFIED_AIRTABLE_TOKEN
} from '$app/env/private';
import { listRecords } from './airtable';
import { fetchWithTimeout, readJson } from '../http';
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

/**
 * Where the check looks. With a read-only token it searches the Unified base itself and finds
 * links inside longer ones. Without one it asks Airbridge, Hack Club's public read API for the
 * same table, which needs no token but only compares whole links (`exactOnly`).
 */
export type UnifiedSource = 'airtable' | 'airbridge';

export type DuplicateCheck =
	| { status: 'clear' | 'found'; matches: UnifiedMatch[]; exactOnly: boolean }
	| { status: 'inconclusive'; matches: []; exactOnly: boolean };

export const unifiedSource = (): UnifiedSource =>
	UNIFIED_AIRTABLE_TOKEN ? 'airtable' : 'airbridge';

const AIRBRIDGE_URL =
	'https://airbridge.hackclub.com/v0.1/Unified%20YSWS%20Projects%20DB/Approved%20Projects';
const AIRBRIDGE_FIELDS = ['Code URL', 'Playable URL', 'Hours Spent', 'YSWS–Name', 'Approved At'];
const AIRBRIDGE_TIMEOUT_MS = 12_000;
/** Airbridge refuses formulas over 4000 characters, and each link is written out 14 times. */
const AIRBRIDGE_MAX_LINK = 100;

/**
 * Airbridge's formulas only allow whole-value comparisons (no FIND), so each link is tried in
 * the ways people usually write it.
 */
export function exactVariants(normalized: string) {
	return [
		`https://${normalized}`,
		`https://${normalized}/`,
		`https://${normalized}.git`,
		`https://www.${normalized}`,
		`https://www.${normalized}/`,
		`http://${normalized}`,
		`http://${normalized}/`
	];
}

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
const CACHE_MAX = 500;
const CACHE_MS = 5 * 60 * 1000;

const asString = (v: unknown): string =>
	Array.isArray(v)
		? v.map(asString).join(', ')
		: typeof v === 'string'
			? v
			: typeof v === 'number' || typeof v === 'boolean'
				? String(v)
				: '';

type UnifiedRow = { id: string; fields: Record<string, unknown> };

function toMatches(records: UnifiedRow[], needles: string[]): UnifiedMatch[] {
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
	return matches;
}

async function searchAirtable(needles: string[]): Promise<UnifiedRow[]> {
	const clauses = needles.flatMap((n) => [
		`FIND("${formulaString(n)}", LOWER({Code URL}))`,
		`FIND("${formulaString(n)}", LOWER({Playable URL}))`
	]);
	return listRecords(
		{
			token: UNIFIED_AIRTABLE_TOKEN!,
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
}

/** Null when none of the links can be put in an Airbridge formula. */
async function searchAirbridge(needles: string[]): Promise<UnifiedRow[] | null> {
	// Quotes and backslashes can't be relied on inside Airbridge's own formula parser.
	const usable = needles.filter((n) => n.length <= AIRBRIDGE_MAX_LINK && !/["\\]/.test(n));
	if (!usable.length) return null;
	const clauses = usable.flatMap((n) =>
		exactVariants(n).flatMap((v) => [
			`LOWER({Code URL})="${formulaString(v)}"`,
			`LOWER({Playable URL})="${formulaString(v)}"`
		])
	);
	const url = new URL(AIRBRIDGE_URL);
	url.searchParams.set(
		'select',
		JSON.stringify({
			maxRecords: 50,
			fields: AIRBRIDGE_FIELDS,
			filterByFormula: `OR(${clauses.join(',')})`
		})
	);
	const res = await fetchWithTimeout(url, {}, AIRBRIDGE_TIMEOUT_MS);
	if (!res.ok) throw new Error(`Airbridge HTTP ${res.status}`);
	const rows = await readJson<UnifiedRow[]>(res);
	if (!Array.isArray(rows)) throw new Error('Airbridge did not return a list');
	return rows.filter((r) => r && typeof r.id === 'string' && r.fields);
}

/**
 * Looks for the same code or playable link in the Unified YSWS database (projects already
 * paid out by any program). On the review page a match is a warning; approving one needs a
 * duplicate justification (see approvalProblems), since only time after that earlier grant
 * can count.
 */
export async function findUnifiedDuplicates(links: {
	codeUrl: string;
	playableUrl: string;
}): Promise<DuplicateCheck> {
	const source = unifiedSource();
	const exactOnly = source === 'airbridge';
	const code = normalizeLink(links.codeUrl);
	const playable = normalizeLink(links.playableUrl);
	// Bare hosts like "github.com" would match everything.
	const needles = [...new Set([code, playable].filter((n) => n.includes('/')))];
	if (!needles.length) return { status: 'clear', matches: [], exactOnly };

	const key = `${source}|${needles.join('|')}`;
	const hit = cache.get(key);
	if (hit && Date.now() - hit.at < CACHE_MS) return hit.result;

	try {
		const records =
			source === 'airtable' ? await searchAirtable(needles) : await searchAirbridge(needles);
		if (!records) return { status: 'inconclusive', matches: [], exactOnly };
		const matches = toMatches(records, needles);
		const result: DuplicateCheck = {
			status: matches.length ? 'found' : 'clear',
			matches,
			exactOnly
		};
		// Bounded: drop what has expired, and the oldest entries past the cap.
		for (const [k, v] of cache) if (Date.now() - v.at >= CACHE_MS) cache.delete(k);
		while (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
		cache.set(key, { at: Date.now(), result });
		return result;
	} catch (err) {
		console.error('Unified duplicate check failed:', (err as Error).message);
		return { status: 'inconclusive', matches: [], exactOnly };
	}
}
