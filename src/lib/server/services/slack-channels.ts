import { PUBLIC_URL } from '$app/env/private';
import { db } from '../db';
import { projectEvents, type Project, type User } from '../db/schema';
import { inviteToChannel, postToChannel, slackEscape, slackLink } from '../integrations/slack';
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

/**
 * Adds an approved maker to the makers channel, when that's switched on. A failure (often a
 * missing Slack scope) is noted on the project's timeline for admins. Never throws.
 */
export async function inviteApprovedMaker(projectId: string, maker: User) {
	try {
		const config = await getEventConfig();
		if (!featureSet(config.features).inviteApproved || !config.slackMakersChannel) return;
		if (!maker.slackId) return;
		const res = await inviteToChannel(config.slackMakersChannel, maker.slackId);
		if (res.ok) return;
		await db.insert(projectEvents).values({
			projectId,
			actorId: null,
			type: 'note',
			internal: true,
			message: `Couldn't add the maker to the makers channel on Slack (${res.error}). Invite them by hand.`,
			data: {}
		});
	} catch (err) {
		console.error('Makers channel invite failed:', (err as Error).message);
	}
}
