import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '../db';
import { notifications, orders, shopItems } from '../db/schema';
import { makeUser, resetDatabase } from '../testing/db';
import { adjustPaws, balanceOf } from './paws';
import {
	cancelledMessage,
	cancelOwnOrder,
	createItem,
	fulfilledMessage,
	placeOrder,
	ShopError,
	toItemView,
	updateItem,
	updateOrderAsAdmin,
	variantsToText
} from './shop';

const address = {
	name: 'K',
	line1: '1 St',
	line2: '',
	city: 'C',
	state: 'S',
	postalCode: '1',
	country: 'IN'
};

describe('shop', () => {
	beforeEach(resetDatabase);

	async function setup(
		balance: number,
		stock: number | null = null,
		kind: 'shipment' | 'grant' = 'shipment'
	) {
		const admin = await makeUser({ email: 'admin@example.test', role: 'admin' });
		const maker = await makeUser({ address });
		if (balance)
			await adjustPaws({ userId: maker.id, delta: balance, note: 'seed', actorId: admin.id });
		const item = await createItem({
			name: 'Cat ears',
			description: '',
			image: '',
			price: 5,
			kind,
			variants: ['Pink'],
			inStock: true,
			stock
		});
		return { admin, maker, item };
	}

	it('spends paws and records the order and ledger entry together', async () => {
		const { maker, item } = await setup(12);
		const { order, balance } = await placeOrder(maker, {
			itemId: item.id,
			variant: 'Pink',
			quantity: 2,
			notes: ''
		});
		expect(order.totalPaws).toBe(10);
		expect(balance).toBe(2);
		expect(order.address).toContain('1 St');
	});

	it('never lets parallel orders spend the same paws twice', async () => {
		const { maker, item } = await setup(5);
		const attempts = await Promise.allSettled(
			Array.from({ length: 6 }, () =>
				placeOrder(maker, { itemId: item.id, variant: 'Pink', quantity: 1, notes: '' })
			)
		);
		expect(attempts.filter((a) => a.status === 'fulfilled')).toHaveLength(1);
		expect(await balanceOf(db, maker.id)).toBe(0);
		expect(await db.select().from(orders)).toHaveLength(1);
	});

	it('never oversells limited stock', async () => {
		const { admin, item } = await setup(0, 2);
		const buyers = await Promise.all(Array.from({ length: 4 }, () => makeUser({ address })));
		for (const b of buyers)
			await adjustPaws({ userId: b.id, delta: 50, note: 'seed', actorId: admin.id });
		const attempts = await Promise.allSettled(
			buyers.map((b) => placeOrder(b, { itemId: item.id, variant: 'Pink', quantity: 1, notes: '' }))
		);
		expect(attempts.filter((a) => a.status === 'fulfilled')).toHaveLength(2);
		const [after] = await db.select().from(shopItems).where(eq(shopItems.id, item.id));
		expect(after!.stock).toBe(0);
	});

	it('refuses orders it can not afford, with the shortfall', async () => {
		const { maker, item } = await setup(3);
		await expect(
			placeOrder(maker, { itemId: item.id, variant: 'Pink', quantity: 1, notes: '' })
		).rejects.toThrow(/2 more paws/);
	});

	it('charges the price of the variant picked', async () => {
		const { maker } = await setup(250);
		const pi = await createItem({
			name: 'Raspberry Pi 500',
			description: '',
			image: '',
			price: 90,
			kind: 'shipment',
			variants: ['Pi 500', 'Pi 500+ = 200'],
			inStock: true,
			stock: null
		});
		expect(pi.variants).toEqual(['Pi 500', 'Pi 500+']);
		expect(toItemView(pi, 0).variantPrices).toEqual([90, 200]);
		expect(variantsToText(pi)).toEqual(['Pi 500', 'Pi 500+ = 200']);
		const { order, balance } = await placeOrder(maker, {
			itemId: pi.id,
			variant: 'Pi 500+',
			quantity: 1,
			notes: ''
		});
		expect(order.unitPrice).toBe(200);
		expect(balance).toBe(50);
		await expect(
			placeOrder(maker, { itemId: pi.id, variant: 'Pi 500', quantity: 1, notes: '' })
		).rejects.toThrow(/40 more paws/);
	});

	it('shows and orders the picture of the variant picked', async () => {
		const { maker } = await setup(100);
		const input = {
			name: 'Bracelet',
			description: '',
			image: '/images/blue.webp',
			price: 40,
			kind: 'shipment' as const,
			variants: ['Blue', 'Pink', 'Green'],
			inStock: true,
			stock: null
		};
		const created = await createItem(input);
		const [item] = await db
			.update(shopItems)
			.set({ variantImages: ['', '/images/pink.webp', '/images/green.webp'] })
			.where(eq(shopItems.id, created.id))
			.returning();
		expect(toItemView(item!, 0).variantImages).toEqual([
			'/images/blue.webp',
			'/images/pink.webp',
			'/images/green.webp'
		]);
		const { order } = await placeOrder(maker, {
			itemId: item!.id,
			variant: 'Pink',
			quantity: 1,
			notes: ''
		});
		expect(order.itemImage).toBe('/images/pink.webp');

		// Editing the item in the admin form keeps each remaining variant's own picture.
		const edited = await updateItem(item!.id, { ...input, variants: ['Green', 'Blue', 'Red'] });
		expect(edited.variantImages).toEqual(['/images/green.webp', '', '']);
		expect(toItemView(edited, 0).variantImages).toEqual([
			'/images/green.webp',
			'/images/blue.webp',
			'/images/blue.webp'
		]);
	});

	it('refuses unlisted variants and ineligible makers', async () => {
		const { maker, item } = await setup(20);
		await expect(
			placeOrder(maker, { itemId: item.id, variant: 'Gold', quantity: 1, notes: '' })
		).rejects.toBeInstanceOf(ShopError);
		const adult = await makeUser({
			address,
			yswsEligible: false,
			verificationStatus: 'verified_but_over_18'
		});
		await expect(
			placeOrder(adult, { itemId: item.id, variant: 'Pink', quantity: 1, notes: '' })
		).rejects.toThrow(/18 or under/);
	});

	it('refunds exactly once when an order is cancelled', async () => {
		const { admin, maker, item } = await setup(10);
		const { order } = await placeOrder(maker, {
			itemId: item.id,
			variant: 'Pink',
			quantity: 1,
			notes: ''
		});
		const results = await Promise.allSettled([
			cancelOwnOrder(maker, order.id),
			updateOrderAsAdmin(admin, order.id, {
				status: 'cancelled',
				trackingNumber: '',
				fulfilmentNote: ''
			})
		]);
		expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
		expect(await balanceOf(db, maker.id)).toBe(10);
		await expect(
			updateOrderAsAdmin(admin, order.id, {
				status: 'pending',
				trackingNumber: '',
				fulfilmentNote: ''
			})
		).rejects.toThrow(/already refunded/);
	});

	it("won't let one maker cancel another's order", async () => {
		const { maker, item } = await setup(10);
		const other = await makeUser();
		const { order } = await placeOrder(maker, {
			itemId: item.id,
			variant: 'Pink',
			quantity: 1,
			notes: ''
		});
		await expect(cancelOwnOrder(other, order.id)).rejects.toThrow(/not found/);
	});

	it('never ends up both shipped and refunded', async () => {
		const { admin, maker, item } = await setup(10);
		const { order } = await placeOrder(maker, {
			itemId: item.id,
			variant: 'Pink',
			quantity: 1,
			notes: ''
		});
		await Promise.allSettled([
			cancelOwnOrder(maker, order.id),
			updateOrderAsAdmin(admin, order.id, {
				status: 'shipped',
				trackingNumber: 'T1',
				fulfilmentNote: ''
			})
		]);
		const [after] = await db.select().from(orders).where(eq(orders.id, order.id));
		const refunded = (await balanceOf(db, maker.id)) === 10;
		expect(after!.status === 'cancelled').toBe(refunded);
		if (after!.status === 'shipped') {
			await expect(
				updateOrderAsAdmin(admin, order.id, {
					status: 'pending',
					trackingNumber: '',
					fulfilmentNote: ''
				})
			).rejects.toThrow(/can not be moved back/);
		}
	});

	it('copies the item type onto the order and needs a link to fulfil a grant', async () => {
		const { admin, maker, item } = await setup(10, null, 'grant');
		const { order } = await placeOrder(maker, {
			itemId: item.id,
			variant: 'Pink',
			quantity: 1,
			notes: ''
		});
		expect(order.itemKind).toBe('grant');
		await expect(
			updateOrderAsAdmin(admin, order.id, {
				status: 'shipped',
				trackingNumber: '',
				fulfilmentNote: ''
			})
		).rejects.toThrow(/grant link/);
		const done = await updateOrderAsAdmin(admin, order.id, {
			status: 'shipped',
			trackingNumber: 'https://hcb.hackclub.com/grants/abc',
			fulfilmentNote: 'Enjoy!'
		});
		expect(done.status).toBe('shipped');
		expect(done.fulfilmentNote).toBe('Enjoy!');
		const notes = await db.select().from(notifications).where(eq(notifications.userId, maker.id));
		expect(notes.map((n) => n.type)).toEqual(['order_fulfilled']);
		expect(notes[0]!.message).toContain('Grant link: https://hcb.hackclub.com/grants/abc');
		expect(notes[0]!.message).toContain('Note: Enjoy!');
	});
});

describe('fulfilledMessage', () => {
	const base = { itemName: 'Coffee Grant', quantity: 2, trackingNumber: '', fulfilmentNote: '' };

	it('writes the grant message with the link and note', () => {
		expect(
			fulfilledMessage(
				{ ...base, itemKind: 'grant', trackingNumber: 'https://hcb.test/g', fulfilmentNote: 'Hi' },
				'Mira'
			)
		).toBe(
			':hcb-icon: *Your Tailon order has been fulfilled!*\n' +
				'Heyaa Mira, your *2× Coffee Grant* has been sent. Just a reminder- only use it for its intended purpose.\n' +
				'Grant link: https://hcb.test/g\n' +
				'Note: Hi'
		);
	});

	it('writes the shipment message and leaves out blank lines', () => {
		expect(
			fulfilledMessage(
				{ ...base, itemKind: 'shipment', itemName: 'furtail', trackingNumber: 'EE1IN' },
				''
			)
		).toBe(
			':package: *Your Tailon order has been fulfilled!*\n' +
				'Hey there, your *2× furtail* is on its way!\n' +
				'Tracking id/link: EE1IN'
		);
	});
});

describe('cancelledMessage', () => {
	it('tells the maker an organizer cancelled it and the paws came back', () => {
		expect(cancelledMessage({ itemName: 'furtail', quantity: 2, totalPaws: 60 }, 'Mira')).toBe(
			':x: *Your Tailon order was cancelled*\n' +
				'Hey Mira, your *2× furtail* was cancelled by an organizer. 60 paws were refunded to your balance.'
		);
	});
});
