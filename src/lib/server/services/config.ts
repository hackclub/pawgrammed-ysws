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

/** The moment an event date begins: 00:00 UTC on that day. */
const startOf = (day: string) => new Date(`${day}T00:00:00Z`);

/** The moment a submission deadline has passed: 00:00 UTC on the day after its date. */
export function deadlinePassesAt(endDate: string) {
	return new Date(startOf(endDate).getTime() + 24 * 60 * 60 * 1000);
}

/**
 * The event settings, with read-only mode following the event's dates: it switches off when the
 * start date begins (00:00 UTC) and on when the deadline day has ended (00:00 UTC the day after).
 * Each happens once per date: every maker change reads these settings first, so it takes effect
 * the moment the date passes, and an admin can flip read-only by hand afterwards without it
 * flipping back. Moving a date gives it a new switch.
 */
export async function getEventConfig(exec: Executor = db, now = new Date()): Promise<EventConfig> {
	const row = await loadEventConfig(exec);
	const ended = now >= deadlinePassesAt(row.endDate);
	if (ended && row.deadlineLockedFor !== row.endDate) {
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
	if (!ended && now >= startOf(row.startDate) && row.startUnlockedFor !== row.startDate) {
		const [opened] = await exec
			.update(eventConfig)
			.set({ readOnly: false, startUnlockedFor: row.startDate })
			.where(
				and(
					eq(eventConfig.id, 1),
					eq(eventConfig.startDate, row.startDate),
					or(isNull(eventConfig.startUnlockedFor), ne(eventConfig.startUnlockedFor, row.startDate))
				)
			)
			.returning();
		if (opened)
			console.info(`[event] start date ${row.startDate} began, read-only mode switched off`);
		return opened ?? (await loadEventConfig(exec));
	}
	return row;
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
		| 'slackBulletinChannel'
	>
>;

/** Whether an admin-switchable feature is on right now. */
export async function featureOn(feature: Feature, exec: Executor = db) {
	return featureSet((await getEventConfig(exec)).features)[feature];
}

export async function updateEventConfig(update: EventConfigUpdate, now = new Date()) {
	// Applies a date that has just passed first, so an admin's change lands after it.
	const current = await getEventConfig(db, now);
	// A start date saved when it has already begun doesn't switch read-only off: only reaching it
	// does. (A deadline moved into the past does switch it on, on the next read.)
	const startAlreadyBegun =
		update.startDate !== undefined &&
		update.startDate !== current.startDate &&
		now >= startOf(update.startDate);
	const [row] = await db
		.update(eventConfig)
		.set(startAlreadyBegun ? { ...update, startUnlockedFor: update.startDate } : update)
		.where(eq(eventConfig.id, 1))
		.returning();
	return row!;
}
