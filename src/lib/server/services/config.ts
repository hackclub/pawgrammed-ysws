import { and, eq, isNull, ne, or } from 'drizzle-orm';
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

/** The moment a submission deadline has passed: 00:00 UTC on the day after its date. */
export function deadlinePassesAt(endDate: string) {
	return new Date(Date.parse(`${endDate}T00:00:00Z`) + 24 * 60 * 60 * 1000);
}

/**
 * The event settings. Once the submission deadline has passed, this switches read-only mode on,
 * once per deadline: every maker change reads these settings first, so it takes effect the moment
 * the deadline passes. An admin can switch read-only back off afterwards and it stays off, unless
 * the deadline is moved and that new one passes too.
 */
export async function getEventConfig(exec: Executor = db, now = new Date()): Promise<EventConfig> {
	const row = await loadEventConfig(exec);
	if (row.deadlineLockedFor === row.endDate || now < deadlinePassesAt(row.endDate)) return row;
	const [locked] = await exec
		.update(eventConfig)
		.set({ readOnly: true, deadlineLockedFor: row.endDate })
		.where(
			and(
				eq(eventConfig.id, 1),
				eq(eventConfig.endDate, row.endDate),
				or(isNull(eventConfig.deadlineLockedFor), ne(eventConfig.deadlineLockedFor, row.endDate))
			)
		)
		.returning();
	if (locked) console.info(`[event] deadline ${row.endDate} passed, read-only mode switched on`);
	// Nothing updated means another request got there first (or the deadline just changed).
	return locked ?? (await loadEventConfig(exec));
}

async function loadEventConfig(exec: Executor): Promise<EventConfig> {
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
	// Applies a deadline that has just passed first, so an admin's change lands after it.
	await getEventConfig();
	const [row] = await db.update(eventConfig).set(update).where(eq(eventConfig.id, 1)).returning();
	return row!;
}
