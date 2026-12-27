import { error, fail } from '@sveltejs/kit';
import { asc, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '#lib/server/db/index.ts';
import { shopItems } from '#lib/server/db/schema.ts';
import { getEventConfig } from '#lib/server/services/config.ts';
import { hoursForPaws } from '#lib/server/services/paws.ts';
import {
	createItem,
	itemInput,
	removeItem,
	ShopError,
	updateItem,
	variantsToText
} from '#lib/server/services/shop.ts';
import { firstIssue, formToObject } from '#lib/server/validation.ts';
import type { Actions, PageServerLoad } from './$types';

/** What the admin catalog table and edit popup need (raw stock flags, not the shop's merged view). */
type AdminItemView = {
	id: string;
	number: string;
	name: string;
	description: string;
	image: string;
	price: number;
	kind: 'shipment' | 'grant';
	hours: number;
	variants: string[];
	inStock: boolean;
	stock: number | null;
};

export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.isAdmin) error(404, 'Not found');
	const [rows, { multiplier }] = await Promise.all([
		db
			.select()
			.from(shopItems)
			.where(isNull(shopItems.archivedAt))
			.orderBy(asc(shopItems.position), asc(shopItems.createdAt)),
		getEventConfig()
	]);
	const items: AdminItemView[] = rows.map((r, i) => ({
		id: r.id,
		number: String(i + 1).padStart(2, '0'),
		name: r.name,
		description: r.description,
		image: r.image,
		price: r.price,
		kind: r.kind,
		hours: hoursForPaws(r.price, multiplier),
		// "Pi 500+ = 200" for a variant with its own price, as the edit form takes it.
		variants: variantsToText(r),
		inStock: r.inStock,
		stock: r.stock
	}));
	return { items };
};

const idInput = z.object({ id: z.string().min(1).max(100) });

async function attempt<T>(fn: () => Promise<T>) {
	try {
		return await fn();
	} catch (err) {
		if (err instanceof ShopError) return fail(err.status, { message: err.message });
		throw err;
	}
}

export const actions: Actions = {
	create: async ({ request, locals }) => {
		if (!locals.isAdmin) error(404, 'Not found');
		const parsed = itemInput.safeParse(formToObject(await request.formData()));
		if (!parsed.success) return fail(400, { message: firstIssue(parsed.error) });
		return attempt(async () => {
			const item = await createItem(parsed.data);
			return { saved: true, id: item.id };
		});
	},

	update: async ({ request, locals }) => {
		if (!locals.isAdmin) error(404, 'Not found');
		const form = formToObject(await request.formData());
		const id = idInput.safeParse(form);
		if (!id.success) return fail(400, { message: 'Pick an item to edit.' });
		const parsed = itemInput.safeParse(form);
		if (!parsed.success) return fail(400, { message: firstIssue(parsed.error) });
		return attempt(async () => {
			await updateItem(id.data.id, parsed.data);
			return { saved: true, id: id.data.id };
		});
	},

	remove: async ({ request, locals }) => {
		if (!locals.isAdmin) error(404, 'Not found');
		const parsed = idInput.safeParse(formToObject(await request.formData()));
		if (!parsed.success) return fail(400, { message: 'Pick an item to remove.' });
		return attempt(async () => {
			await removeItem(parsed.data.id);
			return { removed: true };
		});
	}
};
