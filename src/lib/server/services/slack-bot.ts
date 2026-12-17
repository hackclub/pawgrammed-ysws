import { and, desc, eq, gt, isNotNull, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { PUBLIC_URL } from '$app/env/private';
import { db } from '../db';
import { projects, slackReminders, users } from '../db/schema';
import {
	fetchSlackProfile,
	sendDm,
	slackEscape,
	slackLink,
	slackReady
} from '../integrations/slack';
import { avatarOrNull } from './users';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- profile pictures ----------

/**
 * Pulls everyone's current Slack photo. Runs hourly as a job (and right after a deploy), so
 * people who signed up before the bot existed get their picture too.
 */
export async function syncSlackAvatars(gapMs = 700) {
	if (!slackReady()) return { skipped: 'no Slack token' };
	const rows = await db
		.select({ id: users.id, slackId: users.slackId, avatarUrl: users.avatarUrl })
		.from(users)
		.where(isNotNull(users.slackId));
	let updated = 0;
	for (const u of rows) {
		const profile = await fetchSlackProfile(u.slackId);
		const avatar = avatarOrNull(profile?.avatar);
		if (avatar && avatar !== u.avatarUrl) {
			await db.update(users).set({ avatarUrl: avatar }).where(eq(users.id, u.id));
			updated++;
		}
		// users.info allows about 100 calls a minute.
		if (gapMs) await sleep(gapMs);
	}
	return { checked: rows.length, updated };
}

// ---------- reminders ----------

export const AUDIENCES = {
	all: 'Every maker with Slack',
	drafting: 'Makers with an unshipped (draft) project',
	changes: 'Makers with a project that needs changes',
	no_projects: 'Makers who haven’t started a project',
	no_hackatime: 'Makers who haven’t connected Hackatime',
	never_shipped: 'Makers who have a project but never shipped one',
	one: 'One maker'
} as const;
export type Audience = keyof typeof AUDIENCES;

export const reminderInput = z
	.object({
		audience: z.enum(Object.keys(AUDIENCES) as [Audience, ...Audience[]], {
			message: 'Pick who the reminder is for.'
		}),
		who: z
			.string()
			.optional()
			.transform((v) => (v ?? '').trim()),
		message: z
			.string()
			.optional()
			.transform((v) => (v ?? '').trim())
			.refine((v) => v.length > 0, 'Write the reminder first.')
			.refine((v) => v.length <= 2000, 'Keep the reminder under 2000 characters.')
	})
	.refine((v) => v.audience !== 'one' || v.who.length > 0, {
		message: 'Enter the maker’s email or Slack ID.',
		path: ['who']
	});

type Recipient = { id: string; slackId: string; firstName: string; name: string };

const hasProjectWith = (status: 'draft' | 'changes_requested') =>
	sql`exists (select 1 from ${projects} where ${projects.userId} = ${users.id} and ${projects.status} = ${status})`;

/** Makers a reminder would reach. Hackatime-banned makers and people without Slack are skipped. */
export async function reminderRecipients(audience: Audience, who = ''): Promise<Recipient[]> {
	const base = and(isNotNull(users.slackId), isNull(users.hackatimeBannedAt));
	const filter =
		audience === 'drafting'
			? hasProjectWith('draft')
			: audience === 'changes'
				? hasProjectWith('changes_requested')
				: audience === 'no_projects'
					? sql`not exists (select 1 from ${projects} where ${projects.userId} = ${users.id})`
					: audience === 'no_hackatime'
						? isNull(users.hackatimeId)
						: audience === 'never_shipped'
							? sql`exists (select 1 from ${projects} where ${projects.userId} = ${users.id}) and not exists (select 1 from ${projects} where ${projects.userId} = ${users.id} and ${projects.status} <> 'draft')`
							: audience === 'one'
								? sql`(lower(${users.email}) = lower(${who}) or ${users.slackId} = ${who})`
								: undefined;
	const rows = await db
		.select({
			id: users.id,
			slackId: users.slackId,
			firstName: users.firstName,
			name: users.name
		})
		.from(users)
		.where(and(base, filter));
	return rows.filter((r): r is Recipient => Boolean(r.slackId));
}

export async function audienceCounts() {
	const counts = {} as Record<Exclude<Audience, 'one'>, number>;
	for (const a of [
		'all',
		'drafting',
		'changes',
		'no_projects',
		'no_hackatime',
		'never_shipped'
	] as const)
		counts[a] = (await reminderRecipients(a)).length;
	return counts;
}

/** {name} becomes the maker's first name. A link to the dashboard is added at the end. */
export function reminderText(message: string, r: Pick<Recipient, 'firstName' | 'name'>) {
	const name = slackEscape(r.firstName || r.name || 'there');
	const body = slackEscape(message).replace(/\{name\}/g, name);
	return `🐾 *Tailon reminder*\n${body}\n\n${slackLink(`${PUBLIC_URL}/dashboard`, 'Open Tailon')}`;
}

export class ReminderError extends Error {}

/**
 * Records the reminder and sends it in the background, about one DM a second (Slack's limit
 * for opening DMs). Returns as soon as sending has started.
 */
export async function sendReminder(
	input: z.infer<typeof reminderInput>,
	adminId: string,
	gapMs = 1200
) {
	if (!slackReady())
		throw new ReminderError('The Slack bot isn’t set up yet (SLACK_BOT_TOKEN is missing).');
	const [running] = await db
		.select({ id: slackReminders.id })
		.from(slackReminders)
		.where(
			and(
				isNull(slackReminders.finishedAt),
				gt(slackReminders.createdAt, sql`now() - interval '1 hour'`)
			)
		)
		.limit(1);
	if (running)
		throw new ReminderError('Another reminder is still sending. Wait for it to finish first.');

	const recipients = await reminderRecipients(input.audience, input.who);
	if (recipients.length === 0)
		throw new ReminderError(
			input.audience === 'one'
				? 'No maker with Slack matches that email or Slack ID.'
				: 'No makers with Slack are in that group right now.'
		);

	const [row] = await db
		.insert(slackReminders)
		.values({
			audience: input.audience === 'one' ? `one:${input.who}` : input.audience,
			message: input.message,
			sentBy: adminId,
			recipients: recipients.length
		})
		.returning();
	const reminder = row!;

	void (async () => {
		let delivered = 0;
		let failed = 0;
		try {
			for (const r of recipients) {
				if (await sendDm(r.slackId, reminderText(input.message, r))) delivered++;
				else failed++;
				await db
					.update(slackReminders)
					.set({ delivered, failed })
					.where(eq(slackReminders.id, reminder.id));
				if (gapMs) await sleep(gapMs);
			}
		} catch (err) {
			console.error('Slack reminder stopped early:', (err as Error).message);
		} finally {
			await db
				.update(slackReminders)
				.set({ delivered, failed, finishedAt: new Date() })
				.where(eq(slackReminders.id, reminder.id))
				.catch(() => {});
		}
	})();

	return { id: reminder.id, recipients: recipients.length };
}

export async function recentReminders(limit = 10) {
	return db
		.select({
			id: slackReminders.id,
			audience: slackReminders.audience,
			message: slackReminders.message,
			recipients: slackReminders.recipients,
			delivered: slackReminders.delivered,
			failed: slackReminders.failed,
			createdAt: slackReminders.createdAt,
			finishedAt: slackReminders.finishedAt,
			sentByName: users.name
		})
		.from(slackReminders)
		.leftJoin(users, eq(users.id, slackReminders.sentBy))
		.orderBy(desc(slackReminders.createdAt))
		.limit(limit);
}
