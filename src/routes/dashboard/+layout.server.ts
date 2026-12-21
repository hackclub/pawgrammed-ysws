import { redirect } from '@sveltejs/kit';
import { getEventConfig } from '#lib/server/services/config.ts';
import { listNotifications } from '#lib/server/services/notifications.ts';
import { refreshHackatimeIfStale } from '#lib/server/services/hackatime.ts';
import { toViewer } from '#lib/server/services/users.ts';
import type { EventConfigView } from '#lib/types.ts';
import { featureSet } from '#lib/features.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ locals, url, depends }) => {
	if (!locals.user)
		redirect(303, `/login?return_to=${encodeURIComponent(url.pathname + url.search)}`);
	// Lets an open projects page re-run just this load to pick up new Hackatime projects.
	depends('app:hackatime');
	const user = await refreshHackatimeIfStale(locals.user);
	const [viewer, config, notifications] = await Promise.all([
		toViewer(user),
		getEventConfig(),
		listNotifications(locals.user.id)
	]);
	viewer.isAdmin = locals.isAdmin;
	const event: EventConfigView = {
		readOnly: config.readOnly,
		features: featureSet(config.features),
		eventName: config.eventName,
		submissionsOpen: config.submissionsOpen,
		resubmissionsOpen: config.resubmissionsOpen,
		startDate: config.startDate,
		endDate: config.endDate,
		multiplier: config.multiplier,
		announcement: config.announcement
	};
	return { viewer, event, notifications };
};
