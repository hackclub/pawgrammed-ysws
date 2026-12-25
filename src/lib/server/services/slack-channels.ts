import { PUBLIC_URL } from '$app/env/private';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../db';
import { eventConfig, slackOnboarding, type Project, type User } from '../db/schema';
import {
	botUserId,
	channelMembers,
	inviteManyToChannel,
	inviteToChannel,
	isActivePerson,
	isChannelId,
	postToChannel,
	slackEscape,
	slackLink
} from '../integrations/slack';
import { featureSet } from '#lib/features.ts';
import { getEventConfig } from './config';

const hours = (seconds: number) => Math.round((seconds / 3600) * 10) / 10;

/** The review channel's post for a ship: an update says how much is new. */
export function shipPost(project: Project, maker: Pick<User, 'name' | 'firstName' | 'email'>) {
	const who = slackEscape(maker.name || maker.firstName || maker.email);
	const title = slackLink(`${PUBLIC_URL}/dashboard/admin/submissions/${project.id}`, project.title);
	if (project.ship > 1) {
		const fresh = hours(Math.max(0, project.secondsLogged - project.creditedSeconds));
		return `:real-chess-interesting: *Update ship ${project.ship}:* ${title} by ${who}, ${fresh}h logged since its last approval.\n>${slackEscape(project.updateDescription.trim().slice(0, 300))}`;
	}
	return `:shipyard_ship: *New ship:* ${title} by ${who}, ${hours(project.secondsLogged)}h logged.`;
}

/** Posts a new ship to the review channel, when that's switched on. Never throws. */
export async function announceShip(project: Project, maker: User) {
	try {
		const config = await getEventConfig();
		if (!featureSet(config.features).reviewPosts || !config.slackReviewChannel) return;
		const res = await postToChannel(config.slackReviewChannel, shipPost(project, maker));
		if (!res.ok) console.error(`Review channel post failed: ${res.error}`);
	} catch (err) {
		console.error('Review channel post failed:', (err as Error).message);
	}
}

// Reserve each pair before calling Slack. Concurrent logins and sweeps compete for the
// same primary key. Only successful invites survive the transaction.
async function inviteOnce(channel: string, ids: string[], login = false) {
	return db.transaction(async (tx) => {
		const claimed = await tx
			.insert(slackOnboarding)
			.values(ids.map((slackId) => ({ channel, slackId })))
			.onConflictDoNothing()
			.returning();
		const pending = claimed.map((row) => row.slackId);
		if (!pending.length) return;
		const result = login
			? { ...(await inviteToChannel(channel, pending[0]!)), failed: [] }
			: await inviteManyToChannel(channel, pending);
		const retry = result.ok ? result.failed.map((f) => f.user) : pending;
		if (retry.length) {
			await tx
				.delete(slackOnboarding)
				.where(and(eq(slackOnboarding.channel, channel), inArray(slackOnboarding.slackId, retry)));
		}
		return { ...result, count: pending.length - retry.length };
	});
}

/** Onboard once, without holding up login. */
export async function inviteMaker(maker: Pick<User, 'id' | 'slackId'>) {
	try {
		if (!maker.slackId) return;
		const config = await getEventConfig();
		if (!featureSet(config.features).inviteMakers || !config.slackMakersChannel) return;
		const res = await inviteOnce(config.slackMakersChannel, [maker.slackId], true);
		if (res && !res.ok) console.error(`Makers channel invite failed for ${maker.id}: ${res.error}`);
	} catch (err) {
		console.error('Makers channel invite failed:', (err as Error).message);
	}
}

/** The linked channel IDs from the event settings, cleaned up and deduplicated. */
export function linkedChannels(stored: string) {
	return [
		...new Set(
			stored
				.split(/[\s,]+/)
				.map((v) => v.trim().toUpperCase())
				.filter(isChannelId)
		)
	];
}

// People Slack won't let us add (bots, guests, deactivated accounts), skipped for a while so
// the sweep doesn't retry them every minute.
const SKIP_MS = 6 * 60 * 60_000;
const skipped = new Map<string, number>();
const isSkipped = (key: string) => (skipped.get(key) ?? 0) > Date.now();

/** For tests: forget the skip list. */
export function resetChannelSync() {
	skipped.clear();
}

const BATCH = 100;

/**
 * Onboard new participants once per channel. Remember even manual joins, so a later
 * absence (including removal by a moderator) never triggers another invite.
 */
export async function syncLinkedChannels() {
	const config = await getEventConfig();
	if (!featureSet(config.features).linkChannels) return;
	const channels = linkedChannels(config.slackLinkedChannels);
	if (channels.length < 2) return;

	const members = new Map<string, Set<string>>();
	const problems: string[] = [];
	for (const channel of channels) {
		const res = await channelMembers(channel);
		if (res.ok) members.set(channel, new Set(res.members));
		else problems.push(`${channel}: ${res.error}`);
	}
	// Without every channel's member list we can't tell who is missing where.
	if (problems.length) return { added: 0, refused: [], problems };

	const bot = await botUserId();
	const everyone = new Set<string>();
	for (const set of members.values()) for (const id of set) if (id !== bot) everyone.add(id);

	const known = new Map(channels.map((channel) => [channel, new Set<string>()]));
	for (const row of await db
		.select()
		.from(slackOnboarding)
		.where(inArray(slackOnboarding.channel, channels))) {
		known.get(row.channel)!.add(row.slackId);
	}
	const observed: (typeof slackOnboarding.$inferInsert)[] = [];
	for (const [channel, set] of members) {
		const seen = known.get(channel)!;
		for (const id of config.slackBaselinePending ? everyone : set) {
			if (id !== bot && !seen.has(id)) observed.push({ channel, slackId: id });
		}
	}
	await db.transaction(async (tx) => {
		for (let i = 0; i < observed.length; i += 1000) {
			await tx
				.insert(slackOnboarding)
				.values(observed.slice(i, i + 1000))
				.onConflictDoNothing();
		}
		if (config.slackBaselinePending) {
			await tx
				.update(eventConfig)
				.set({ slackBaselinePending: false })
				.where(eq(eventConfig.id, 1));
		}
	});
	if (config.slackBaselinePending) return;
	const needsInvite = (channel: string, id: string) =>
		!members.get(channel)!.has(id) &&
		!known.get(channel)!.has(id) &&
		!isSkipped(`${channel}:${id}`);

	// Only people are copied across: bots, apps and deactivated accounts stay where they are.
	// Accounts are looked up only when they're missing somewhere, and a failed lookup waits
	// for the next run rather than guessing.
	const people = new Set<string>();
	for (const id of everyone) {
		const missingSomewhere = channels.some((channel) => needsInvite(channel, id));
		if (missingSomewhere && (await isActivePerson(id))) people.add(id);
	}

	let added = 0;
	const refused: string[] = [];
	for (const channel of channels) {
		const missing = [...people].filter((id) => needsInvite(channel, id));
		for (let i = 0; i < missing.length; i += BATCH) {
			const batch = missing.slice(i, i + BATCH);
			const res = await inviteOnce(channel, batch);
			if (!res) continue;
			if (!res.ok) {
				problems.push(`${channel}: ${res.error}`);
				break;
			}
			for (const f of res.failed) {
				skipped.set(`${channel}:${f.user}`, Date.now() + SKIP_MS);
				refused.push(`${f.user} in ${channel} (${f.error})`);
			}
			added += res.count;
		}
	}
	if (!added && !refused.length && !problems.length) return;
	return { added, refused, problems };
}

/**
 * The job wrapper: real problems are logged as errors and refusals as warnings, each on their
 * own line, so the summary line only appears (as plain info) when people were added.
 */
export async function channelSyncJob() {
	const report = await syncLinkedChannels();
	if (!report) return;
	for (const p of report.problems) console.error(`Channel sync stopped: ${p}`);
	if (report.refused.length)
		console.warn(`Channel sync skipped for 6h: ${report.refused.join(', ')}`);
	return report.added ? { added: report.added } : undefined;
}
