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
type Filter = (typeof STATUSES)[number];

export const load: PageServerLoad = async ({ locals, url }) => {
	if (!locals.isAdmin) error(404, 'Not found');
	const raw = url.searchParams.get('status') ?? 'submitted';
	const status: Filter = (STATUSES as readonly string[]).includes(raw)
		? (raw as Filter)
		: 'submitted';
	const rows = await listForReview(status);
	return {
		status,
		submissions: rows.map(({ project, maker }) => ({
			project: toProjectView(project),
			maker: toAdminMaker(maker)
		}))
	};
};
