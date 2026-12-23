import { error } from '@sveltejs/kit';
import { eventInfo } from '#lib/server/services/event-info.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.isAdmin) error(404, 'Not found');
	return { info: await eventInfo() };
};
