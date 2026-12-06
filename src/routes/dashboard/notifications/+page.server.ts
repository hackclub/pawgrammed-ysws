import { fail, redirect } from '@sveltejs/kit';
import { markAllRead } from '#lib/server/services/notifications.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = () => redirect(303, '/dashboard');

export const actions: Actions = {
	read: async ({ locals }) => {
		if (!locals.user) return fail(401, { message: 'Log in again.' });
		await markAllRead(locals.user.id);
		return { read: true };
	}
};
