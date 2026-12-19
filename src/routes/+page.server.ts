import { listItems } from '#lib/server/services/shop.ts';
import type { PageServerLoad } from './$types';

/** The landing page's rewards rows. A database hiccup hides the rows rather than the page. */
async function rewards() {
	try {
		return (await listItems()).map((it) => ({
			id: it.id,
			name: it.name,
			image: it.image,
			hours: it.hours,
			price: it.price
		}));
	} catch (err) {
		console.error('[landing] could not load rewards', err);
		return [];
	}
}

export const load: PageServerLoad = async ({ locals }) => ({
	loggedIn: Boolean(locals.user),
	rewards: await rewards()
});
