import { error, fail } from '@sveltejs/kit';
import { z } from 'zod';
import { listPeople } from '#lib/server/services/admin-queries.ts';
import { resetHackatimeLink } from '#lib/server/services/hackatime.ts';
import { formToObject } from '#lib/server/validation.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.isAdmin) error(404, 'Not found');
	return { people: await listPeople() };
};

export const actions: Actions = {
	// Lets a maker who has shipped connect a different Hackatime account (normally refused).
	resetHackatime: async ({ request, locals }) => {
		if (!locals.isAdmin || !locals.user) error(404, 'Not found');
		const parsed = z.object({ userId: z.uuid() }).safeParse(formToObject(await request.formData()));
		if (!parsed.success) return fail(400, { message: 'Pick a maker.' });
		const result = await resetHackatimeLink(parsed.data.userId, locals.user.id);
		if (!result.ok) return fail(400, { message: result.message });
		return {
			message: `${result.name} can now connect a different Hackatime account. Their hours show again once they do.`
		};
	}
};
