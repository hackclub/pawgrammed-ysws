import { fail, redirect } from '@sveltejs/kit';
import { disconnectHackatime, syncHackatime } from '#lib/server/services/hackatime.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = () => redirect(303, '/dashboard');

const SYNC_ERRORS = {
	not_connected: 'Connect Hackatime first.',
	banned: 'Hackatime has flagged your account.',
	unavailable: 'Hackatime could not be reached. Try again in a minute.'
} as const;

export const actions: Actions = {
	sync: async ({ locals }) => {
		if (!locals.user) return fail(401, { message: 'Log in again.' });
		const result = await syncHackatime(locals.user);
		if (!result.ok) return fail(400, { message: SYNC_ERRORS[result.error] });
		return { synced: true };
	},
	disconnect: async ({ locals }) => {
		if (!locals.user) return fail(401, { message: 'Log in again.' });
		await disconnectHackatime(locals.user.id);
		return { disconnected: true };
	}
};
