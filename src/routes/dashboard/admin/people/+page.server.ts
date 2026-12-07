import { error } from '@sveltejs/kit';
import { listPeople } from '#lib/server/services/admin-queries.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.isAdmin) error(404, 'Not found');
	return { people: await listPeople() };
};
