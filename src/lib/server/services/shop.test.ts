import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '../db';
import { orders, shopItems } from '../db/schema';
import { makeUser, resetDatabase } from '../testing/db';
import { adjustPaws, balanceOf } from './paws';
import { cancelOwnOrder, createItem, placeOrder, ShopError, updateOrderAsAdmin } from './shop';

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

	async function setup(balance: number, stock: number | null = null) {
		const admin = await makeUser({ email: 'admin@example.test', role: 'admin' });
		const maker = await makeUser({ address });
		if (balance)
			await adjustPaws({ userId: maker.id, delta: balance, note: 'seed', actorId: admin.id });
		const item = await createItem({
			name: 'Cat ears',
			description: '',
			image: '',
			price: 5,
			hours: 5,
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
			address: '',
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
				placeOrder(maker, { itemId: item.id, variant: 'Pink', quantity: 1, address: '', notes: '' })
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
			buyers.map((b) =>
				placeOrder(b, { itemId: item.id, variant: 'Pink', quantity: 1, address: '', notes: '' })
			)
		);
		expect(attempts.filter((a) => a.status === 'fulfilled')).toHaveLength(2);
		const [after] = await db.select().from(shopItems).where(eq(shopItems.id, item.id));
		expect(after!.stock).toBe(0);
	});

	it('refuses orders it can not afford, with the shortfall', async () => {
		const { maker, item } = await setup(3);
		await expect(
			placeOrder(maker, { itemId: item.id, variant: 'Pink', quantity: 1, address: '', notes: '' })
		).rejects.toThrow(/2 more paws/);
	});

	it('refuses unlisted variants and ineligible makers', async () => {
		const { maker, item } = await setup(20);
		await expect(
			placeOrder(maker, { itemId: item.id, variant: 'Gold', quantity: 1, address: '', notes: '' })
		).rejects.toBeInstanceOf(ShopError);
		const adult = await makeUser({
			address,
			yswsEligible: false,
			verificationStatus: 'verified_but_over_18'
		});
		await expect(
			placeOrder(adult, { itemId: item.id, variant: 'Pink', quantity: 1, address: '', notes: '' })
		).rejects.toThrow(/18 or under/);
	});

	it('refunds exactly once when an order is cancelled', async () => {
		const { admin, maker, item } = await setup(10);
		const { order } = await placeOrder(maker, {
			itemId: item.id,
			variant: 'Pink',
			quantity: 1,
			address: '',
			notes: ''
		});
		const results = await Promise.allSettled([
			cancelOwnOrder(maker, order.id),
			updateOrderAsAdmin(admin, order.id, { status: 'cancelled', trackingNumber: '' })
		]);
		expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
		expect(await balanceOf(db, maker.id)).toBe(10);
		await expect(
			updateOrderAsAdmin(admin, order.id, { status: 'pending', trackingNumber: '' })
		).rejects.toThrow(/already refunded/);
	});

	it("won't let one maker cancel another's order", async () => {
		const { maker, item } = await setup(10);
		const other = await makeUser();
		const { order } = await placeOrder(maker, {
			itemId: item.id,
			variant: 'Pink',
			quantity: 1,
			address: '',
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
			address: '',
			notes: ''
		});
		await Promise.allSettled([
			cancelOwnOrder(maker, order.id),
			updateOrderAsAdmin(admin, order.id, { status: 'shipped', trackingNumber: 'T1' })
		]);
		const [after] = await db.select().from(orders).where(eq(orders.id, order.id));
		const refunded = (await balanceOf(db, maker.id)) === 10;
		expect(after!.status === 'cancelled').toBe(refunded);
		if (after!.status === 'shipped') {
			await expect(
				updateOrderAsAdmin(admin, order.id, { status: 'pending', trackingNumber: '' })
			).rejects.toThrow(/can not be moved back/);
		}
	});
});
