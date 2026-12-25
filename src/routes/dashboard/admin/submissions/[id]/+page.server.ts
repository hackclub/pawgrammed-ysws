import { requireUser } from '#lib/server/auth.ts';
import { error, fail } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { db } from '#lib/server/db/index.ts';
import { projects, users } from '#lib/server/db/schema.ts';
import { ariConfig, fetchShipStatus } from '#lib/server/integrations/ari.ts';
import { applyHeldApproval, hasHeldApproval } from '#lib/server/services/ari.ts';
import { findUnifiedDuplicates, type DuplicateCheck } from '#lib/server/integrations/unified.ts';
import { toAdminMaker } from '#lib/server/services/admin-queries.ts';
import { getEventConfig } from '#lib/server/services/config.ts';
import { PAWS_PER_HOUR, projectPaws } from '#lib/server/services/paws.ts';
import {
	ProjectError,
	projectTimeline,
	reviewInput,
	reviewProject,
	sendToAri,
	setDuplicateJustification,
	setNameNote,
	toProjectView
} from '#lib/server/services/projects.ts';
import {
	currentShipFacts,
	previewPayload,
	submissionFor
} from '#lib/server/services/submissions.ts';
import { firstIssue, formToObject } from '#lib/server/validation.ts';
import type { Actions, PageServerLoad } from './$types';

/** A link the duplicate check can actually search for (it ignores bare hosts). */
const checkable = (url: string) => url.replace(/^[a-z]+:\/\//i, '').includes('/');

export const load: PageServerLoad = async ({ locals, params }) => {
	if (!locals.isAdmin) error(404, 'Not found');
	const [row] = await db
		.select({ project: projects, maker: users })
		.from(projects)
		.innerJoin(users, eq(users.id, projects.userId))
		.where(eq(projects.id, params.id));
	if (!row) error(404, 'Project not found');
	const { project, maker } = row;

	const ari = ariConfig();
	const [reviewer] = project.reviewerId
		? await db.select({ name: users.name }).from(users).where(eq(users.id, project.reviewerId))
		: [];
	const [ariStatus, held] = ari
		? await Promise.all([
				project.status === 'submitted' && project.ariShipId
					? fetchShipStatus(ari, project.id)
					: null,
				hasHeldApproval(project.id)
			])
		: [null, false];

	const hasLinks = checkable(project.repoUrl) || checkable(project.demoUrl);
	const [duplicates, payload, timeline, config, paws, submission] = await Promise.all([
		findUnifiedDuplicates({ codeUrl: project.repoUrl, playableUrl: project.demoUrl }).catch(
			(err): DuplicateCheck => {
				console.error('Duplicate check failed:', err);
				return { status: 'inconclusive', matches: [], exactOnly: false };
			}
		),
		previewPayload(project.id),
		projectTimeline(project.id, true),
		getEventConfig(),
		projectPaws(db, project.id),
		submissionFor(project.id, project.ship)
	]);

	// An update ship is reviewed on its new work only; earlier ships stay approved.
	const facts = currentShipFacts(project);
	const round = (n: number) => Math.round(n * 100) / 100;
	return {
		project: toProjectView(project, paws),
		update:
			project.ship > 1
				? {
						ship: project.ship,
						earlierHours: round(facts.earlierMinutes / 60),
						// Once approved, the time since is the next update's, not this one's.
						newHours: project.status === 'approved' ? null : round(facts.loggedSeconds / 3600),
						since: facts.windowStart?.toISOString() ?? null
					}
				: null,
		duplicateJustification: project.duplicateJustification,
		justification: project.reviewJustification,
		ari: {
			enabled: Boolean(ari),
			inQueue: project.status === 'submitted' && Boolean(project.ariShipId),
			phase: ariStatus?.phase ?? null,
			held
		},
		reviewerName: reviewer?.name ?? '',
		maker: {
			...toAdminMaker(maker),
			hackatimeHours: Math.round((maker.hackatimeSeconds / 3600) * 10) / 10
		},
		nameNote: maker.nameNote,
		isOwnProject: project.userId === requireUser(locals).id,
		duplicates: { ...duplicates, hasLinks },
		payload,
		timeline: timeline.map(({ event, actorName }) => ({
			id: event.id,
			type: event.type,
			message: event.message,
			internal: event.internal,
			data: event.data,
			actorName: actorName ?? '',
			createdAt: event.createdAt.toISOString()
		})),
		rates: {
			perHour: PAWS_PER_HOUR,
			multiplier: submission?.pawsMultiplier ?? config.multiplier,
			minutes: submission?.minutes,
			award: submission?.awardedPaws
		}
	};
};

export const actions: Actions = {
	sendToAri: async ({ locals, params }) => {
		if (!locals.isAdmin || !locals.user) error(404, 'Not found');
		const [row] = await db
			.select({ project: projects, maker: users })
			.from(projects)
			.innerJoin(users, eq(users.id, projects.userId))
			.where(eq(projects.id, params.id));
		if (!row) error(404, 'Project not found');
		if (row.project.status !== 'submitted' || row.project.ariShipId)
			return fail(409, { message: 'Only a shipped project that is not in Ari yet can be sent.' });
		const sent = await sendToAri(row.project, row.maker, 'draft', locals.user.id);
		return sent.ok ? { done: 'Sent to Ari.' } : fail(sent.status, { message: sent.message });
	},
	nameNote: async ({ request, locals, params }) => {
		if (!locals.isAdmin || !locals.user) error(404, 'Not found');
		const raw = (await request.formData()).get('nameNote');
		const note = typeof raw === 'string' ? raw : '';
		try {
			await setNameNote(params.id, locals.user.id, note);
			return { done: note.trim() ? 'Name note saved.' : 'Name note removed.' };
		} catch (err) {
			if (err instanceof ProjectError) return fail(err.status, { message: err.message });
			throw err;
		}
	},
	applyHeld: async ({ request, locals, params }) => {
		if (!locals.isAdmin || !locals.user) error(404, 'Not found');
		const raw = (await request.formData()).get('duplicateJustification');
		try {
			if (typeof raw === 'string') await setDuplicateJustification(params.id, locals.user.id, raw);
			await applyHeldApproval(locals.user.id, params.id);
			return { done: "Applied Ari's approval." };
		} catch (err) {
			if (err instanceof ProjectError) return fail(err.status, { message: err.message });
			throw err;
		}
	},
	review: async ({ request, locals, params }) => {
		if (!locals.isAdmin || !locals.user) error(404, 'Not found');
		const form = formToObject(await request.formData());
		if (form.approvedHours === '') delete form.approvedHours;
		const parsed = reviewInput.safeParse(form);
		if (!parsed.success) return fail(400, { message: firstIssue(parsed.error) });
		try {
			await reviewProject(locals.user, params.id, parsed.data);
			return { reviewed: parsed.data.decision };
		} catch (err) {
			if (err instanceof ProjectError) return fail(err.status, { message: err.message });
			throw err;
		}
	}
};
