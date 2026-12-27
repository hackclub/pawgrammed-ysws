import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db';
import { orders, shopItems, users, type Order, type ShopItem, type User } from '../db/schema';
import { makeId } from '../crypto';
import { checkbox, text } from '../validation';
import type { OrderView, ShopItemView } from '#lib/types.ts';
import { addEntry, balanceOf, hoursForPaws, lockUser } from './paws';
import { eligibilityProblem } from './eligibility';
import { featureOn, getEventConfig } from './config';
import { notify } from './notifications';
import { formatAddress } from './users';
import { PUBLIC_URL } from '$app/env/private';
import { sendDm, slackEscape } from '../integrations/slack';

export class ShopError extends Error {
	constructor(
		message: string,
		readonly status = 400,
		readonly details: Record<string, unknown> = {}
	) {
		super(message);
	}
}

/** Paws for one variant of an item: its own price when it has one, else the item's. */
export function priceFor(
	item: Pick<ShopItem, 'price' | 'variants' | 'variantPrices'>,
	variant: string
) {
	const i = item.variants.indexOf(variant);
	const own = i >= 0 ? item.variantPrices[i] : undefined;
	return own && own > 0 ? own : item.price;
}

/** The picture for one variant of an item: its own when it has one, else the item's. */
export function imageFor(
	item: Pick<ShopItem, 'image' | 'variants' | 'variantImages'>,
	variant: string
) {
	const i = item.variants.indexOf(variant);
	return (i >= 0 ? item.variantImages[i] : undefined) || item.image;
}

/**
 * Admin form text for variants: "Pi 500, Pi 500+ = 200". A variant without "= paws"
 * costs the item's price.
 */
export function variantsToText(item: Pick<ShopItem, 'price' | 'variants' | 'variantPrices'>) {
	return item.variants.map((v) => {
		const own = priceFor(item, v);
		return own === item.price ? v : `${v} = ${own}`;
	});
}

function splitVariants(raw: string[]) {
	const variants: string[] = [];
	const variantPrices: number[] = [];
	for (const entry of raw) {
		const m = /^(.*?)\s*=\s*(\d{1,7})\s*$/.exec(entry);
		const name = (m ? m[1]! : entry).trim().slice(0, 60);
		if (!name || variants.includes(name)) continue;
		variants.push(name);
		variantPrices.push(m ? Number(m[2]) : 0);
	}
	return { variants, variantPrices: variantPrices.some((p) => p > 0) ? variantPrices : [] };
}

export function toItemView(item: ShopItem, index: number, multiplier = 1): ShopItemView {
	const variants = item.variants.length ? item.variants : ['Default'];
	const variantPrices = variants.map((v) => priceFor(item, v));
	return {
		id: item.id,
		number: String(index + 1).padStart(2, '0'),
		name: item.name,
		description: item.description,
		image: item.image,
		price: item.price,
		kind: item.kind,
		// Worked out from the price, so it always matches the paws rate.
		hours: hoursForPaws(item.price, multiplier),
		variants,
		variantPrices,
		variantHours: variantPrices.map((p) => hoursForPaws(p, multiplier)),
		variantImages: variants.map((v) => imageFor(item, v)),
		inStock: item.inStock && (item.stock === null || item.stock > 0),
		stock: item.stock
	};
}

export function toOrderView(o: Order): OrderView {
	return {
		id: o.id,
		itemId: o.itemId,
		itemName: o.itemName,
		itemImage: o.itemImage,
		itemKind: o.itemKind,
		variant: o.variant,
		quantity: o.quantity,
		unitPrice: o.unitPrice,
		totalPaws: o.totalPaws,
		address: o.address,
		notes: o.notes,
		status: o.status,
		trackingNumber: o.trackingNumber,
		fulfilmentNote: o.fulfilmentNote,
		createdAt: o.createdAt.toISOString(),
		cancelledBy: o.cancelledBy
	};
}

export async function listItems() {
	const [rows, { multiplier }] = await Promise.all([
		db
			.select()
			.from(shopItems)
			.where(isNull(shopItems.archivedAt))
			.orderBy(asc(shopItems.position), asc(shopItems.createdAt)),
		getEventConfig()
	]);
	return rows.map((item, i) => toItemView(item, i, multiplier));
}

export const orderInput = z.object({
	itemId: z.string().min(1).max(100),
	variant: text(60),
	quantity: z.coerce.number().int().min(1).max(10).default(1),
	notes: text(500)
});

/**
 * Places an order. The buyer's row and the item's row are locked for the whole
 * transaction, so the balance check and the spend can't be split by a parallel request.
 */
export async function placeOrder(user: User, input: z.infer<typeof orderInput>) {
	if (!(await featureOn('shop'))) throw new ShopError('The shop is closed for orders right now.');
	const problem = eligibilityProblem(user);
	if (problem) throw new ShopError(problem, 403);

	const order = await db.transaction(async (tx) => {
		await lockUser(tx, user.id);
		const [item] = await tx
			.select()
			.from(shopItems)
			.where(and(eq(shopItems.id, input.itemId), isNull(shopItems.archivedAt)))
			.for('update');
		if (!item) throw new ShopError('That prize no longer exists.', 404);
		if (!item.inStock || (item.stock !== null && item.stock < input.quantity)) {
			throw new ShopError('This prize is out of stock.');
		}
		const variants = item.variants.length ? item.variants : ['Default'];
		const variant = input.variant || variants[0]!;
		if (!variants.includes(variant)) throw new ShopError('Pick one of the listed variants.');

		const [buyer] = await tx.select().from(users).where(eq(users.id, user.id));
		// Always the address from Hack Club Auth; makers change it there, not here.
		const address = formatAddress(buyer?.address);
		if (!address)
			throw new ShopError(
				'Add a shipping address to your Hack Club account (auth.hackclub.com), then log in again.'
			);

		const unitPrice = priceFor(item, variant);
		const total = unitPrice * input.quantity;
		const balance = await balanceOf(tx, user.id);
		if (balance < total) {
			throw new ShopError(`You need ${total - balance} more paws for this.`, 400, {
				required: total,
				current: balance
			});
		}

		const [created] = await tx
			.insert(orders)
			.values({
				id: makeId('ord'),
				userId: user.id,
				itemId: item.id,
				itemName: item.name,
				itemImage: imageFor(item, variant),
				itemKind: item.kind,
				variant,
				quantity: input.quantity,
				unitPrice,
				totalPaws: total,
				address,
				notes: input.notes
			})
			.returning();
		if (item.stock !== null) {
			await tx
				.update(shopItems)
				.set({ stock: sql`${shopItems.stock} - ${input.quantity}` })
				.where(eq(shopItems.id, item.id));
		}
		await addEntry(tx, {
			userId: user.id,
			delta: -total,
			reason: 'shop_order',
			note: `Ordered ${input.quantity}× ${item.name} (${variant})`,
			orderId: created!.id,
			actorId: user.id
		});
		return created!;
	});
	return { order: toOrderView(order), balance: await balanceOf(db, user.id) };
}

export async function listUserOrders(userId: string) {
	const rows = await db
		.select()
		.from(orders)
		.where(eq(orders.userId, userId))
		.orderBy(desc(orders.createdAt));
	return rows.map(toOrderView);
}

/** Cancels a pending order and refunds it, in one transaction. */
async function cancel(orderId: string, by: 'maker' | 'admin', actor: User, ownerId?: string) {
	const updated = await db.transaction(async (tx) => {
		const [order] = await tx
			.select()
			.from(orders)
			.where(
				ownerId ? and(eq(orders.id, orderId), eq(orders.userId, ownerId)) : eq(orders.id, orderId)
			)
			.for('update');
		if (!order) throw new ShopError('Order not found.', 404);
		if (order.status !== 'pending') throw new ShopError('Only pending orders can be cancelled.');
		await lockUser(tx, order.userId);
		const [updated] = await tx
			.update(orders)
			.set({ status: 'cancelled', cancelledAt: new Date(), cancelledBy: by })
			.where(eq(orders.id, order.id))
			.returning();
		const [item] = await tx
			.select()
			.from(shopItems)
			.where(eq(shopItems.id, order.itemId))
			.for('update');
		if (item && item.stock !== null) {
			await tx
				.update(shopItems)
				.set({ stock: sql`${shopItems.stock} + ${order.quantity}` })
				.where(eq(shopItems.id, item.id));
		}
		await addEntry(tx, {
			userId: order.userId,
			delta: order.totalPaws,
			reason: 'order_refund',
			note: `${by === 'admin' ? 'Admin cancelled' : 'Cancelled'} order #${order.id.slice(-8)} for ${order.quantity}× ${order.itemName} (refunded)`,
			orderId: order.id,
			actorId: actor.id
		});
		if (by === 'admin') {
			await notify(tx, order.userId, {
				type: 'order_cancelled',
				title: 'Order cancelled',
				message: `Your order for ${order.quantity}× ${order.itemName} was cancelled by an organizer. ${order.totalPaws} paws were refunded.`
			});
		}
		return updated!;
	});
	if (by === 'admin') {
		const [maker] = await db.select().from(users).where(eq(users.id, updated.userId));
		void sendDm(maker?.slackId, cancelledMessage(updated, maker?.firstName ?? ''), ordersButton());
	}
	return updated;
}

/** The button under order DMs, to the maker's Orders page. */
const ordersButton = () => ({ label: 'Your Orders', url: `${PUBLIC_URL}/dashboard/orders` });

/** The Slack DM a maker gets when an organizer cancels their order. */
export function cancelledMessage(
	order: Pick<Order, 'itemName' | 'quantity' | 'totalPaws'>,
	firstName: string
) {
	return [
		':x: *Your Tailon order was cancelled*',
		`Hey ${slackEscape(firstName || 'there')}, your *${order.quantity}× ${slackEscape(order.itemName)}* was cancelled by an organizer. ${order.totalPaws} paws were refunded to your balance.`
	].join('\n');
}

export const cancelOwnOrder = (user: User, orderId: string) =>
	cancel(orderId, 'maker', user, user.id);

export const adminOrderInput = z.object({
	status: z.enum(['pending', 'shipped', 'cancelled']).optional(),
	trackingNumber: text(500),
	fulfilmentNote: text(1000)
});

/** The Slack DM a maker gets when their order is fulfilled. Blank fields are left out. */
export function fulfilledMessage(
	order: Pick<Order, 'itemKind' | 'itemName' | 'quantity' | 'trackingNumber' | 'fulfilmentNote'>,
	firstName: string
) {
	const name = slackEscape(firstName || 'there');
	const item = `*${order.quantity}× ${slackEscape(order.itemName)}*`;
	const lines =
		order.itemKind === 'grant'
			? [
					':hcb-icon: *Your Tailon order has been fulfilled!*',
					`Heyaa ${name}, your ${item} has been sent. Just a reminder- only use it for its intended purpose.`,
					order.trackingNumber && `Grant link: ${slackEscape(order.trackingNumber)}`
				]
			: [
					':package: *Your Tailon order has been fulfilled!*',
					`Hey ${name}, your ${item} is on its way!`,
					order.trackingNumber && `Tracking id/link: ${slackEscape(order.trackingNumber)}`
				];
	if (order.fulfilmentNote) lines.push(`Note: ${slackEscape(order.fulfilmentNote)}`);
	return lines.filter(Boolean).join('\n');
}

export async function updateOrderAsAdmin(
	admin: User,
	orderId: string,
	input: z.infer<typeof adminOrderInput>
) {
	if (input.status === 'cancelled') return cancel(orderId, 'admin', admin);
	const { order, updated, becameShipped } = await db.transaction(async (tx) => {
		// Locked, so a maker's cancel (and refund) can't land between this check and the update.
		const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
		if (!order) throw new ShopError('Order not found.', 404);
		if (order.status === 'cancelled')
			throw new ShopError('Cancelled orders were already refunded and can not be reopened.');
		// Reopening a shipped order would let the maker cancel it and get a refund for it.
		if (order.status === 'shipped' && input.status === 'pending')
			throw new ShopError('Shipped orders can not be moved back to pending.');
		const becameShipped = input.status === 'shipped' && order.status !== 'shipped';
		const fulfilling = input.status === 'shipped' || order.status === 'shipped';
		if (fulfilling && order.itemKind === 'grant' && !/^https?:\/\/\S+$/.test(input.trackingNumber))
			throw new ShopError(
				'Paste the grant link (starting with https://) before marking it fulfilled.'
			);
		const [row] = await tx
			.update(orders)
			.set({
				...(input.status ? { status: input.status } : {}),
				trackingNumber: input.trackingNumber,
				fulfilmentNote: input.fulfilmentNote,
				...(becameShipped ? { shippedAt: new Date() } : {})
			})
			.where(eq(orders.id, orderId))
			.returning();
		const updated = row!;
		if (becameShipped) {
			const link = updated.trackingNumber
				? ` ${updated.itemKind === 'grant' ? 'Grant link' : 'Tracking'}: ${updated.trackingNumber}.`
				: '';
			const note = updated.fulfilmentNote ? ` Note: ${updated.fulfilmentNote}` : '';
			await notify(tx, order.userId, {
				type: 'order_fulfilled',
				title: 'Order fulfilled',
				message:
					(updated.itemKind === 'grant'
						? `Your ${order.quantity}× ${order.itemName} has been sent. Only use it for its intended purpose.`
						: `Your ${order.quantity}× ${order.itemName} is on its way!`) +
					link +
					note
			});
		}
		return { order, updated, becameShipped };
	});
	if (becameShipped) {
		const [maker] = await db.select().from(users).where(eq(users.id, order.userId));
		void sendDm(maker?.slackId, fulfilledMessage(updated, maker?.firstName ?? ''), ordersButton());
	}
	return updated;
}

export async function listAllOrders() {
	return db
		.select({
			order: orders,
			makerName: users.name,
			makerEmail: users.email,
			makerAvatar: users.avatarUrl
		})
		.from(orders)
		.innerJoin(users, eq(users.id, orders.userId))
		.orderBy(desc(orders.createdAt));
}

/** CSV cell that spreadsheet apps won't run as a formula. */
export function csvCell(value: string | number | null | undefined) {
	let s = value === null || value === undefined ? '' : String(value);
	if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
	return `"${s.replace(/"/g, '""')}"`;
}

export async function ordersCsv() {
	const rows = await listAllOrders();
	const header = [
		'Order ID',
		'Date',
		'Maker',
		'Email',
		'Item',
		'Type',
		'Variant',
		'Qty',
		'Paws',
		'Status',
		'Tracking / grant link',
		'Address',
		'Notes',
		'Fulfilment note'
	];
	const lines = rows.map(({ order: o, makerName, makerEmail }) =>
		[
			o.id,
			o.createdAt.toISOString(),
			makerName,
			makerEmail,
			o.itemName,
			o.itemKind,
			o.variant,
			o.quantity,
			o.totalPaws,
			o.status,
			o.trackingNumber,
			o.address,
			o.notes,
			o.fulfilmentNote
		]
			.map(csvCell)
			.join(',')
	);
	return [header.map(csvCell).join(','), ...lines].join('\n');
}

export const itemInput = z.object({
	name: text(100).refine((v) => v.length > 0, 'Give the prize a name.'),
	description: text(1000),
	image: text(2000),
	price: z.coerce.number().int().min(1).max(1_000_000),
	kind: z.enum(['shipment', 'grant'], {
		message: 'Pick whether this prize is shipped or a grant.'
	}),
	variants: z
		.union([z.string(), z.array(z.string())])
		.optional()
		.transform((v) =>
			(Array.isArray(v) ? v : (v ?? '').split(','))
				.map((x) => x.trim().slice(0, 80))
				.filter(Boolean)
				.slice(0, 20)
		),
	inStock: checkbox,
	stock: z
		.union([z.literal(''), z.coerce.number().int().min(0).max(1_000_000)])
		.optional()
		.transform((v) => (v === '' || v === undefined ? null : v))
});

export async function createItem(input: z.infer<typeof itemInput>) {
	const [{ max }] = (await db
		.select({ max: sql<number>`coalesce(max(${shopItems.position}), 0)::int` })
		.from(shopItems)) as [{ max: number }];
	const [item] = await db
		.insert(shopItems)
		.values({ id: makeId('item'), position: max + 1, ...input, ...splitVariants(input.variants) })
		.returning();
	return item!;
}

export async function updateItem(id: string, input: z.infer<typeof itemInput>) {
	return db.transaction(async (tx) => {
		const [current] = await tx.select().from(shopItems).where(eq(shopItems.id, id)).for('update');
		if (!current) throw new ShopError('Prize not found.', 404);
		const split = splitVariants(input.variants);
		// The form doesn't edit variant pictures, so each variant keeps its own by name.
		const kept = split.variants.map(
			(v) => current.variantImages[current.variants.indexOf(v)] ?? ''
		);
		const variantImages = kept.some(Boolean) ? kept : [];
		const [item] = await tx
			.update(shopItems)
			.set({ ...input, ...split, variantImages })
			.where(eq(shopItems.id, id))
			.returning();
		return item!;
	});
}

/** Items with orders are archived, not deleted, so order history keeps working. */
export async function removeItem(id: string) {
	const [item] = await db
		.update(shopItems)
		.set({ archivedAt: new Date() })
		.where(eq(shopItems.id, id))
		.returning();
	if (!item) throw new ShopError('Prize not found.', 404);
}
