import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { db } from './db';
import { eventConfig, legacyImports, pawsLedger, sessions, shopItems, users } from './db/schema';
import { resetDatabase } from './testing/db';
import { importLegacyStore } from './migrate';
import { balanceOf } from './services/paws';
import { sha256 } from './crypto';

const userId = '7a1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';

describe('legacy import', () => {
	beforeEach(async () => {
		await resetDatabase();
		await db.delete(legacyImports);
		await db.execute(sql`drop table if exists pawgrammed_store`);
		await db.execute(
			sql`create table pawgrammed_store (key text primary key, value jsonb not null)`
		);
		const put = (key: string, value: unknown) =>
			db.execute(
				sql`insert into pawgrammed_store values (${key}, ${JSON.stringify(value)}::jsonb)`
			);
		await put('users', [
			{
				id: userId,
				hca_id: 'ident!abc',
				email: 'Kid@Example.test',
				first_name: 'Kid',
				last_name: 'A',
				name: 'Kid A',
				role: 'Maker',
				ysws_eligible: true,
				verification_status: 'verified',
				pawprints: 7,
				hackatime_key: 'should-not-be-copied',
				address: {
					name: 'Kid A',
					line1: '1 St',
					city: 'C',
					state: 'S',
					postal_code: '1',
					country: 'IN'
				},
				created_at: '2026-12-01T00:00:00Z'
			},
			{ id: 'not-a-uuid', hca_id: 'ident!bad' }
		]);
		await put('sessions', {
			[sha256('tok')]: { userId, createdAt: Date.now() },
			stale: { userId, createdAt: 0 }
		});
		await put('shop_items', [
			{ id: 'cat-ears', name: 'cat ears', price: 2, hours: 2, variants: ['Pink'], in_stock: true }
		]);
		await put('event_config', {
			event_name: 'Pawgrammed',
			start_date: '2026-12-15',
			end_date: '2027-01-31',
			multiplier: 1,
			max_paws_cap: 25
		});
		await put('projects', []);
		await put('orders', []);
		await put('paws_ledger', []);
		await put('unified_outbox', []);
	});

	it('copies users, sessions, items and config, and carries balances into the ledger', async () => {
		const summary = await importLegacyStore();
		expect(summary).toMatchObject({
			users: 1,
			sessions: 1,
			shopItems: 1,
			eventConfig: 1,
			ledger: 1
		});
		const [user] = await db.select().from(users);
		expect(user).toMatchObject({
			id: userId,
			email: 'kid@example.test',
			role: 'maker',
			yswsEligible: true
		});
		expect(user!.address?.postalCode).toBe('1');
		expect(JSON.stringify(user)).not.toContain('should-not-be-copied');
		expect(await balanceOf(db, userId)).toBe(7);
		expect((await db.select().from(pawsLedger))[0]!.reason).toBe('legacy_import');
		expect(await db.select().from(sessions)).toHaveLength(1);
		expect((await db.select().from(shopItems))[0]!.price).toBe(2);
		expect((await db.select().from(eventConfig))[0]!.startDate).toBe('2026-12-15');
	});

	it('runs only once', async () => {
		await importLegacyStore();
		expect(await importLegacyStore()).toBeNull();
		expect(await db.select().from(users)).toHaveLength(1);
	});
});
