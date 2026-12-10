import { and, eq, sql } from 'drizzle-orm';
import { db, type Executor, type Tx } from '../db';
import { pawsLedger, users } from '../db/schema';

type Reason = (typeof pawsLedger.$inferInsert)['reason'];

/**
 * Locks the user's row until the transaction ends. Every change to a balance takes this
 * lock first, so two requests can never both spend the same paws.
 */
export async function lockUser(tx: Tx, userId: string) {
	const [row] = await tx
		.select({ id: users.id })
		.from(users)
		.where(eq(users.id, userId))
		.for('update');
	return Boolean(row);
}

export async function balanceOf(exec: Executor, userId: string) {
	const [row] = await exec
		.select({ total: sql<number>`coalesce(sum(${pawsLedger.delta}), 0)::int` })
		.from(pawsLedger)
		.where(eq(pawsLedger.userId, userId));
	return row?.total ?? 0;
}

export async function balancesOf(exec: Executor = db) {
	const rows = await exec
		.select({
			userId: pawsLedger.userId,
			total: sql<number>`coalesce(sum(${pawsLedger.delta}), 0)::int`
		})
		.from(pawsLedger)
		.groupBy(pawsLedger.userId);
	return new Map(rows.map((r) => [r.userId, r.total]));
}

/** Net paws a project has earned so far (approvals minus revocations). */
export async function projectPaws(exec: Executor, projectId: string) {
	const [row] = await exec
		.select({ total: sql<number>`coalesce(sum(${pawsLedger.delta}), 0)::int` })
		.from(pawsLedger)
		.where(
			and(
				eq(pawsLedger.projectId, projectId),
				sql`${pawsLedger.reason} in ('project_approval', 'project_adjustment', 'project_revoked')`
			)
		);
	return row?.total ?? 0;
}

export async function addEntry(
	tx: Tx,
	entry: {
		userId: string;
		delta: number;
		reason: Reason;
		note?: string;
		projectId?: string | null;
		orderId?: string | null;
		actorId?: string | null;
	}
) {
	if (!Number.isInteger(entry.delta) || entry.delta === 0) return null;
	const [row] = await tx
		.insert(pawsLedger)
		.values({
			userId: entry.userId,
			delta: entry.delta,
			reason: entry.reason,
			note: entry.note ?? '',
			projectId: entry.projectId ?? null,
			orderId: entry.orderId ?? null,
			actorId: entry.actorId ?? null
		})
		.returning();
	return row ?? null;
}

/**
 * Brings a project's paws to `target`, writing only the difference. Safe to call again
 * with the same target (nothing changes), so approvals, re-approvals with different
 * hours, and revocations all go through here.
 */
export async function reconcileProjectPaws(
	tx: Tx,
	opts: {
		userId: string;
		projectId: string;
		projectTitle: string;
		target: number;
		actorId: string | null;
	}
) {
	await lockUser(tx, opts.userId);
	const current = await projectPaws(tx, opts.projectId);
	const delta = opts.target - current;
	if (delta === 0) return 0;
	const reason: Reason =
		delta > 0 ? (current === 0 ? 'project_approval' : 'project_adjustment') : 'project_revoked';
	const note =
		delta > 0
			? `"${opts.projectTitle}" approved: +${delta} paws`
			: `"${opts.projectTitle}" adjusted: ${delta} paws`;
	await addEntry(tx, {
		userId: opts.userId,
		delta,
		reason,
		note,
		projectId: opts.projectId,
		actorId: opts.actorId
	});
	return delta;
}

/** Admin grant or deduction. */
export async function adjustPaws(opts: {
	userId: string;
	delta: number;
	note: string;
	actorId: string;
}) {
	// Self-review is blocked, so self-grants must be too, or they'd undo that rule.
	if (opts.userId === opts.actorId) throw new Error('Admins can not adjust their own paws.');
	return db.transaction(async (tx) => {
		if (!(await lockUser(tx, opts.userId))) return null;
		const entry = await addEntry(tx, {
			userId: opts.userId,
			delta: opts.delta,
			reason: opts.delta > 0 ? 'manual_grant' : 'manual_deduct',
			note: opts.note,
			actorId: opts.actorId
		});
		return { entry, balance: await balanceOf(tx, opts.userId) };
	});
}

/** The base rate. The event multiplier (Event Controls) is a bonus on top of it. */
export const PAWS_PER_HOUR = 5;

/** Roughly how many hours of work a price in paws stands for, at the base rate. */
export function hoursForPaws(paws: number) {
	return Math.round((paws / PAWS_PER_HOUR) * 10) / 10;
}

/** Paws for approved time: hours × 5 × multiplier, rounded. There is no per-project cap. */
export function pawsForMinutes(minutes: number, multiplier: number) {
	return Math.max(0, Math.round((minutes / 60) * PAWS_PER_HOUR * multiplier));
}
