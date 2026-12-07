import { requireUser } from '#lib/server/auth.ts';
import { fail } from '@sveltejs/kit';
import { listItems, orderInput, placeOrder, ShopError } from '#lib/server/services/shop.ts';
import { firstIssue, formToObject } from '#lib/server/validation.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async () => ({ items: await listItems() });

export const actions: Actions = {
	order: async ({ request, locals }) => {
		const parsed = orderInput.safeParse(formToObject(await request.formData()));
		if (!parsed.success) return fail(400, { message: firstIssue(parsed.error) });
		try {
			const { order, balance } = await placeOrder(requireUser(locals), parsed.data);
			return { ordered: true, itemName: order.itemName, balance };
		} catch (err) {
			if (err instanceof ShopError)
				return fail(err.status, { message: err.message, details: err.details });
			throw err;
		}
	}
};
