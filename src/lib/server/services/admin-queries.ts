// Read-only queries for the admin pages (submissions, paws ledger, people).
import { asc, desc, eq, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db } from '../db';
import { pawsLedger, projects, users, type User } from '../db/schema';
import { balancesOf } from './paws';
import { isAdminIdentity } from './users';

/** What an admin may see about a maker. Never includes token columns. */
export type AdminMakerView = {
	id: string;
	name: string;
	email: string;
	avatarUrl: string;
	slackHandle: string;
	verificationStatus: string | null;
	yswsEligible: boolean;
	hackatimeFlagged: boolean;
	/** Hackatime trust "yellow": suspected, not convicted. Worth a closer look. */
	hackatimeSuspected: boolean;
	/** Linked before, but the saved login stopped working; they must reconnect. */
	hackatimeNeedsReconnect: boolean;
	hackatimeConnected: boolean;
};

export function toAdminMaker(u: User): AdminMakerView {
	return {
		id: u.id,
		name: u.name || [u.firstName, u.lastName].filter(Boolean).join(' ') || 'Maker',
		email: u.email,
		avatarUrl: u.avatarUrl ?? '',
		slackHandle: u.slackHandle,
		verificationStatus: u.verificationStatus,
		yswsEligible: u.yswsEligible,
		hackatimeFlagged: Boolean(u.hackatimeBannedAt),
		hackatimeSuspected: u.hackatimeTrustLevel === 'yellow',
		hackatimeNeedsReconnect: Boolean(u.hackatimeId && !u.hackatimeToken),
		hackatimeConnected: Boolean(u.hackatimeConnectedAt)
	};
}

const LEDGER_LIMIT = 500;

/** Newest ledger entries with the maker's and the acting admin's names, plus totals. */
/** The newest ledger entries (or every entry of one maker), plus totals over the whole ledger. */
export async function ledgerOverview(makerId?: string) {
	const actor = alias(users, 'actor');
	const rows = await db
		.select({
			id: pawsLedger.id,
			delta: pawsLedger.delta,
			reason: pawsLedger.reason,
			note: pawsLedger.note,
			projectId: pawsLedger.projectId,
			projectTitle: projects.title,
			orderId: pawsLedger.orderId,
			createdAt: pawsLedger.createdAt,
			userId: pawsLedger.userId,
			userName: users.name,
			userEmail: users.email,
			userAvatar: users.avatarUrl,
			actorName: actor.name
		})
		.from(pawsLedger)
		.innerJoin(users, eq(users.id, pawsLedger.userId))
		.leftJoin(actor, eq(actor.id, pawsLedger.actorId))
		.leftJoin(projects, eq(projects.id, pawsLedger.projectId))
		.where(makerId ? eq(pawsLedger.userId, makerId) : undefined)
		.orderBy(desc(pawsLedger.createdAt))
		.limit(LEDGER_LIMIT);

	const [totals] = await db
		.select({
			circulating: sql<number>`coalesce(sum(${pawsLedger.delta}), 0)::int`,
			granted: sql<number>`coalesce(sum(${pawsLedger.delta}) filter (where ${pawsLedger.delta} > 0 and ${pawsLedger.reason} <> 'order_refund'), 0)::int`,
			spent: sql<number>`coalesce(-sum(${pawsLedger.delta}) filter (where ${pawsLedger.reason} in ('shop_order', 'order_refund')), 0)::int`,
			removed: sql<number>`coalesce(-sum(${pawsLedger.delta}) filter (where ${pawsLedger.reason} in ('manual_deduct', 'project_revoked')), 0)::int`,
			count: sql<number>`count(*)::int`
		})
		.from(pawsLedger);

	return {
		entries: rows.map((r) => ({
			...r,
			userName: r.userName || r.userEmail,
			userAvatar: r.userAvatar ?? '',
			createdAt: r.createdAt.toISOString()
		})),
		totals: totals ?? { circulating: 0, granted: 0, spent: 0, removed: 0, count: 0 },
		limited: rows.length >= LEDGER_LIMIT
	};
}

/** Everyone who has signed in, with paws balances and eligibility, for the People page. */
export async function listPeople() {
	const [rows, balances] = await Promise.all([
		db.select().from(users).orderBy(asc(users.createdAt)),
		balancesOf(db)
	]);
	return rows.map((u) => ({
		...toAdminMaker(u),
		// Same rule as the request gate in hooks.server.ts.
		isAdmin: u.role === 'admin' && isAdminIdentity(u),
		paws: balances.get(u.id) ?? 0,
		hackatimeHours: Math.round((u.hackatimeSeconds / 3600) * 10) / 10,
		createdAt: u.createdAt.toISOString(),
		lastLoginAt: u.lastLoginAt?.toISOString() ?? null
	}));
}
