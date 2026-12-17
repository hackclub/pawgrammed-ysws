import { error, redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

/** /dashboard/admin has no page of its own: send admins to the review queue. */
export const load: PageServerLoad = ({ locals }) => {
	if (!locals.isAdmin) error(404, 'Not found');
	redirect(307, '/dashboard/admin/submissions');
};
