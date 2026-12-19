import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { DATABASE_URL } from '$app/env/private';
import { db } from './db';
import * as schema from './db/schema';
import { sha256 } from './crypto';
import { encryptStoredDetails } from './services/privacy';
import { avatarOrNull } from './services/users';
import { httpUrlOr } from './validation';

const MIGRATION_LOCK = 734_221_901;
const IMPORT_ID = 'pawgrammed_store_v1';

/**
 * Applies pending migrations, then imports the old JSON-blob data once. A Postgres
 * advisory lock makes this safe when more than one instance starts at the same time.
 */
export async function migrateDatabase(migrationsFolder = 'drizzle') {
	// One connection only, so the advisory lock and the migration share a session.
	const conn = postgres(DATABASE_URL, { max: 1, onnotice: () => {} });
	try {
		await conn`select pg_advisory_lock(${MIGRATION_LOCK})`;
		await migrate(drizzle(conn, { schema }), { migrationsFolder });
		await importLegacyStore();
		await encryptStoredDetails();
	} finally {
		await conn`select pg_advisory_unlock(${MIGRATION_LOCK})`.catch(() => {});
		await conn.end();
	}
}

type Json = Record<string, unknown>;
const str = (v: unknown, max = 5000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const date = (v: unknown) => {
	if (typeof v !== 'string' && typeof v !== 'number') return null;
	const d = new Date(v);
	return Number.isNaN(d.getTime()) ? null : d;
};
const dateOnly = (v: unknown) => {
	const s = str(v, 40);
	return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const LEDGER_REASONS: Record<string, (typeof schema.pawsLedger.$inferInsert)['reason']> = {
	project_approval: 'project_approval',
	project_adjustment: 'project_adjustment',
	project_revoked: 'project_revoked',
	shop_order: 'shop_order',
	order_cancelled_maker: 'order_refund',
	order_cancelled_admin: 'order_refund',
	manual_grant: 'manual_grant',
	manual_deduct: 'manual_deduct',
	dev_faucet: 'manual_grant'
};

const STATUSES = new Set(['draft', 'submitted', 'changes_requested', 'approved', 'rejected']);
const SUB_STATES = new Set([
	'queued',
	'blocked',
	'sent',
	'unified_synced',
	'error',
	'needs_manual_fix',
	'revoked'
]);

/**
 * One-time copy from the old `pawgrammed_store` table (one JSONB value per data set) into
 * the real tables. The old table is left as it was, so a rollback loses nothing.
 */
export async function importLegacyStore() {
	const [done] = await db
		.select()
		.from(schema.legacyImports)
		.where(sql`${schema.legacyImports.id} = ${IMPORT_ID}`);
	if (done) return null;
	const exists = await db.execute<{ t: string | null }>(
		sql`select to_regclass('public.pawgrammed_store')::text as t`
	);
	if (!exists[0]?.t) {
		await db
			.insert(schema.legacyImports)
			.values({ id: IMPORT_ID, summary: { skipped: 1 } })
			.onConflictDoNothing();
		return null;
	}
	const rows = await db.execute<{ key: string; value: unknown }>(
		sql`select key, value from pawgrammed_store`
	);
	const store = new Map(rows.map((r) => [r.key, r.value]));
	const list = (key: string) => (Array.isArray(store.get(key)) ? (store.get(key) as Json[]) : []);
	const summary: Record<string, number> = {};

	await db.transaction(async (tx) => {
		const userIds = new Set<string>();
		for (const u of list('users')) {
			const hcaId = str(u.hca_id, 200);
			const id = str(u.id, 64);
			if (!hcaId || !UUID.test(id)) continue;
			const a = (u.address ?? null) as Json | null;
			const address =
				a && (str(a.line1) || str(a.city) || str(a.country))
					? {
							name: str(a.name, 80),
							line1: str(a.line1, 120),
							line2: str(a.line2, 120),
							city: str(a.city, 80),
							state: str(a.state, 80),
							postalCode: str(a.postal_code ?? a.postcode, 30),
							country: str(a.country, 80)
						}
					: null;
			await tx
				.insert(schema.users)
				.values({
					id,
					hcaId,
					email: str(u.email, 320).toLowerCase(),
					firstName: str(u.first_name, 100),
					lastName: str(u.last_name, 100),
					name: str(u.name, 200),
					nickname: str(u.nickname, 40),
					slackId: str(u.slack_id, 40) || null,
					slackHandle: str(u.slack_handle, 80),
					// The old app stored its relative Rex fallback here; that is shown by default now.
					avatarUrl: avatarOrNull(str(u.avatar_url, 2000)),
					role: u.role === 'Admin' ? 'admin' : 'maker',
					verificationStatus: str(u.verification_status, 40) || null,
					yswsEligible: u.ysws_eligible === true,
					birthday: dateOnly(u.birthday),
					phone: str(u.phone_number, 40) || null,
					address,
					// Tokens were never carried over to Orchard; users reconnect Hackatime.
					hackatimeId:
						typeof u.hackatime_id === 'string' || typeof u.hackatime_id === 'number'
							? String(u.hackatime_id)
							: null,
					hackatimeGithub: str(u.hackatime_github, 100) || null,
					createdAt: date(u.created_at) ?? new Date(),
					lastLoginAt: date(u.last_login_at)
				})
				.onConflictDoNothing();
			userIds.add(id);
			for (const n of Array.isArray(u.notifications) ? (u.notifications as Json[]) : []) {
				await tx.insert(schema.notifications).values({
					userId: id,
					type: str(n.type, 40) || 'notice',
					title: str(n.title, 200) || 'Notice',
					message: str(n.message, 2000),
					createdAt: date(n.created_at) ?? new Date()
				});
			}
		}
		summary.users = userIds.size;

		const sessions = (store.get('sessions') ?? {}) as Record<string, Json>;
		let sessionCount = 0;
		for (const [key, s] of Object.entries(sessions)) {
			const userId = str(s?.userId, 64);
			const created = date(s?.createdAt);
			if (!userIds.has(userId) || !created) continue;
			const expires = new Date(created.getTime() + 30 * 24 * 60 * 60 * 1000);
			if (expires < new Date()) continue;
			// Older sessions were keyed by the raw cookie value, newer ones by its SHA-256.
			const tokenHash = /^[0-9a-f]{64}$/.test(key) ? key : sha256(key);
			await tx
				.insert(schema.sessions)
				.values({ tokenHash, userId, createdAt: created, expiresAt: expires })
				.onConflictDoNothing();
			sessionCount++;
		}
		summary.sessions = sessionCount;

		const items = list('shop_items');
		const itemIds = new Set<string>();
		for (const [i, it] of items.entries()) {
			const id = str(it.id, 100);
			const price = Math.round(num(it.price));
			if (!id || price <= 0) continue;
			await tx
				.insert(schema.shopItems)
				.values({
					id,
					position: i + 1,
					name: str(it.name, 100),
					description: str(it.desc ?? it.description, 1000),
					image: str(it.image, 2000),
					price,
					hours: Math.max(0, Math.round(num(it.hours))),
					variants: Array.isArray(it.variants)
						? it.variants.map((v) => str(v, 60)).filter(Boolean)
						: [],
					inStock: it.in_stock !== false
				})
				.onConflictDoNothing();
			itemIds.add(id);
		}
		summary.shopItems = itemIds.size;

		const projectIds = new Set<string>();
		for (const p of list('projects')) {
			const id = str(p.id, 100);
			const userId = str(p.user_id, 64);
			if (!id || !userIds.has(userId)) continue;
			const status = STATUSES.has(str(p.status))
				? (str(p.status) as schema.Project['status'])
				: 'draft';
			const tags = Array.isArray(p.hackatime_projects)
				? p.hackatime_projects.map((t) => str(t, 100)).filter(Boolean)
				: str(p.hackatime_project)
						.split(',')
						.map((t) => t.trim())
						.filter(Boolean);
			await tx
				.insert(schema.projects)
				.values({
					id,
					userId,
					title: str(p.title, 200) || 'Untitled',
					description: str(p.description),
					repoUrl: httpUrlOr(str(p.repo_url, 2000)),
					demoUrl: httpUrlOr(str(p.demo_url, 2000)),
					screenshotUrl: str(p.screenshot_url, 2000),
					aiDeclaration: str(p.ai_declaration),
					isPriorProject: p.is_prior_project === true,
					updateDescription: str(p.update_description),
					hackatimeProjects: tags,
					secondsLogged: Math.max(
						0,
						Math.round(num(p.seconds_logged ?? num(p.hours_logged) * 3600))
					),
					status,
					approvedMinutes: Math.max(0, Math.round(num(p.hours_approved) * 60)),
					noteToMaker: str(p.note_to_maker ?? p.feedback),
					duplicateJustification: str(p.duplicate_justification),
					createdAt: date(p.created_at) ?? new Date(),
					submittedAt: date(p.submitted_at),
					decidedAt: date(p.decided_at)
				})
				.onConflictDoNothing();
			projectIds.add(id);
		}
		summary.projects = projectIds.size;

		const orderIds = new Set<string>();
		for (const o of list('orders')) {
			const id = str(o.id, 100);
			const userId = str(o.user_id, 64);
			const itemId = str(o.item_id, 100);
			if (!id || !userIds.has(userId) || !itemIds.has(itemId)) continue;
			const quantity = Math.min(10, Math.max(1, Math.round(num(o.quantity) || 1)));
			const unitPrice = Math.max(1, Math.round(num(o.unit_price)));
			const status = ['pending', 'shipped', 'cancelled'].includes(str(o.status))
				? (str(o.status) as schema.Order['status'])
				: 'pending';
			await tx
				.insert(schema.orders)
				.values({
					id,
					userId,
					itemId,
					itemName: str(o.item_name, 100),
					itemImage: str(o.item_image, 2000),
					variant: str(o.variant, 60) || 'Default',
					quantity,
					unitPrice,
					totalPaws: unitPrice * quantity,
					address: str(o.address, 300) || '(not recorded)',
					notes: str(o.notes, 500),
					status,
					trackingNumber: str(o.tracking_number, 200),
					createdAt: date(o.created_at) ?? new Date(),
					cancelledAt: date(o.cancelled_at),
					cancelledBy:
						o.cancelled_by === 'admin' ? 'admin' : o.cancelled_by === 'maker' ? 'maker' : null
				})
				.onConflictDoNothing();
			orderIds.add(id);
		}
		summary.orders = orderIds.size;

		let ledgerCount = 0;
		const ledgerSums = new Map<string, number>();
		for (const e of list('paws_ledger')) {
			const userId = str(e.user_id, 64);
			const delta = Math.round(num(e.delta));
			const reason = LEDGER_REASONS[str(e.reason, 40)];
			if (!userIds.has(userId) || !delta || !reason) continue;
			await tx.insert(schema.pawsLedger).values({
				userId,
				delta,
				reason,
				projectId: projectIds.has(str(e.project_id, 100)) ? str(e.project_id, 100) : null,
				orderId: orderIds.has(str(e.order_id, 100)) ? str(e.order_id, 100) : null,
				note: str(e.note ?? e.notes, 500),
				createdAt: date(e.created_at) ?? new Date()
			});
			ledgerSums.set(userId, (ledgerSums.get(userId) ?? 0) + delta);
			ledgerCount++;
		}
		// The old app kept a separate balance. Where it disagrees with the old ledger, the
		// balance people saw wins, recorded as one visible correction.
		for (const u of list('users')) {
			const id = str(u.id, 64);
			if (!userIds.has(id)) continue;
			const diff = Math.round(num(u.pawprints)) - (ledgerSums.get(id) ?? 0);
			if (diff !== 0) {
				await tx.insert(schema.pawsLedger).values({
					userId: id,
					delta: diff,
					reason: 'legacy_import',
					note: 'Balance carried over from the old site'
				});
				ledgerCount++;
			}
		}
		summary.ledger = ledgerCount;

		const cfg = (store.get('event_config') ?? null) as Json | null;
		if (cfg) {
			const values = {
				id: 1,
				eventName: str(cfg.event_name, 100) || 'Tailon',
				submissionsOpen: cfg.submissions_open !== false,
				resubmissionsOpen: cfg.resubmissions_open !== false,
				startDate: dateOnly(cfg.start_date) ?? '2026-12-15',
				endDate: dateOnly(cfg.end_date) ?? '2027-01-31',
				multiplier: num(cfg.multiplier) > 0 ? num(cfg.multiplier) : 1,
				maxPawsCap: Math.round(num(cfg.max_paws_cap)) > 0 ? Math.round(num(cfg.max_paws_cap)) : 25,
				announcement: str(cfg.announcement, 500)
			};
			await tx
				.insert(schema.eventConfig)
				.values(values)
				.onConflictDoUpdate({ target: schema.eventConfig.id, set: values });
			summary.eventConfig = 1;
		}

		let subCount = 0;
		for (const s of list('unified_outbox')) {
			const projectId = str(s.project_id, 100);
			if (!projectIds.has(projectId)) continue;
			const recordId = str(s.record_id, 40);
			await tx
				.insert(schema.yswsSubmissions)
				.values({
					id: str(s.id, 100) || `sub_${projectId}`,
					projectId,
					state: SUB_STATES.has(str(s.state))
						? (str(s.state) as schema.YswsSubmission['state'])
						: 'queued',
					recordId: /^rec[A-Za-z0-9]{14}$/.test(recordId) ? recordId : null,
					airtableTable: str(s.airtable_table, 40) || null,
					pushedMinutes:
						s.pushed_hours === null || s.pushed_hours === undefined
							? null
							: Math.round(num(s.pushed_hours) * 60),
					yswsRecordId: str(s.ysws_record_id, 40) || null,
					error: str(s.error, 2000) || null,
					attempts: Math.round(num(s.attempts)),
					lastAttemptAt: date(s.last_attempt_at),
					sentAt: date(s.sent_at)
				})
				.onConflictDoNothing();
			subCount++;
		}
		summary.submissions = subCount;

		const uploads = await tx.execute<{ t: string | null }>(
			sql`select to_regclass('public.pawgrammed_uploads')::text as t`
		);
		if (uploads[0]?.t) {
			const copied = await tx.execute(
				sql`insert into uploads (name, mime, data, created_at) select name, mime, data, created_at from pawgrammed_uploads on conflict do nothing`
			);
			summary.uploads = copied.count ?? 0;
		}

		await tx.insert(schema.legacyImports).values({ id: IMPORT_ID, summary });
	});
	console.log('Imported data from the old store:', JSON.stringify(summary));
	return summary;
}
