import { fail, redirect } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '#lib/server/db/index.ts';
import { users } from '#lib/server/db/schema.ts';
import { firstIssue, formToObject, text } from '#lib/server/validation.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = () => redirect(303, '/dashboard?settings=1');

const addressInput = z.object({
	name: text(80),
	line1: text(120),
	line2: text(120),
	city: text(80),
	state: text(80),
	postalCode: text(30),
	country: text(80)
});

export const actions: Actions = {
	address: async ({ request, locals }) => {
		if (!locals.user) return fail(401, { message: 'Log in again.' });
		const parsed = addressInput.safeParse(formToObject(await request.formData()));
		if (!parsed.success) return fail(400, { message: firstIssue(parsed.error) });
		const empty = Object.values(parsed.data).every((v) => !v);
		await db
			.update(users)
			.set({ address: empty ? null : parsed.data })
			.where(eq(users.id, locals.user.id));
		return { saved: true };
	}
};
