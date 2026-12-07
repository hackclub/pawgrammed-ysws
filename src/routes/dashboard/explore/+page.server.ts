import { db } from '#lib/server/db/index.ts';
import { listApprovedForExplore, pawsByProject } from '#lib/server/services/projects.ts';
import { httpUrlOr } from '#lib/server/validation.ts';
import { isAllowedScreenshotUrl } from '#lib/server/services/uploads.ts';
import { avatarOrNull, publicName } from '#lib/server/services/users.ts';
import type { PageServerLoad } from './$types';

export type ExploreProject = {
	id: string;
	title: string;
	description: string;
	repoUrl: string;
	demoUrl: string;
	screenshotUrl: string;
	makerName: string;
	makerAvatar: string;
	hoursApproved: number;
	paws: number;
	hackatimeProjects: string[];
};

export const load: PageServerLoad = async () => {
	const rows = await listApprovedForExplore();
	const paws = await pawsByProject(
		db,
		rows.map((r) => r.project.id)
	);
	// Only public fields: never pass the joined user row (emails, tokens) to the page.
	const projects: ExploreProject[] = rows.map(({ project: p, makerAvatar, ...maker }) => ({
		id: p.id,
		title: p.title,
		description: p.description,
		repoUrl: httpUrlOr(p.repoUrl),
		demoUrl: httpUrlOr(p.demoUrl),
		screenshotUrl: isAllowedScreenshotUrl(p.screenshotUrl) ? p.screenshotUrl : '',
		makerName: publicName(maker),
		makerAvatar: avatarOrNull(makerAvatar) ?? '/images/rex_main_front.png',
		hoursApproved: Math.round((p.approvedMinutes / 60) * 10) / 10,
		paws: paws.get(p.id) ?? 0,
		hackatimeProjects: p.hackatimeProjects
	}));
	return { projects };
};
