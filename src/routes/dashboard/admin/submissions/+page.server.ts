import { error } from '@sveltejs/kit';
import { listForReview, toProjectView } from '#lib/server/services/projects.ts';
import { toAdminMaker } from '#lib/server/services/admin-queries.ts';
import type { PageServerLoad } from './$types';

const STATUSES = [
	'all',
	'submitted',
	'approved',
	'changes_requested',
	'rejected',
	'draft'
] as const;
type StatusFilter = (typeof STATUSES)[number];

export const load: PageServerLoad = async ({ locals, url }) => {
	if (!locals.isAdmin) error(404, 'Not found');
	// Only the starting status comes from the URL; the page filters the full list itself.
	const raw = url.searchParams.get('status') ?? 'submitted';
	const status: StatusFilter = (STATUSES as readonly string[]).includes(raw)
		? (raw as StatusFilter)
		: 'submitted';
	const rows = await listForReview();
	return {
		status,
		submissions: rows.map(({ project, maker }) => ({
			project: toProjectView(project),
			maker: toAdminMaker(maker)
		}))
	};
};
