import { requireUser } from '#lib/server/auth.ts';
import { listUserProjects } from '#lib/server/services/projects.ts';
import { listBulletin } from '#lib/server/services/bulletin.ts';
import type { PageServerLoad } from './$types';

/** Minimum tracked time on a project before the "Track time" step counts as done. */
const MIN_TRACKED_SECONDS = 5 * 60;

export const load: PageServerLoad = async ({ locals }) => {
	const [projects, bulletin] = await Promise.all([
		listUserProjects(requireUser(locals).id),
		listBulletin()
	]);
	return {
		bulletin,
		progress: {
			projectCount: projects.length,
			hasTrackedTime: projects.some(
				(p) => p.hackatimeProjects.length > 0 && p.secondsLogged >= MIN_TRACKED_SECONDS
			),
			shippedCount: projects.filter((p) => p.status === 'submitted' || p.status === 'approved')
				.length
		}
	};
};
