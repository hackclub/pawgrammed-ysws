import { and, eq, inArray, isNotNull, isNull, lt, ne, or } from 'drizzle-orm';
import { db } from '../db';
import { projects, users, yswsSubmissions, type HackatimeProject, type User } from '../db/schema';
import { decrypt, encrypt } from '../crypto';
import {
	exchangeHackatimeCode,
	fetchMe,
	fetchProjects,
	fetchTrustBySlackId
} from '../integrations/hackatime';
import { getEventConfig } from './config';
import { notify } from './notifications';
import { isAdminIdentity } from './users';

export function secondsForTags(tags: string[], list: HackatimeProject[]) {
	const wanted = new Set(tags.map((t) => t.toLowerCase()));
	return list
		.filter((p) => wanted.has(p.name.toLowerCase()))
		.reduce((sum, p) => sum + p.totalSeconds, 0);
}

async function ban(userId: string, trustLevel: string | null) {
	const now = new Date();
	await db
		.update(users)
		.set({ hackatimeTrustLevel: trustLevel ?? 'red', hackatimeCheckedAt: now })
		.where(eq(users.id, userId));
	// Only the first time, so admins hear about each ban once rather than every sweep.
	const [banned] = await db
		.update(users)
		.set({ hackatimeBannedAt: now })
		.where(and(eq(users.id, userId), isNull(users.hackatimeBannedAt)))
		.returning();
	if (banned) await alertAdminsOfBan(banned);
}

/**
 * Tells every admin, in the app, about a new ban. New sends to Airtable are already blocked
 * for banned makers; this lists anything that went out before the ban, so it can be pulled
 * before HQ forwards it to Unified.
 */
async function alertAdminsOfBan(maker: User) {
	const who = maker.name || maker.email || 'A maker';
	const inAirtable = await db
		.select({ title: projects.title, state: yswsSubmissions.state })
		.from(yswsSubmissions)
		.innerJoin(projects, eq(projects.id, yswsSubmissions.projectId))
		.where(
			and(
				eq(projects.userId, maker.id),
				inArray(yswsSubmissions.state, ['sent', 'unified_synced', 'needs_manual_fix'])
			)
		);
	let message = `${who} (${maker.email}) was flagged red by Hackatime. They can't ship, order or be approved, and nothing new of theirs will be sent to Airtable.`;
	if (inAirtable.length) {
		const list = inAirtable
			.map((r) =>
				r.state === 'sent' ? `"${r.title}"` : `"${r.title}" (already forwarded to Unified)`
			)
			.join(', ');
		message += ` Already in Airtable from before the ban: ${list}. Reject these on their review pages to pull them before HQ forwards them.`;
	}
	const admins = (await db.select().from(users).where(eq(users.role, 'admin'))).filter((a) =>
		isAdminIdentity(a)
	);
	for (const admin of admins)
		await notify(db, admin.id, { type: 'hackatime_ban', title: 'Hackatime ban', message });
}

/**
 * Looks the maker up on Hackatime by Slack ID, so a red account is caught at login even if
 * they never connect Hackatime here. Returns whether they're banned. If Hackatime can't be
 * reached this never bans; the sweep tries again later.
 */
export async function checkBanBySlack(user: User): Promise<boolean> {
	if (user.hackatimeBannedAt) return true;
	if (!user.slackId) return false;
	const level = await fetchTrustBySlackId(user.slackId);
	if (level === 'red') {
		await ban(user.id, level);
		return true;
	}
	if (level !== null && !user.hackatimeToken) {
		await db.update(users).set({ hackatimeCheckedAt: new Date() }).where(eq(users.id, user.id));
	}
	return false;
}

export type ConnectResult =
	| { ok: true }
	| {
			ok: false;
			error:
				| 'token_exchange_failed'
				| 'profile_unavailable'
				| 'account_already_linked'
				| 'hackatime_banned';
	  };

/** Finishes the Hackatime OAuth flow. Flagged (red) accounts are refused and marked. */
export async function connectHackatime(user: User, code: string): Promise<ConnectResult> {
	const token = await exchangeHackatimeCode(code);
	if (!token) return { ok: false, error: 'token_exchange_failed' };
	const me = await fetchMe(token);
	if (!me || me === 'unauthorized') return { ok: false, error: 'profile_unavailable' };

	const { startDate } = await getEventConfig();
	const list = await fetchProjects(token, startDate);
	if (me.trustLevel === 'red' || list === 'restricted') {
		// Remember which account was flagged, so a clean second account can't be linked to dodge it.
		// Not if that account already backs someone else's Tailon account (it's unique).
		const [owner] = await db
			.select({ id: users.id })
			.from(users)
			.where(and(eq(users.hackatimeId, me.id), ne(users.id, user.id)));
		if (!user.hackatimeId && !owner)
			await db.update(users).set({ hackatimeId: me.id }).where(eq(users.id, user.id));
		await ban(user.id, me.trustLevel);
		return { ok: false, error: 'hackatime_banned' };
	}
	// A ban sticks to the person. Linking a different, clean Hackatime account must not lift it;
	// only the sweep can, once Hackatime clears the account that was flagged. With no flagged
	// account on record, nothing else can be linked either.
	if (user.hackatimeBannedAt && user.hackatimeId !== me.id) {
		return { ok: false, error: 'hackatime_banned' };
	}

	// One Hackatime account can back one Tailon account, or two people could be paid for the same hours.
	const [other] = await db
		.select({ id: users.id })
		.from(users)
		.where(and(eq(users.hackatimeId, me.id), ne(users.id, user.id)));
	if (other) return { ok: false, error: 'account_already_linked' };

	const projectsList = list ?? [];
	await db
		.update(users)
		.set({
			hackatimeId: me.id,
			hackatimeToken: encrypt(token),
			hackatimeSlackId: me.slackId,
			hackatimeGithub: me.github,
			hackatimeTrustLevel: me.trustLevel,
			hackatimeConnectedAt: new Date(),
			hackatimeCheckedAt: new Date(),
			hackatimeProjects: projectsList,
			hackatimeSeconds: projectsList.reduce((sum, p) => sum + p.totalSeconds, 0)
		})
		.where(eq(users.id, user.id));
	await refreshOpenProjects(user.id, projectsList);
	return { ok: true };
}

/** Re-counts tracked time on projects that are still being worked on or reviewed. */
async function refreshOpenProjects(userId: string, list: HackatimeProject[]) {
	const open = await db
		.select({ id: projects.id, tags: projects.hackatimeProjects })
		.from(projects)
		.where(
			and(
				eq(projects.userId, userId),
				inArray(projects.status, ['draft', 'changes_requested', 'submitted'])
			)
		);
	for (const p of open) {
		await db
			.update(projects)
			.set({ secondsLogged: secondsForTags(p.tags, list) })
			.where(eq(projects.id, p.id));
	}
}

export type SyncResult =
	| { ok: true; projects: HackatimeProject[] }
	| { ok: false; error: 'not_connected' | 'banned' | 'unavailable' };

/** Pulls fresh project times. Also notices if Hackatime has since flagged the account. */
export async function syncHackatime(user: User): Promise<SyncResult> {
	const token = decrypt(user.hackatimeToken);
	if (!token) return { ok: false, error: 'not_connected' };
	const { startDate } = await getEventConfig();
	const list = await fetchProjects(token, startDate);
	if (list === 'restricted') {
		const me = await fetchMe(token);
		if (me === 'unauthorized') {
			await dropRevokedLogin(user.id);
			return { ok: false, error: 'not_connected' };
		}
		if (me?.trustLevel === 'red') {
			await ban(user.id, me.trustLevel);
			return { ok: false, error: 'banned' };
		}
		return { ok: false, error: 'unavailable' };
	}
	if (!list) return { ok: false, error: 'unavailable' };
	await db
		.update(users)
		.set({
			hackatimeProjects: list,
			hackatimeSeconds: list.reduce((sum, p) => sum + p.totalSeconds, 0),
			hackatimeCheckedAt: new Date()
		})
		.where(eq(users.id, user.id));
	await refreshOpenProjects(user.id, list);
	return { ok: true, projects: list };
}

/**
 * Hackatime no longer accepts the saved login (the maker revoked it). Drop it, so the
 * account shows as needing a reconnect, which blocks shipping and orders until then.
 */
async function dropRevokedLogin(userId: string) {
	await db
		.update(users)
		.set({ hackatimeToken: null, hackatimeCheckedAt: new Date() })
		.where(eq(users.id, userId));
}

export async function disconnectHackatime(userId: string) {
	await db
		.update(users)
		.set({ hackatimeToken: null, hackatimeProjects: [], hackatimeSeconds: 0 })
		.where(eq(users.id, userId));
}

/**
 * Background sweep (every 5 minutes): asks Hackatime for each connected account's trust
 * level. Red accounts are banned here; accounts Hackatime has cleared again are unbanned.
 */
export async function sweepHackatimeBans() {
	const connected = await db
		.select({
			id: users.id,
			token: users.hackatimeToken,
			hackatimeId: users.hackatimeId,
			slackId: users.slackId,
			bannedAt: users.hackatimeBannedAt
		})
		.from(users)
		.where(isNotNull(users.hackatimeToken));
	const summary = { checked: 0, banned: 0, unbanned: 0, revoked: 0, unreachable: 0 };
	const queue = [...connected];
	const worker = async () => {
		for (let next = queue.shift(); next; next = queue.shift()) {
			const token = decrypt(next.token);
			if (!token) continue;
			const me = await fetchMe(token);
			summary.checked++;
			if (me === null) {
				// Hackatime is down or slow: try again next round.
				summary.unreachable++;
				continue;
			}
			if (me === 'unauthorized') {
				// Revoked: not proof of a ban, but we can't watch the account any more, so the
				// maker has to reconnect (and be checked again) before shipping or ordering.
				summary.revoked++;
				await dropRevokedLogin(next.id);
				continue;
			}
			if (me.trustLevel === 'red') {
				if (!next.bannedAt) summary.banned++;
				await ban(next.id, me.trustLevel);
			} else {
				// Only lift a ban when Hackatime has cleared the same account that was flagged, and
				// the account on their Slack ID isn't red (or unknown) either.
				let lift = Boolean(next.bannedAt) && next.hackatimeId === me.id;
				if (lift && next.slackId) {
					const bySlack = await fetchTrustBySlackId(next.slackId);
					if (bySlack === 'red' || bySlack === null) lift = false;
				}
				if (lift) summary.unbanned++;
				await db
					.update(users)
					.set({
						hackatimeTrustLevel: me.trustLevel,
						hackatimeCheckedAt: new Date(),
						...(lift ? { hackatimeBannedAt: null } : {})
					})
					.where(eq(users.id, next.id));
			}
		}
	};
	await Promise.all(Array.from({ length: 4 }, worker));
	await sweepUnconnected(summary);
	return summary;
}

/**
 * Makers who never connected Hackatime are looked up by Slack ID instead, at most hourly
 * each. Their bans can only have come from that lookup (no flagged account is on record),
 * so a clear answer for the same Slack ID lifts them.
 */
async function sweepUnconnected(summary: {
	checked: number;
	banned: number;
	unbanned: number;
	unreachable: number;
}) {
	const due = await db
		.select({ id: users.id, slackId: users.slackId, bannedAt: users.hackatimeBannedAt })
		.from(users)
		.where(
			and(
				isNull(users.hackatimeToken),
				isNull(users.hackatimeId),
				isNotNull(users.slackId),
				or(
					isNull(users.hackatimeCheckedAt),
					lt(users.hackatimeCheckedAt, new Date(Date.now() - 60 * 60_000))
				)
			)
		)
		.limit(200);
	const queue = [...due];
	const worker = async () => {
		for (let next = queue.shift(); next; next = queue.shift()) {
			const level = await fetchTrustBySlackId(next.slackId!);
			summary.checked++;
			if (level === null) {
				summary.unreachable++;
				continue;
			}
			if (level === 'red') {
				if (!next.bannedAt) summary.banned++;
				await ban(next.id, level);
				continue;
			}
			// 'none' (no Hackatime account) isn't a clearance: deleted accounts look the same.
			const lift = Boolean(next.bannedAt) && level !== 'none';
			if (lift) summary.unbanned++;
			await db
				.update(users)
				.set({ hackatimeCheckedAt: new Date(), ...(lift ? { hackatimeBannedAt: null } : {}) })
				.where(eq(users.id, next.id));
		}
	};
	await Promise.all(Array.from({ length: 4 }, worker));
}
