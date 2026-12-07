import {
	AIRTABLE_API_URL,
	AIRTABLE_BASE_ID,
	AIRTABLE_TABLE_ID,
	AIRTABLE_TOKEN
} from '$app/env/private';
import { fetchWithTimeout, readJson } from '../http';

export type AirtableConfig = { token: string; baseId: string; table: string };

export function programAirtable(): AirtableConfig | null {
	return AIRTABLE_TOKEN && AIRTABLE_BASE_ID && AIRTABLE_TABLE_ID
		? { token: AIRTABLE_TOKEN, baseId: AIRTABLE_BASE_ID, table: AIRTABLE_TABLE_ID }
		: null;
}

const RECORD_ID = /^rec[A-Za-z0-9]{14}$/;
export const isRecordId = (id: string | null | undefined): id is string =>
	typeof id === 'string' && RECORD_ID.test(id);

type Fields = Record<string, unknown>;
type Result = { ok: true; id: string } | { ok: false; missing?: boolean; error: string };

function url(cfg: AirtableConfig, recordId?: string) {
	return `${AIRTABLE_API_URL}/${cfg.baseId}/${encodeURIComponent(cfg.table)}${recordId ? `/${recordId}` : ''}`;
}

async function failure(res: Response): Promise<Result> {
	const body = await res.text().catch(() => '');
	if (res.status === 404 || body.includes('ROW_DOES_NOT_EXIST') || body.includes('NOT_FOUND')) {
		return { ok: false, missing: true, error: 'The Airtable record no longer exists.' };
	}
	return { ok: false, error: `Airtable HTTP ${res.status}: ${body.slice(0, 500)}` };
}

export async function createRecord(cfg: AirtableConfig, fields: Fields): Promise<Result> {
	const res = await fetchWithTimeout(url(cfg), {
		method: 'POST',
		headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' },
		body: JSON.stringify({ fields, typecast: false })
	});
	if (!res.ok) return failure(res);
	const data = await readJson<{ id?: string }>(res);
	return isRecordId(data?.id)
		? { ok: true, id: data.id }
		: { ok: false, error: 'Airtable did not return a record id.' };
}

export async function updateRecord(
	cfg: AirtableConfig,
	recordId: string,
	fields: Fields
): Promise<Result> {
	const res = await fetchWithTimeout(url(cfg, recordId), {
		method: 'PATCH',
		headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' },
		body: JSON.stringify({ fields })
	});
	return res.ok ? { ok: true, id: recordId } : failure(res);
}

export async function deleteRecord(cfg: AirtableConfig, recordId: string): Promise<Result> {
	const res = await fetchWithTimeout(url(cfg, recordId), {
		method: 'DELETE',
		headers: { Authorization: `Bearer ${cfg.token}` }
	});
	if (res.ok || res.status === 404) return { ok: true, id: recordId };
	return failure(res);
}

export async function getRecord(cfg: AirtableConfig, recordId: string) {
	const res = await fetchWithTimeout(
		url(cfg, recordId),
		{ headers: { Authorization: `Bearer ${cfg.token}` } },
		8_000
	);
	if (!res.ok) return null;
	return (await readJson<{ fields?: Fields }>(res))?.fields ?? null;
}

/** Lists records matching a formula, following pagination. */
export async function listRecords(
	cfg: AirtableConfig,
	params: Record<string, string>,
	maxPages = 5
) {
	const records: { id: string; fields: Fields }[] = [];
	let offset: string | undefined;
	for (let page = 0; page < maxPages; page++) {
		const search = new URLSearchParams({
			pageSize: '100',
			...params,
			...(offset ? { offset } : {})
		});
		const res = await fetchWithTimeout(
			`${url(cfg)}?${search}`,
			{ headers: { Authorization: `Bearer ${cfg.token}` } },
			10_000
		);
		if (!res.ok) throw new Error(`Airtable HTTP ${res.status}`);
		const data = await readJson<{ records?: { id: string; fields: Fields }[]; offset?: string }>(
			res
		);
		records.push(...(data?.records ?? []));
		offset = data?.offset;
		if (!offset) break;
	}
	return records;
}
