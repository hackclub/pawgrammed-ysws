import { and, eq, inArray, isNotNull, ne } from 'drizzle-orm';
import { db } from '../db';
import { projects, users, type HackatimeProject, type User } from '../db/schema';
import { decrypt, encrypt } from '../crypto';
import { exchangeHackatimeCode, fetchMe, fetchProjects } from '../integrations/hackatime';
import { getEventConfig } from './config';

export function secondsForTags(tags: string[], list: HackatimeProject[]) {
	const wanted = new Set(tags.map((t) => t.toLowerCase()));
	return list
		.filter((p) => wanted.has(p.name.toLowerCase()))
		.reduce((sum, p) => sum + p.totalSeconds, 0);
}

async function ban(userId: string, trustLevel: string | null) {
	await db
		.update(users)
		.set({
			hackatimeBannedAt: new Date(),
			hackatimeTrustLevel: trustLevel ?? 'red',
			hackatimeCheckedAt: new Date()
		})
		.where(and(eq(users.id, userId)));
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
		await ban(user.id, me.trustLevel);
		return { ok: false, error: 'hackatime_banned' };
	}
	// A ban sticks to the person. Linking a different, clean Hackatime account must not lift it;
	// only the sweep can, once Hackatime clears the account that was flagged.
	if (user.hackatimeBannedAt && user.hackatimeId && user.hackatimeId !== me.id) {
		return { ok: false, error: 'hackatime_banned' };
	}

	// One Hackatime account can back one Pawgrammed account, or two people could be paid for the same hours.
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
		if (me !== null && (me === 'unauthorized' || me.trustLevel === 'red')) {
			await ban(user.id, me === 'unauthorized' ? null : me.trustLevel);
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
			bannedAt: users.hackatimeBannedAt
		})
		.from(users)
		.where(isNotNull(users.hackatimeToken));
	const summary = { checked: 0, banned: 0, unbanned: 0, unreachable: 0 };
	const queue = [...connected];
	const worker = async () => {
		for (let next = queue.shift(); next; next = queue.shift()) {
			const token = decrypt(next.token);
			if (!token) continue;
			const me = await fetchMe(token);
			summary.checked++;
			if (me === null || me === 'unauthorized') {
				// A revoked token is not proof of a ban; leave the account as it is.
				summary.unreachable++;
				continue;
			}
			if (me.trustLevel === 'red') {
				if (!next.bannedAt) summary.banned++;
				await ban(next.id, me.trustLevel);
			} else {
				// Only lift a ban when Hackatime has cleared the same account that was flagged.
				const lift = Boolean(next.bannedAt) && next.hackatimeId === me.id;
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
	return summary;
}
