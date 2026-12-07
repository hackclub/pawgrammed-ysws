import { error, fail } from '@sveltejs/kit';
import { z } from 'zod';
import {
	adminOrderInput,
	listAllOrders,
	ShopError,
	toOrderView,
	updateOrderAsAdmin
} from '#lib/server/services/shop.ts';
import { firstIssue, formToObject } from '#lib/server/validation.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.isAdmin) error(404, 'Not found');
	const rows = await listAllOrders();
	return {
		orders: rows.map(({ order, makerName, makerEmail, makerAvatar }) => ({
			...toOrderView(order),
			makerName,
			makerEmail,
			makerAvatar
		}))
	};
};

const idInput = z.object({ id: z.string().min(1).max(100) });

export const actions: Actions = {
	update: async ({ request, locals }) => {
		if (!locals.isAdmin || !locals.user) error(404, 'Not found');
		const form = formToObject(await request.formData());
		const id = idInput.safeParse(form);
		if (!id.success) return fail(400, { message: 'Pick an order to update.' });
		const parsed = adminOrderInput.safeParse(form);
		if (!parsed.success) return fail(400, { message: firstIssue(parsed.error) });
		try {
			const order = await updateOrderAsAdmin(locals.user, id.data.id, parsed.data);
			return { updated: true, status: order.status };
		} catch (err) {
			if (err instanceof ShopError) return fail(err.status, { message: err.message });
			throw err;
		}
	}
};
