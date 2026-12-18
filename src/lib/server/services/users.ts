import { and, count, eq, isNull, sql } from 'drizzle-orm';
import { ADMIN_EMAILS, ADMIN_SLACK_IDS } from '$app/env/private';
import { db, type Executor } from '../db';
import { notifications, users, type Address, type User } from '../db/schema';
import type { HcaProfile } from '../integrations/hca';
import { encrypt } from '../crypto';
import type { Viewer } from '#lib/types.ts';
import { balanceOf } from './paws';
import { eligibilityProblem } from './eligibility';

/** Admin status always comes from config, so removing someone from the list takes effect at once. */
export function isAdminIdentity(user: { email?: string | null; slackId?: string | null }) {
	const email = (user.email ?? '').trim().toLowerCase();
	if (email && ADMIN_EMAILS.map((e) => e.toLowerCase()).includes(email)) return true;
	return Boolean(user.slackId && ADMIN_SLACK_IDS.includes(user.slackId));
}

export function formatAddress(address: Address | null | undefined) {
	if (!address) return '';
	return [
		address.name,
		address.line1,
		address.line2,
		address.city,
		address.state,
		address.postalCode,
		address.country
	]
		.map((p) => p?.trim())
		.filter(Boolean)
		.join(', ');
}

export function hasFullAddress(address: Address | null | undefined) {
	return Boolean(
		address?.line1 && address.city && address.state && address.postalCode && address.country
	);
}

/** Only full https image links are kept; anything else falls back to Rex when shown. */
export function avatarOrNull(url: string | null | undefined) {
	return url && url.startsWith('https://') && url.length <= 2000 ? url : null;
}

/**
 * How a maker is named to other makers: their chosen nickname or Slack handle, else first
 * name and last initial. Most makers are minors, so full names stay with admins.
 */
export function publicName(u: {
	nickname: string;
	slackHandle: string;
	firstName: string;
	lastName: string;
}) {
	const chosen = u.nickname.trim() || u.slackHandle.trim();
	if (chosen) return chosen;
	const initial = u.lastName.trim().charAt(0);
	return [u.firstName.trim(), initial && `${initial}.`].filter(Boolean).join(' ') || 'Maker';
}

/** Creates or updates the user who just signed in with Hack Club Auth. */
export async function upsertFromHca(
	profile: HcaProfile,
	tokens: { accessToken: string; refreshToken: string | null },
	extra: { slackHandle?: string; slackAvatar?: string } = {}
) {
	const now = new Date();
	const avatar = avatarOrNull(extra.slackAvatar) ?? avatarOrNull(profile.picture);
	const values = {
		hcaId: profile.hcaId,
		email: profile.email,
		firstName: profile.firstName,
		lastName: profile.lastName,
		name: profile.name,
		slackId: profile.slackId,
		verificationStatus: profile.verificationStatus,
		yswsEligible: profile.yswsEligible,
		eligibilityCheckedAt: now,
		hcaAccessToken: encrypt(tokens.accessToken),
		lastLoginAt: now,
		role: isAdminIdentity(profile) ? ('admin' as const) : ('maker' as const)
	};
	const [user] = await db
		.insert(users)
		.values({
			...values,
			nickname: extra.slackHandle || profile.nickname || '',
			slackHandle: extra.slackHandle || profile.nickname || '',
			avatarUrl: avatar,
			birthday: profile.birthday,
			phone: profile.phone,
			address: profile.address,
			hcaRefreshToken: encrypt(tokens.refreshToken)
		})
		.onConflictDoUpdate({
			target: users.hcaId,
			set: {
				...values,
				// Only overwrite optional details when HCA actually sent them.
				...(tokens.refreshToken ? { hcaRefreshToken: encrypt(tokens.refreshToken) } : {}),
				...(profile.birthday ? { birthday: profile.birthday } : {}),
				...(profile.phone ? { phone: profile.phone } : {}),
				...(profile.address ? { address: profile.address } : {}),
				...(extra.slackHandle ? { slackHandle: extra.slackHandle } : {}),
				...(avatar ? { avatarUrl: avatar } : {}),
				nickname: sql`case when ${users.nickname} = '' then ${extra.slackHandle || profile.nickname || ''} else ${users.nickname} end`
			}
		})
		.returning();
	return user!;
}

export async function getUser(id: string, exec: Executor = db) {
	const [user] = await exec.select().from(users).where(eq(users.id, id));
	return user ?? null;
}

export function isBanned(user: Pick<User, 'hackatimeBannedAt'>) {
	return Boolean(user.hackatimeBannedAt);
}

/** What the signed-in person's pages get to see about them. */
export async function toViewer(user: User): Promise<Viewer> {
	const [paws, [unread]] = await Promise.all([
		balanceOf(db, user.id),
		db
			.select({ n: count() })
			.from(notifications)
			.where(and(eq(notifications.userId, user.id), isNull(notifications.readAt)))
	]);
	const isAdmin = user.role === 'admin' && isAdminIdentity(user);
	return {
		id: user.id,
		name: user.name,
		firstName: user.firstName,
		nickname: user.nickname,
		email: user.email,
		avatarUrl: avatarOrNull(user.avatarUrl) ?? '/images/rex_main_front.png',
		slackHandle: user.slackHandle,
		isAdmin,
		paws,
		verificationStatus: user.verificationStatus,
		yswsEligible: user.yswsEligible,
		eligibilityProblem: eligibilityProblem(user),
		// Hack Club Auth only shares these with the birthdate/address scopes, so people who last
		// logged in before those were added need to log in again. Airtable records wait for both.
		missingHcaDetails: [
			...(user.birthday ? [] : (['birthday'] as const)),
			...(user.address ? [] : (['address'] as const))
		],
		address: user.address,
		shippingAddress: formatAddress(user.address),
		hackatime: {
			connected: Boolean(user.hackatimeToken),
			expired: Boolean(user.hackatimeId && !user.hackatimeToken),
			banned: isBanned(user),
			hours: Math.round((user.hackatimeSeconds / 3600) * 10) / 10,
			projects: user.hackatimeProjects.map((p) => ({
				name: p.name,
				seconds: p.totalSeconds,
				hours: Math.round((p.totalSeconds / 3600) * 10) / 10
			}))
		},
		unreadNotifications: unread?.n ?? 0
	};
}
