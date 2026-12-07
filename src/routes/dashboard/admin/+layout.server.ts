import { error } from '@sveltejs/kit';
import type { LayoutServerLoad } from './$types';

/** Hides every admin page from non-admins. Actions still check `locals.isAdmin` themselves. */
export const load: LayoutServerLoad = ({ locals }) => {
	if (!locals.isAdmin) error(404, 'Not found');
};
