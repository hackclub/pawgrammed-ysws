import { sql } from 'drizzle-orm';
import { DATABASE_URL } from '$app/env/private';
import { db } from '../db';
import { eventConfig, users } from '../db/schema';
import { DEFAULT_EVENT_CONFIG } from '../services/config';
import { migrateDatabase } from '../migrate';
import { settleBackground } from '../services/projects';

let migrated = false;

/** Fresh, migrated database for a test file. Only ever points at the test database. */
export async function resetDatabase() {
	await settleBackground();
	if (!/\/pawgrammed_test(\?|$)/.test(DATABASE_URL))
		throw new Error('Refusing to reset a database that is not the test database');
	if (!migrated) {
		await db.execute(sql`drop schema if exists public cascade`);
		await db.execute(sql`drop schema if exists drizzle cascade`);
		await db.execute(sql`create schema public`);
		await migrateDatabase();
		migrated = true;
	}
	await db.execute(sql`
		truncate users, sessions, projects, project_events, paws_ledger, shop_items, orders,
		notifications, event_config, ysws_submissions, uploads, ari_deliveries, slack_reminders,
		project_versions, rate_counters, site_events, slack_onboarding restart identity cascade
	`);
	// A deadline far off and the start date already handled, so read-only mode never flips by
	// itself in tests that don't set dates (the real defaults would, as those dates pass).
	await db.insert(eventConfig).values({
		...DEFAULT_EVENT_CONFIG,
		endDate: '2099-12-31',
		startUnlockedFor: DEFAULT_EVENT_CONFIG.startDate
	});
}

let counter = 0;
export async function makeUser(overrides: Partial<typeof users.$inferInsert> = {}) {
	counter++;
	const [user] = await db
		.insert(users)
		.values({
			hcaId: `ident!test${counter}`,
			email: `maker${counter}@example.test`,
			firstName: 'Tess',
			lastName: 'Maker',
			name: `Test Maker${counter}`,
			yswsEligible: true,
			verificationStatus: 'verified',
			...overrides
		})
		.returning();
	return user!;
}
