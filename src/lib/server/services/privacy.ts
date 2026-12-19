import { sql } from 'drizzle-orm';
import { db } from '../db';
import { encrypt } from '../crypto';

/**
 * Personal details that are encrypted at rest: [table, primary key, column]. New values are
 * sealed as they are written (see the column types in db/schema.ts); this list is for rows saved
 * before that, and for anything an older release wrote while a deploy was rolling out.
 */
const SEALED_COLUMNS = [
	['users', 'id', 'birthday'],
	['users', 'id', 'phone'],
	['users', 'id', 'address'],
	['orders', 'id', 'address'],
	['ysws_submissions', 'id', 'payload'],
	['ari_deliveries', 'delivery_id', 'payload']
] as const;

/** Encrypts whatever is still stored as plain text. Safe to run again: sealed rows are skipped. */
export async function encryptStoredDetails() {
	let sealed = 0;
	for (const [table, key, column] of SEALED_COLUMNS) {
		const t = sql.identifier(table);
		const k = sql.identifier(key);
		const c = sql.identifier(column);
		for (;;) {
			const rows = await db.execute<{ key: string; value: string }>(
				sql`select ${k}::text as key, ${c} as value from ${t}
					where ${c} is not null and ${c} <> '' and ${c} !~ '^v[0-9]+[.]' limit 200`
			);
			if (!rows.length) break;
			for (const row of rows) {
				// Only if it still holds what was read, so a newer write is never overwritten.
				await db.execute(
					sql`update ${t} set ${c} = ${encrypt(row.value)}
						where ${k}::text = ${row.key} and ${c} = ${row.value}`
				);
				sealed++;
			}
		}
	}
	return { sealed };
}

/** How long a review webhook's full body is kept: long enough to sort out any mix-up. */
const ARI_PAYLOAD_DAYS = 30;

/**
 * Empties old Ari webhook bodies (they carry the maker's details). The row itself stays, since
 * its delivery id is what stops a retry being applied twice. A held approval keeps its body
 * until an admin applies it.
 */
export async function trimAriPayloads() {
	const trimmed = await db.execute(
		sql`update ari_deliveries set payload = ${encrypt('{}')}
			where created_at < now() - make_interval(days => ${ARI_PAYLOAD_DAYS})
			and outcome <> 'held_ineligible' and outcome <> '' and length(payload) > 100
			returning delivery_id`
	);
	return { trimmed: trimmed.length };
}
