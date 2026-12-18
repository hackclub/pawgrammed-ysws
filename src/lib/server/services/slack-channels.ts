import { PUBLIC_URL } from '$app/env/private';
import type { Project, User } from '../db/schema';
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
 * Adds a maker to the makers channel when they log in, when that's switched on. Someone already
 * in the channel counts as done. Never throws and never holds up the login.
 */
export async function inviteMaker(maker: Pick<User, 'id' | 'slackId'>) {
	try {
		if (!maker.slackId) return;
		const config = await getEventConfig();
		if (!featureSet(config.features).inviteMakers || !config.slackMakersChannel) return;
		const res = await inviteToChannel(config.slackMakersChannel, maker.slackId);
		if (!res.ok) console.error(`Makers channel invite failed for ${maker.id}: ${res.error}`);
	} catch (err) {
		console.error('Makers channel invite failed:', (err as Error).message);
	}
}
