import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

// Settings live in a popup on the dashboard. The shipping address comes from Hack Club Auth
// (refreshed at each login), so there is nothing to save here any more.
export const load: PageServerLoad = () => redirect(303, '/dashboard?settings=1');
