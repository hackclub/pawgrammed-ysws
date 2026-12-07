import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => ({ loggedIn: Boolean(locals.user) });
