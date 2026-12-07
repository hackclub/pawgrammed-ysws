import { eq } from 'drizzle-orm';
import { db } from '../db';
import { users, type User } from '../db/schema';
import { checkVerification } from '../integrations/hca';

export function ageOn(birthday: string | null | undefined, on = new Date()) {
	if (!birthday) return null;
	const born = new Date(`${birthday.slice(0, 10)}T00:00:00Z`);
	if (Number.isNaN(born.getTime())) return null;
	let age = on.getUTCFullYear() - born.getUTCFullYear();
	const beforeBirthday =
		on.getUTCMonth() < born.getUTCMonth() ||
		(on.getUTCMonth() === born.getUTCMonth() && on.getUTCDate() < born.getUTCDate());
	if (beforeBirthday) age--;
	return age;
}

/**
 * Why this person can't take part, or null. Hack Club Auth's ysws_eligible is only true
 * for people who are verified and 18 or under.
 */
export function eligibilityProblem(
	user: Pick<
		User,
		| 'yswsEligible'
		| 'verificationStatus'
		| 'birthday'
		| 'hackatimeBannedAt'
		| 'hackatimeId'
		| 'hackatimeToken'
	>
) {
	if (user.hackatimeBannedAt)
		return 'Your Hackatime account has been flagged, so you can not ship projects or order prizes.';
	// Linked before but no working login now (revoked or disconnected): the ban check can't
	// see the account, so reconnecting (which re-checks it) comes first.
	if (user.hackatimeId && !user.hackatimeToken)
		return 'Reconnect Hackatime (in Settings) to ship projects or order prizes.';
	if (!user.yswsEligible) {
		return user.verificationStatus === 'verified_but_over_18'
			? 'Pawgrammed is only open to people aged 18 or under.'
			: 'You need a verified Hack Club account (ages 13 to 18) to ship. Finish verification at auth.hackclub.com, then log in again.';
	}
	const age = ageOn(user.birthday);
	if (age !== null && age > 18) return 'Pawgrammed is only open to people aged 18 or under.';
	if (age !== null && age < 13) return 'Pawgrammed is only open to people aged 13 or over.';
	return null;
}

/**
 * Asks HCA again right before shipping or approving, since the copy saved at login can be
 * stale. If HCA can't be reached, the saved value stands.
 */
export async function refreshEligibility(user: User): Promise<User> {
	let result = await checkVerification({ idvId: user.hcaId });
	if ((!result || result === 'not_found') && user.email)
		result = await checkVerification({ email: user.email });
	if (!result || result === 'not_found' || result === 'unknown') return user;
	const eligible = result === 'verified_eligible';
	const [updated] = await db
		.update(users)
		.set({ yswsEligible: eligible, verificationStatus: result, eligibilityCheckedAt: new Date() })
		.where(eq(users.id, user.id))
		.returning();
	return updated ?? user;
}
