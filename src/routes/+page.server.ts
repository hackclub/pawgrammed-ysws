import { DEFAULT_EVENT_CONFIG, getEventConfig } from '#lib/server/services/config.ts';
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

/** When the event runs, for the hero. The usual dates stand in if the database can't be asked. */
async function eventDates() {
	try {
		const { startDate, endDate } = await getEventConfig();
		return { startDate, endDate };
	} catch (err) {
		console.error('[landing] could not load the event dates', err);
		return { startDate: DEFAULT_EVENT_CONFIG.startDate, endDate: DEFAULT_EVENT_CONFIG.endDate };
	}
}

export const load: PageServerLoad = async ({ locals }) => {
	const [items, dates] = await Promise.all([rewards(), eventDates()]);
	return { loggedIn: Boolean(locals.user), rewards: items, dates };
};
