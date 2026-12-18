import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db';
import { projects, type Project } from '../db/schema';
import { makeUser, resetDatabase } from '../testing/db';
import { featureSet } from '#lib/features.ts';
import { getEventConfig, updateEventConfig } from './config';
import { adjustPaws } from './paws';
import { createItem, placeOrder } from './shop';
import { shipPost } from './slack-channels';

describe('Feature switches', () => {
	beforeEach(resetDatabase);
	afterEach(() => vi.unstubAllGlobals());

	it('fills in defaults for switches that were never set', async () => {
		expect(featureSet({})).toMatchObject({ shop: true, explore: true, reviewPosts: false });
		expect(featureSet({ shop: false }).shop).toBe(false);
		expect((await getEventConfig()).readOnly).toBe(false);
	});

	it('refuses orders while the shop is switched off', async () => {
		const admin = await makeUser();
		const maker = await makeUser({
			birthday: '2010-05-05',
			address: {
				name: 'Kid',
				line1: '1 St',
				line2: '',
				city: 'Pune',
				state: 'MH',
				postalCode: '411001',
				country: 'IN'
			}
		});
		await adjustPaws({ userId: maker.id, delta: 20, note: 'seed', actorId: admin.id });
		const item = await createItem({
			name: 'Cat ears',
			description: '',
			image: '',
			price: 5,
			variants: ['Pink'],
			inStock: true,
			stock: null
		});
		await updateEventConfig({ features: { shop: false } });
		const order = { itemId: item.id, variant: 'Pink', quantity: 1, notes: '' };
		await expect(placeOrder(maker, order)).rejects.toThrow(/shop is closed/);
		await updateEventConfig({ features: { shop: true } });
		await expect(placeOrder(maker, order)).resolves.toMatchObject({ balance: 15 });
	});

	it('posts a ship to the review channel with its new time, and escapes maker text', async () => {
		const maker = await makeUser({ name: 'Ana <!here>' });
		const [p] = await db
			.insert(projects)
			.values({ id: 'p1', userId: maker.id, title: 'Paw Bot', secondsLogged: 5 * 3600 })
			.returning();
		expect(shipPost(p!, maker)).toMatch(
			/^:shipyard_ship: \*New ship:\* <.*\/admin\/submissions\/p1\|Paw Bot> by Ana &lt;!here&gt;, 5h logged\.$/
		);
		const update: Project = {
			...p!,
			ship: 2,
			creditedSeconds: 3 * 3600,
			updateDescription: 'Dog facts'
		};
		expect(shipPost(update, maker)).toContain('*Update ship 2:*');
		expect(shipPost(update, maker)).toContain('2h logged since its last approval.\n>Dog facts');
	});
});

describe('Submission deadline', () => {
	beforeEach(resetDatabase);

	it('switches read-only on once the deadline day has ended in UTC, once per deadline', async () => {
		await updateEventConfig({ endDate: '2027-01-31', readOnly: false });

		// Still the 31st in UTC: open.
		expect((await getEventConfig(db, new Date('2027-01-31T23:59:59Z'))).readOnly).toBe(false);
		// 00:00 UTC on 1 Feb: read-only.
		expect((await getEventConfig(db, new Date('2027-02-01T00:00:00Z'))).readOnly).toBe(true);

		// An admin turns it back off afterwards, and it stays off.
		await updateEventConfig({ readOnly: false });
		expect((await getEventConfig(db, new Date('2027-02-02T12:00:00Z'))).readOnly).toBe(false);

		// Moving the deadline gives it a new one to watch.
		await updateEventConfig({ endDate: '2027-02-10' });
		expect((await getEventConfig(db, new Date('2027-02-10T12:00:00Z'))).readOnly).toBe(false);
		expect((await getEventConfig(db, new Date('2027-02-11T00:00:01Z'))).readOnly).toBe(true);
	});
});
