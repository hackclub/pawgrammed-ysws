import { eq } from 'drizzle-orm';
import { db, type Executor } from '../db';
import { eventConfig, type EventConfig } from '../db/schema';
import { featureSet, type Feature } from '#lib/features.ts';

export const DEFAULT_EVENT_CONFIG = {
	id: 1,
	eventName: 'Tailon',
	submissionsOpen: true,
	resubmissionsOpen: true,
	startDate: '2026-12-15',
	endDate: '2027-01-31',
	multiplier: 1,
	maxPawsCap: 25,
	announcement: ''
} as const;

export async function getEventConfig(exec: Executor = db): Promise<EventConfig> {
	const [row] = await exec.select().from(eventConfig).where(eq(eventConfig.id, 1));
	if (row) return row;
	const [created] = await exec
		.insert(eventConfig)
		.values(DEFAULT_EVENT_CONFIG)
		.onConflictDoNothing()
		.returning();
	return created ?? (await exec.select().from(eventConfig).where(eq(eventConfig.id, 1)))[0]!;
}

export type EventConfigUpdate = Partial<
	Pick<
		EventConfig,
		| 'eventName'
		| 'submissionsOpen'
		| 'resubmissionsOpen'
		| 'startDate'
		| 'endDate'
		| 'multiplier'
		| 'maxPawsCap'
		| 'announcement'
		| 'readOnly'
		| 'features'
		| 'slackReviewChannel'
		| 'slackMakersChannel'
		| 'slackLinkedChannels'
	>
>;

/** Whether an admin-switchable feature is on right now. */
export async function featureOn(feature: Feature, exec: Executor = db) {
	return featureSet((await getEventConfig(exec)).features)[feature];
}

export async function updateEventConfig(update: EventConfigUpdate) {
	await getEventConfig();
	const [row] = await db.update(eventConfig).set(update).where(eq(eventConfig.id, 1)).returning();
	return row!;
}
