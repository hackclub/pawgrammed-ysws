import { requireUser } from '#lib/server/auth.ts';
import { fail } from '@sveltejs/kit';
import { z } from 'zod';
import { cancelOwnOrder, listUserOrders, ShopError } from '#lib/server/services/shop.ts';
import { formToObject } from '#lib/server/validation.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => ({
	orders: await listUserOrders(requireUser(locals).id)
});

const idInput = z.object({ id: z.string().min(1).max(100) });

export const actions: Actions = {
	cancel: async ({ request, locals }) => {
		const parsed = idInput.safeParse(formToObject(await request.formData()));
		if (!parsed.success) return fail(400, { message: 'Pick an order to cancel.' });
		try {
			const order = await cancelOwnOrder(requireUser(locals), parsed.data.id);
			return { cancelled: true, refunded: order.totalPaws };
		} catch (err) {
			if (err instanceof ShopError) return fail(err.status, { message: err.message });
			throw err;
		}
	}
};
