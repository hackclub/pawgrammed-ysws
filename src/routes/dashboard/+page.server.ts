import { requireUser } from '#lib/server/auth.ts';
import { listUserProjects, MIN_SHIP_SECONDS } from '#lib/server/services/projects.ts';
import { listBulletin } from '#lib/server/services/bulletin.ts';
import type { PageServerLoad } from './$types';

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
				// The "Code" step is done once a project has enough time to be shipped.
				(p) => p.hackatimeProjects.length > 0 && p.secondsLogged >= MIN_SHIP_SECONDS
			),
			shippedCount: projects.filter((p) => p.status === 'submitted' || p.status === 'approved')
				.length
		}
	};
};
