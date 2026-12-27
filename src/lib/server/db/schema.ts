import { sql } from 'drizzle-orm';
import type { ReviewJustification } from '../integrations/ari';
import {
	bigserial,
	boolean,
	check,
	customType,
	date,
	doublePrecision,
	index,
	integer,
	jsonb,
	pgEnum,
	pgTable,
	primaryKey,
	smallint,
	text,
	timestamp,
	uniqueIndex,
	uuid
} from 'drizzle-orm/pg-core';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
	dataType: () => 'bytea'
});

/**
 * Personal details are sealed with the app's encryption key before they reach the database.
 * The codec is installed by db/index.ts, so this file stays loadable by drizzle-kit.
 */
const codec: { seal: (plain: string) => string; open: (sealed: string) => string | null } = {
	seal: () => {
		throw new Error('The column codec is not installed (import lib/server/db first)');
	},
	open: (sealed) => sealed
};
export function installColumnCodec(seal: (plain: string) => string, open: typeof codec.open) {
	codec.seal = seal;
	codec.open = open;
}
const SEALED = /^v\d+\./;

/** Text that is encrypted at rest. Values saved before encryption was added read as they are. */
const encryptedText = customType<{ data: string; driverData: string }>({
	dataType: () => 'text',
	toDriver: (value) => (value === '' ? '' : codec.seal(value)),
	fromDriver: (value) => (SEALED.test(value) ? (codec.open(value) ?? '') : value)
});

/** JSON that is encrypted at rest (stored as text). Unreadable values come back as null. */
const encryptedJson = <T>(name: string) =>
	customType<{ data: T; driverData: string }>({
		dataType: () => 'text',
		toDriver: (value) => codec.seal(JSON.stringify(value)),
		fromDriver: (value) => {
			try {
				const plain = SEALED.test(value) ? codec.open(value) : value;
				return (plain === null ? null : JSON.parse(plain)) as T;
			} catch {
				return null as T;
			}
		}
	})(name);

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
	timestamp('updated_at', { withTimezone: true })
		.notNull()
		.defaultNow()
		.$onUpdate(() => new Date());

export type Address = {
	name: string;
	line1: string;
	line2: string;
	city: string;
	state: string;
	postalCode: string;
	country: string;
};

export type HackatimeProject = {
	name: string;
	totalSeconds: number;
	languages: string[];
	mostRecentHeartbeat: string | null;
};

export const roleEnum = pgEnum('role', ['maker', 'admin']);

export const users = pgTable(
	'users',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		hcaId: text('hca_id').notNull().unique(),
		email: text('email').notNull(),
		firstName: text('first_name').notNull().default(''),
		lastName: text('last_name').notNull().default(''),
		// An organizer's confirmation that an unusual last name (none, initials) is the real one.
		nameNote: text('name_note').notNull().default(''),
		name: text('name').notNull().default(''),
		nickname: text('nickname').notNull().default(''),
		slackId: text('slack_id'),
		slackHandle: text('slack_handle').notNull().default(''),
		avatarUrl: text('avatar_url'),
		role: roleEnum('role').notNull().default('maker'),
		verificationStatus: text('verification_status'),
		yswsEligible: boolean('ysws_eligible').notNull().default(false),
		eligibilityCheckedAt: timestamp('eligibility_checked_at', { withTimezone: true }),
		// Encrypted at rest, like the Hackatime token below (see lib/server/crypto.ts).
		birthday: encryptedText('birthday'),
		phone: encryptedText('phone'),
		address: encryptedJson<Address>('address'),
		hackatimeId: text('hackatime_id').unique(),
		hackatimeToken: text('hackatime_token'),
		hackatimeSlackId: text('hackatime_slack_id'),
		hackatimeGithub: text('hackatime_github'),
		hackatimeConnectedAt: timestamp('hackatime_connected_at', { withTimezone: true }),
		hackatimeTrustLevel: text('hackatime_trust_level'),
		hackatimeCheckedAt: timestamp('hackatime_checked_at', { withTimezone: true }),
		/** When the project list was last pulled from Hackatime (the ban check doesn't touch it). */
		hackatimeSyncedAt: timestamp('hackatime_synced_at', { withTimezone: true }),
		hackatimeBannedAt: timestamp('hackatime_banned_at', { withTimezone: true }),
		hackatimeSeconds: integer('hackatime_seconds').notNull().default(0),
		hackatimeProjects: jsonb('hackatime_projects')
			.$type<HackatimeProject[]>()
			.notNull()
			.default([]),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
		lastLoginAt: timestamp('last_login_at', { withTimezone: true })
	},
	(t) => [
		index('users_email_idx').on(sql`lower(${t.email})`),
		index('users_slack_id_idx').on(t.slackId)
	]
);

export const sessions = pgTable(
	'sessions',
	{
		// SHA-256 of the cookie value. The raw token never reaches the database.
		tokenHash: text('token_hash').primaryKey(),
		userId: uuid('user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		createdAt: createdAt(),
		expiresAt: timestamp('expires_at', { withTimezone: true }).notNull()
	},
	(t) => [index('sessions_user_idx').on(t.userId), index('sessions_expires_idx').on(t.expiresAt)]
);

export const projectStatusEnum = pgEnum('project_status', [
	'draft',
	'submitted',
	'changes_requested',
	'approved',
	'rejected'
]);

export const projects = pgTable(
	'projects',
	{
		id: text('id').primaryKey(),
		userId: uuid('user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		title: text('title').notNull(),
		description: text('description').notNull().default(''),
		repoUrl: text('repo_url').notNull().default(''),
		demoUrl: text('demo_url').notNull().default(''),
		screenshotUrl: text('screenshot_url').notNull().default(''),
		aiDeclaration: text('ai_declaration').notNull().default(''),
		isPriorProject: boolean('is_prior_project').notNull().default(false),
		// Hardware can't be tried through a link, so its demo may be a video and it is reviewed
		// in Ari's hardware queue.
		track: text('track').$type<'software' | 'hardware'>().notNull().default('software'),
		updateDescription: text('update_description').notNull().default(''),
		reviewerNote: text('reviewer_note').notNull().default(''),
		// Set when the project was started from the idea machine: the idea's key (src/lib/ideas.ts).
		idea: text('idea'),
		hackatimeProjects: text('hackatime_projects')
			.array()
			.notNull()
			.default(sql`'{}'::text[]`),
		secondsLogged: integer('seconds_logged').notNull().default(0),
		status: projectStatusEnum('status').notNull().default('draft'),
		approvedMinutes: integer('approved_minutes').notNull().default(0),
		noteToMaker: text('note_to_maker').notNull().default(''),
		duplicateJustification: text('duplicate_justification').notNull().default(''),
		// The reviewer's hours write-up (Ari's justification, or the admin's deflation reason).
		reviewJustification: jsonb('review_justification').$type<ReviewJustification>(),
		// Ari's id for the open ship, while the project is in Ari's queue.
		ariShipId: text('ari_ship_id'),
		// Re-ships: which ship of the project is current (1 = the first), the approved minutes
		// from earlier ships, and the logged time and moment of the last approval. New work for
		// a re-ship is counted from there, as Ari does.
		ship: integer('ship').notNull().default(1),
		bankedMinutes: integer('banked_minutes').notNull().default(0),
		creditedSeconds: integer('credited_seconds').notNull().default(0),
		creditedAt: timestamp('credited_at', { withTimezone: true }),
		reviewerId: uuid('reviewer_id').references(() => users.id, { onDelete: 'set null' }),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
		submittedAt: timestamp('submitted_at', { withTimezone: true }),
		decidedAt: timestamp('decided_at', { withTimezone: true })
	},
	(t) => [
		index('projects_user_idx').on(t.userId),
		index('projects_status_idx').on(t.status),
		check('projects_approved_minutes_check', sql`${t.approvedMinutes} >= 0`)
	]
);

export const projectEvents = pgTable(
	'project_events',
	{
		id: bigserial('id', { mode: 'number' }).primaryKey(),
		projectId: text('project_id')
			.notNull()
			.references(() => projects.id, { onDelete: 'cascade' }),
		actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
		type: text('type').notNull(),
		message: text('message').notNull().default(''),
		// Internal events (review notes, fraud flags) are only shown to admins.
		internal: boolean('internal').notNull().default(false),
		data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
		createdAt: createdAt()
	},
	(t) => [index('project_events_project_idx').on(t.projectId, t.createdAt)]
);

/** What a maker can change between ships, kept per ship so nothing they wrote is lost. */
export type VersionFields = {
	title: string;
	description: string;
	repoUrl: string;
	demoUrl: string;
	screenshotUrl: string;
	aiDeclaration: string;
	updateDescription: string;
	reviewerNote: string;
};

// One row per decided ship of a project: v1 is the first ship, v2 the first update, and so on.
// The project row always holds what is live (the last approved ship, or the one being worked on);
// a rejected update's content lives here only.
export const projectVersions = pgTable(
	'project_versions',
	{
		id: bigserial('id', { mode: 'number' }).primaryKey(),
		projectId: text('project_id')
			.notNull()
			.references(() => projects.id, { onDelete: 'cascade' }),
		ship: integer('ship').notNull(),
		outcome: text('outcome').$type<'approved' | 'rejected'>().notNull(),
		fields: jsonb('fields').$type<VersionFields>().notNull(),
		// What the reviewers told the maker about this ship.
		note: text('note').notNull().default(''),
		// Minutes approved for this ship alone (0 when it wasn't approved).
		minutes: integer('minutes').notNull().default(0),
		decidedAt: timestamp('decided_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [uniqueIndex('project_versions_project_ship_idx').on(t.projectId, t.ship)]
);

export const pawsReasonEnum = pgEnum('paws_reason', [
	'project_approval',
	'project_adjustment',
	'project_revoked',
	'shop_order',
	'order_refund',
	'manual_grant',
	'manual_deduct',
	'legacy_import'
]);

// The paws ledger is append-only. A balance is always SUM(delta) for a user.
export const pawsLedger = pgTable(
	'paws_ledger',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		userId: uuid('user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		delta: integer('delta').notNull(),
		reason: pawsReasonEnum('reason').notNull(),
		projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
		orderId: text('order_id').references(() => orders.id, { onDelete: 'set null' }),
		actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
		note: text('note').notNull().default(''),
		createdAt: createdAt()
	},
	(t) => [
		index('paws_ledger_user_idx').on(t.userId, t.createdAt),
		index('paws_ledger_project_idx').on(t.projectId),
		check('paws_ledger_delta_check', sql`${t.delta} <> 0`)
	]
);

// How a prize reaches the maker: posted to them, or sent as an HCB grant.
export const itemKindEnum = pgEnum('item_kind', ['shipment', 'grant']);

export const shopItems = pgTable(
	'shop_items',
	{
		id: text('id').primaryKey(),
		position: integer('position').notNull().default(0),
		name: text('name').notNull(),
		description: text('description').notNull().default(''),
		image: text('image').notNull().default(''),
		price: integer('price').notNull(),
		kind: itemKindEnum('kind').notNull().default('shipment'),
		hours: integer('hours').notNull().default(0),
		variants: text('variants')
			.array()
			.notNull()
			.default(sql`'{}'::text[]`),
		// Paws for each variant, in the same order as `variants`. Empty, or 0 at a position,
		// means that variant costs `price`.
		variantPrices: integer('variant_prices')
			.array()
			.notNull()
			.default(sql`'{}'::integer[]`),
		// A picture for each variant, in the same order as `variants`. Empty, or '' at a
		// position, means that variant shows `image`.
		variantImages: text('variant_images')
			.array()
			.notNull()
			.default(sql`'{}'::text[]`),
		inStock: boolean('in_stock').notNull().default(true),
		// null means unlimited.
		stock: integer('stock'),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
		archivedAt: timestamp('archived_at', { withTimezone: true })
	},
	(t) => [
		check('shop_items_price_check', sql`${t.price} > 0`),
		check('shop_items_stock_check', sql`${t.stock} IS NULL OR ${t.stock} >= 0`)
	]
);

export const orderStatusEnum = pgEnum('order_status', ['pending', 'shipped', 'cancelled']);
export const cancelledByEnum = pgEnum('cancelled_by', ['maker', 'admin']);

export const orders = pgTable(
	'orders',
	{
		id: text('id').primaryKey(),
		userId: uuid('user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		itemId: text('item_id')
			.notNull()
			.references(() => shopItems.id, { onDelete: 'restrict' }),
		// Copied from the item when ordered, so later edits to the item don't rewrite history.
		itemName: text('item_name').notNull(),
		itemImage: text('item_image').notNull().default(''),
		itemKind: itemKindEnum('item_kind').notNull().default('shipment'),
		variant: text('variant').notNull(),
		quantity: smallint('quantity').notNull(),
		unitPrice: integer('unit_price').notNull(),
		totalPaws: integer('total_paws').notNull(),
		// The shipping address as it was when ordered. Encrypted at rest.
		address: encryptedText('address').notNull(),
		notes: text('notes').notNull().default(''),
		status: orderStatusEnum('status').notNull().default('pending'),
		// Postal tracking for shipments, the grant link for grants.
		trackingNumber: text('tracking_number').notNull().default(''),
		// Optional note from the fulfiller, sent to the maker with the fulfilled DM.
		fulfilmentNote: text('fulfilment_note').notNull().default(''),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
		shippedAt: timestamp('shipped_at', { withTimezone: true }),
		cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
		cancelledBy: cancelledByEnum('cancelled_by')
	},
	(t) => [
		index('orders_user_idx').on(t.userId, t.createdAt),
		index('orders_status_idx').on(t.status),
		check('orders_quantity_check', sql`${t.quantity} BETWEEN 1 AND 10`),
		check('orders_total_check', sql`${t.totalPaws} = ${t.unitPrice} * ${t.quantity}`)
	]
);

export const notifications = pgTable(
	'notifications',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		userId: uuid('user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		type: text('type').notNull(),
		title: text('title').notNull(),
		message: text('message').notNull(),
		createdAt: createdAt(),
		readAt: timestamp('read_at', { withTimezone: true })
	},
	(t) => [index('notifications_user_idx').on(t.userId, t.createdAt)]
);

export const eventConfig = pgTable(
	'event_config',
	{
		id: smallint('id').primaryKey().default(1),
		eventName: text('event_name').notNull(),
		submissionsOpen: boolean('submissions_open').notNull().default(true),
		resubmissionsOpen: boolean('resubmissions_open').notNull().default(true),
		startDate: date('start_date').notNull(),
		endDate: date('end_date').notNull(),
		multiplier: doublePrecision('multiplier').notNull().default(1),
		maxPawsCap: integer('max_paws_cap').notNull().default(25),
		announcement: text('announcement').notNull().default(''),
		// Pauses every maker write (projects, shop, orders); admins and Ari keep working.
		readOnly: boolean('read_only').notNull().default(false),
		// The deadline (end_date) whose passing already switched read-only on, so it happens once per
		// deadline and an admin can switch it back off afterwards.
		deadlineLockedFor: date('deadline_locked_for'),
		// The start date whose arrival already switched read-only off (likewise once per start date).
		startUnlockedFor: date('start_unlocked_for'),
		// Feature switches by name (see FEATURES); a missing key means the feature's default.
		features: jsonb('features').$type<Partial<Record<string, boolean>>>().notNull().default({}),
		slackReviewChannel: text('slack_review_channel').notNull().default(''),
		slackMakersChannel: text('slack_makers_channel').notNull().default(''),
		// One-time onboarding across these channels (comma-separated IDs).
		slackLinkedChannels: text('slack_linked_channels').notNull().default(''),
		slackBaselinePending: boolean('slack_baseline_pending').notNull().default(false),
		// Every message posted here is shown under Announcements on the dashboard.
		slackBulletinChannel: text('slack_bulletin_channel').notNull().default(''),
		updatedAt: updatedAt()
	},
	(t) => [
		check('event_config_singleton', sql`${t.id} = 1`),
		check('event_config_multiplier_check', sql`${t.multiplier} > 0`),
		check('event_config_cap_check', sql`${t.maxPawsCap} > 0`)
	]
);

// A permanent record that this account needs no more invites, even after leaving Slack channels.
export const slackOnboarding = pgTable(
	'slack_onboarding',
	{
		channel: text('channel').notNull(),
		slackId: text('slack_id').notNull()
	},
	(t) => [primaryKey({ columns: [t.channel, t.slackId] })]
);

// A copy of the announcements channel's messages, refreshed every minute by the bulletin job.
export const bulletinPosts = pgTable(
	'bulletin_posts',
	{
		// Slack's message timestamp, which is the message's id within its channel.
		ts: text('ts').primaryKey(),
		channel: text('channel').notNull(),
		author: text('author').notNull().default(''),
		authorAvatar: text('author_avatar'),
		html: text('html').notNull(),
		postedAt: timestamp('posted_at', { withTimezone: true }).notNull(),
		edited: boolean('edited').notNull().default(false),
		updatedAt: updatedAt()
	},
	(t) => [index('bulletin_posts_posted_idx').on(t.postedAt)]
);

export type BulletinPost = typeof bulletinPosts.$inferSelect;

export const submissionStateEnum = pgEnum('submission_state', [
	'queued',
	'blocked',
	'sent',
	'unified_synced',
	'error',
	'needs_manual_fix',
	'revoked'
]);

// One row per approved project: what was (or will be) sent to the program's Airtable.
export const yswsSubmissions = pgTable(
	'ysws_submissions',
	{
		id: text('id').primaryKey(),
		projectId: text('project_id')
			.notNull()
			.references(() => projects.id, { onDelete: 'cascade' }),
		// One record per approved ship: a re-ship gets its own record with only its new hours.
		ship: integer('ship').notNull().default(1),
		minutes: integer('minutes'),
		loggedSeconds: integer('logged_seconds'),
		earlierMinutes: integer('earlier_minutes').notNull().default(0),
		// Snapshot on first approval. Reversals restore the exact prior ledger total.
		earlierPaws: integer('earlier_paws').notNull().default(0),
		awardedPaws: integer('awarded_paws').notNull().default(0),
		pawsMultiplier: doublePrecision('paws_multiplier').notNull().default(1),
		windowStart: timestamp('window_start', { withTimezone: true }),
		state: submissionStateEnum('state').notNull().default('queued'),
		recordId: text('record_id'),
		airtableTable: text('airtable_table'),
		pushedMinutes: integer('pushed_minutes'),
		yswsRecordId: text('ysws_record_id'),
		unifiedSubmitting: boolean('unified_submitting'),
		error: text('error'),
		attempts: integer('attempts').notNull().default(0),
		// The Airtable record as sent (names, birthday, address). Encrypted at rest.
		payload: encryptedJson<Record<string, unknown>>('payload'),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
		lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }),
		sentAt: timestamp('sent_at', { withTimezone: true }),
		firstSubmittedAt: timestamp('first_submitted_at', { withTimezone: true }),
		revokedAt: timestamp('revoked_at', { withTimezone: true })
	},
	(t) => [
		index('ysws_submissions_state_idx').on(t.state),
		uniqueIndex('ysws_submissions_project_ship_idx').on(t.projectId, t.ship)
	]
);

// Fallback screenshot storage, used only when the Hack Club CDN is not configured.
// Every Ari webhook delivery once, by its delivery id, so a retry is never applied twice.
export const ariDeliveries = pgTable(
	'ari_deliveries',
	{
		deliveryId: text('delivery_id').primaryKey(),
		projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
		event: text('event').notNull(),
		outcome: text('outcome').notNull().default(''),
		// Encrypted at rest; emptied after a month unless an approval is still held on it.
		payload: encryptedJson<Record<string, unknown>>('payload').notNull(),
		receivedAt: createdAt()
	},
	(t) => [index('ari_deliveries_project_idx').on(t.projectId)]
);

/** Slack reminders admins sent from Event Controls, with how many reached makers. */
export const slackReminders = pgTable('slack_reminders', {
	id: uuid('id').primaryKey().defaultRandom(),
	audience: text('audience').notNull(),
	message: text('message').notNull(),
	sentBy: uuid('sent_by').references(() => users.id, { onDelete: 'set null' }),
	recipients: integer('recipients').notNull().default(0),
	delivered: integer('delivered').notNull().default(0),
	failed: integer('failed').notNull().default(0),
	createdAt: createdAt(),
	finishedAt: timestamp('finished_at', { withTimezone: true })
});

export const uploads = pgTable('uploads', {
	name: text('name').primaryKey(),
	mime: text('mime').notNull(),
	data: bytea('data').notNull(),
	userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
	createdAt: createdAt()
});

// Counters that have to survive a restart (the per-person daily upload allowance).
export const rateCounters = pgTable('rate_counters', {
	key: text('key').primaryKey(),
	count: integer('count').notNull().default(0),
	resetAt: timestamp('reset_at', { withTimezone: true }).notNull()
});

// Our own usage counts: one row per page visit (with the time the tab was in view) and one per
// idea rolled on the idea machine. No IP address or browser details are kept.
export const siteEvents = pgTable(
	'site_events',
	{
		id: bigserial('id', { mode: 'number' }).primaryKey(),
		kind: text('kind').$type<'visit' | 'idea_rolled'>().notNull(),
		// The browser's id for a visit, so its later "time on page" reports update the same row.
		visitId: text('visit_id').unique(),
		// The page's route id (e.g. /dashboard/projects), from the list in lib/tracking.ts.
		route: text('route').notNull().default(''),
		seconds: integer('seconds').notNull().default(0),
		// For an idea roll: the idea's key (src/lib/ideas.ts).
		detail: text('detail').notNull().default(''),
		userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
		createdAt: createdAt()
	},
	(t) => [index('site_events_kind_created_idx').on(t.kind, t.createdAt)]
);

export const legacyImports = pgTable('legacy_imports', {
	id: text('id').primaryKey(),
	importedAt: createdAt(),
	summary: jsonb('summary').$type<Record<string, number>>().notNull()
});

export type User = typeof users.$inferSelect;
export type Project = typeof projects.$inferSelect;
export type ShopItem = typeof shopItems.$inferSelect;
export type Order = typeof orders.$inferSelect;
export type EventConfig = typeof eventConfig.$inferSelect;
export type YswsSubmission = typeof yswsSubmissions.$inferSelect;
export type ProjectVersion = typeof projectVersions.$inferSelect;
export type ProjectEvent = typeof projectEvents.$inferSelect;
