import { and, asc, count, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, type Executor } from '../db';
import {
	pawsLedger,
	projectEvents,
	projects,
	users,
	yswsSubmissions,
	type Project,
	type User
} from '../db/schema';
import { makeId } from '../crypto';
import { checkbox, httpUrlOr, optionalHttpUrl, text, uniqueList } from '../validation';
import type { ProjectView } from '#lib/types.ts';
import { getEventConfig } from './config';
import { eligibilityProblem, refreshEligibility } from './eligibility';
import { secondsForTags, syncHackatime } from './hackatime';
import { notify } from './notifications';
import { lockUser, pawsForMinutes, reconcileProjectPaws } from './paws';
import { isAllowedScreenshotUrl } from './uploads';
import { pushSubmission, queueSubmission, revokeSubmission } from './submissions';
import { sendDm } from '../integrations/slack';

export const MAX_PROJECTS_PER_USER = 50;
export const MIN_SHIP_SECONDS = 30 * 60;

export class ProjectError extends Error {
	constructor(
		message: string,
		readonly status = 400
	) {
		super(message);
	}
}

export const projectInput = z.object({
	title: text(200).refine((v) => v.length > 0, 'Give your project a title.'),
	description: text(5000),
	repoUrl: optionalHttpUrl,
	demoUrl: optionalHttpUrl,
	screenshotUrl: text(2000).refine(
		isAllowedScreenshotUrl,
		'Upload the screenshot here instead of linking it.'
	),
	aiDeclaration: text(5000),
	isPriorProject: checkbox,
	updateDescription: text(5000),
	hackatimeProjects: z
		.union([z.string(), z.array(z.string())])
		.optional()
		.transform((v) => uniqueList(Array.isArray(v) ? v : v ? [v] : [], 20, 100))
});
export type ProjectInput = z.infer<typeof projectInput>;

export function toProjectView(p: Project, paws = 0): ProjectView {
	return {
		id: p.id,
		title: p.title,
		description: p.description,
		// Links are rendered as hrefs, so anything that isn't http(s) never reaches a page.
		repoUrl: httpUrlOr(p.repoUrl),
		demoUrl: httpUrlOr(p.demoUrl),
		screenshotUrl: isAllowedScreenshotUrl(p.screenshotUrl) ? p.screenshotUrl : '',
		aiDeclaration: p.aiDeclaration,
		isPriorProject: p.isPriorProject,
		updateDescription: p.updateDescription,
		hackatimeProjects: p.hackatimeProjects,
		secondsLogged: p.secondsLogged,
		hoursLogged: Math.round((p.secondsLogged / 3600) * 10) / 10,
		status: p.status,
		hoursApproved: Math.round((p.approvedMinutes / 60) * 100) / 100,
		paws,
		noteToMaker: p.noteToMaker,
		createdAt: p.createdAt.toISOString(),
		submittedAt: p.submittedAt?.toISOString() ?? null,
		decidedAt: p.decidedAt?.toISOString() ?? null
	};
}

/** Net paws per project, from the ledger. */
export async function pawsByProject(exec: Executor, projectIds: string[]) {
	if (!projectIds.length) return new Map<string, number>();
	const rows = await exec
		.select({
			projectId: pawsLedger.projectId,
			total: sql<number>`coalesce(sum(${pawsLedger.delta}), 0)::int`
		})
		.from(pawsLedger)
		.where(
			and(
				inArray(pawsLedger.projectId, projectIds),
				sql`${pawsLedger.reason} in ('project_approval', 'project_adjustment', 'project_revoked')`
			)
		)
		.groupBy(pawsLedger.projectId);
	return new Map(rows.map((r) => [r.projectId!, r.total]));
}

export async function listUserProjects(userId: string) {
	const rows = await db
		.select()
		.from(projects)
		.where(eq(projects.userId, userId))
		.orderBy(desc(projects.createdAt));
	const paws = await pawsByProject(
		db,
		rows.map((p) => p.id)
	);
	return rows.map((p) => toProjectView(p, paws.get(p.id) ?? 0));
}

export async function logEvent(
	exec: Executor,
	e: {
		projectId: string;
		actorId: string | null;
		type: string;
		message?: string;
		internal?: boolean;
		data?: Record<string, unknown>;
	}
) {
	await exec.insert(projectEvents).values({
		projectId: e.projectId,
		actorId: e.actorId,
		type: e.type,
		message: e.message ?? '',
		internal: e.internal ?? false,
		data: e.data ?? {}
	});
}

/** A Hackatime project can only count towards one of a person's projects. */
async function claimedTag(
	exec: Executor,
	userId: string,
	exceptProjectId: string | null,
	tags: string[]
) {
	if (!tags.length) return null;
	const rows = await exec
		.select({ id: projects.id, tags: projects.hackatimeProjects })
		.from(projects)
		.where(and(eq(projects.userId, userId), ne(projects.status, 'rejected')));
	const wanted = new Map(tags.map((t) => [t.toLowerCase(), t]));
	for (const row of rows) {
		if (row.id === exceptProjectId) continue;
		for (const t of row.tags) {
			const hit = wanted.get(t.toLowerCase());
			if (hit) return hit;
		}
	}
	return null;
}

function validatePrior(input: ProjectInput) {
	if (input.isPriorProject && !input.updateDescription) {
		throw new ProjectError('Describe what you added, since this builds on an earlier project.');
	}
}

export async function createProject(user: User, input: ProjectInput) {
	validatePrior(input);
	return db.transaction(async (tx) => {
		// One person's project writes run one at a time, so two can't claim the same tag at once.
		await lockUser(tx, user.id);
		const [{ n }] = (await tx
			.select({ n: count() })
			.from(projects)
			.where(eq(projects.userId, user.id))) as [{ n: number }];
		if (n >= MAX_PROJECTS_PER_USER)
			throw new ProjectError(`You can have at most ${MAX_PROJECTS_PER_USER} projects.`);
		const taken = await claimedTag(tx, user.id, null, input.hackatimeProjects);
		if (taken)
			throw new ProjectError(`"${taken}" is already attached to another of your projects.`);
		const [project] = await tx
			.insert(projects)
			.values({
				id: makeId('proj'),
				userId: user.id,
				...input,
				secondsLogged: secondsForTags(input.hackatimeProjects, user.hackatimeProjects)
			})
			.returning();
		await logEvent(tx, { projectId: project!.id, actorId: user.id, type: 'created' });
		return project!;
	});
}

export async function getOwnedProject(user: User, projectId: string, exec: Executor = db) {
	const [project] = await exec
		.select()
		.from(projects)
		.where(and(eq(projects.id, projectId), eq(projects.userId, user.id)));
	return project ?? null;
}

export async function updateProject(user: User, projectId: string, input: ProjectInput) {
	validatePrior(input);
	return db.transaction(async (tx) => {
		await lockUser(tx, user.id);
		const [project] = await tx
			.select()
			.from(projects)
			.where(and(eq(projects.id, projectId), eq(projects.userId, user.id)))
			.for('update');
		if (!project) throw new ProjectError('Project not found.', 404);
		if (project.status === 'submitted' || project.status === 'approved') {
			throw new ProjectError(
				'This project is under review or approved, so it can no longer be edited.'
			);
		}
		if (project.status === 'rejected') throw new ProjectError(REJECTED_IS_FINAL);
		const taken = await claimedTag(tx, user.id, project.id, input.hackatimeProjects);
		if (taken)
			throw new ProjectError(`"${taken}" is already attached to another of your projects.`);
		const [updated] = await tx
			.update(projects)
			.set({
				...input,
				secondsLogged: secondsForTags(input.hackatimeProjects, user.hackatimeProjects)
			})
			.where(eq(projects.id, project.id))
			.returning();
		await logEvent(tx, { projectId: project.id, actorId: user.id, type: 'edited' });
		return updated!;
	});
}

/**
 * Deletes a project that never reached Airtable. Once a record exists (even revoked), the
 * project and its review history are kept, so nobody loses track of what was sent.
 */
export async function deleteProject(user: User, projectId: string) {
	await db.transaction(async (tx) => {
		// Locked, so an approval can't land between the checks and the delete.
		const [project] = await tx
			.select()
			.from(projects)
			.where(and(eq(projects.id, projectId), eq(projects.userId, user.id)))
			.for('update');
		if (!project) throw new ProjectError('Project not found.', 404);
		if (project.status === 'approved')
			throw new ProjectError('Approved projects can not be deleted.');
		const [sub] = await tx
			.select({ id: yswsSubmissions.id })
			.from(yswsSubmissions)
			.where(eq(yswsSubmissions.projectId, project.id));
		if (sub)
			throw new ProjectError(
				'This project was approved before, so it is kept for the record. Ask an organiser if it needs removing.'
			);
		await tx.delete(projects).where(eq(projects.id, project.id));
	});
}

// "Changes requested" is for fixable work; a rejection closes the project for good.
const REJECTED_IS_FINAL =
	"This project wasn't approved, and that decision is final. You're welcome to start a new one.";

/** Ships a project for review, after re-checking eligibility and fresh Hackatime time. */
export async function submitProject(user: User, projectId: string) {
	const config = await getEventConfig();
	if (!config.submissionsOpen) throw new ProjectError('Submissions are closed right now.');

	let project = await getOwnedProject(user, projectId);
	if (!project) throw new ProjectError('Project not found.', 404);
	if (project.status === 'approved')
		throw new ProjectError('This project has already been approved.');
	if (project.status === 'submitted')
		throw new ProjectError('This project is already under review.');
	if (project.status === 'rejected') throw new ProjectError(REJECTED_IS_FINAL);
	if (project.status === 'changes_requested' && !config.resubmissionsOpen)
		throw new ProjectError('Resubmissions are closed right now.');

	const missing: [unknown, string][] = [
		[project.title, 'a title'],
		[project.description, 'a description'],
		[project.screenshotUrl, 'a screenshot'],
		[project.repoUrl, 'a code link'],
		[project.demoUrl, 'a playable link'],
		[project.hackatimeProjects.length, 'at least one Hackatime project']
	];
	const gap = missing.find(([value]) => !value);
	if (gap) throw new ProjectError(`Add ${gap[1]} before shipping.`);
	if (project.isPriorProject && !project.updateDescription) {
		throw new ProjectError('Describe what you added before shipping.');
	}

	const fresh = await refreshEligibility(user);
	const synced = await syncHackatime(fresh);
	const current = synced.ok
		? await db
				.select()
				.from(users)
				.where(eq(users.id, user.id))
				.then((r) => r[0] ?? fresh)
		: fresh;
	const problem = eligibilityProblem(current);
	if (problem) throw new ProjectError(problem, 403);

	project = (await getOwnedProject(current, projectId))!;
	if (project.secondsLogged < MIN_SHIP_SECONDS) {
		throw new ProjectError(
			'Attach at least 30 minutes of Hackatime time (since the event started) to ship this project.'
		);
	}

	return db.transaction(async (tx) => {
		await lockUser(tx, user.id);
		// Checked again here: a tag freed by a rejection may since be on another active project.
		const taken = await claimedTag(tx, user.id, projectId, project.hackatimeProjects);
		if (taken)
			throw new ProjectError(
				`"${taken}" is now attached to another of your projects, so it can't count here too.`
			);
		const [updated] = await tx
			.update(projects)
			.set({ status: 'submitted', submittedAt: new Date() })
			.where(
				and(eq(projects.id, projectId), inArray(projects.status, ['draft', 'changes_requested']))
			)
			.returning();
		if (!updated)
			throw new ProjectError(
				'This project changed while you were shipping it. Refresh and try again.',
				409
			);
		await logEvent(tx, {
			projectId,
			actorId: user.id,
			type: 'submitted',
			data: { hours: Math.round((updated.secondsLogged / 3600) * 10) / 10 }
		});
		return updated;
	});
}

export const reviewInput = z
	.object({
		decision: z.enum(['approved', 'changes_requested', 'rejected']),
		approvedHours: z.coerce.number().min(0).max(1000).optional(),
		noteToMaker: text(5000),
		internalNote: text(5000),
		duplicateJustification: text(5000)
	})
	.refine((v) => v.decision === 'approved' || v.noteToMaker.length > 0, {
		message: 'Tell the maker what to change or why it was not approved.',
		path: ['noteToMaker']
	});
export type ReviewInput = z.infer<typeof reviewInput>;

/** An admin's decision on a project. Paws follow the decision through the ledger. */
export async function reviewProject(admin: User, projectId: string, input: ReviewInput) {
	const [existing] = await db.select().from(projects).where(eq(projects.id, projectId));
	if (!existing) throw new ProjectError('Project not found.', 404);
	if (existing.userId === admin.id)
		throw new ProjectError('You can not review your own project.', 403);
	if (existing.status === 'draft') throw new ProjectError('This project has not been shipped yet.');

	const [makerRow] = await db.select().from(users).where(eq(users.id, existing.userId));
	if (!makerRow) throw new ProjectError('The maker of this project no longer has an account.');
	let maker = makerRow;
	if (input.decision === 'approved') {
		maker = await refreshEligibility(makerRow);
		const problem = eligibilityProblem(maker);
		if (problem)
			throw new ProjectError(
				`Can not approve yet. What the maker sees: "${problem}" (HCA status: ${maker.verificationStatus ?? 'unknown'}).`
			);
	}

	const config = await getEventConfig();
	const minutes =
		input.decision === 'approved'
			? Math.round(
					Math.min(1000, Math.max(0.5, input.approvedHours ?? existing.secondsLogged / 3600)) * 60
				)
			: 0;
	const targetPaws =
		input.decision === 'approved'
			? pawsForMinutes(minutes, config.multiplier, config.maxPawsCap)
			: 0;

	const project = await db.transaction(async (tx) => {
		// Same lock order as the maker's own writes (user, then project), so they can't deadlock.
		await lockUser(tx, maker.id);
		const [updated] = await tx
			.update(projects)
			.set({
				status: input.decision,
				approvedMinutes: minutes,
				noteToMaker: input.noteToMaker,
				reviewerId: admin.id,
				decidedAt: new Date(),
				...(input.duplicateJustification
					? { duplicateJustification: input.duplicateJustification }
					: {})
			})
			.where(eq(projects.id, projectId))
			.returning();
		if (!updated) throw new ProjectError('Project not found.', 404);
		const delta = await reconcileProjectPaws(tx, {
			userId: maker.id,
			projectId,
			projectTitle: updated.title,
			target: targetPaws,
			actorId: admin.id
		});
		await logEvent(tx, {
			projectId,
			actorId: admin.id,
			type: input.decision,
			message: input.noteToMaker,
			data: { hours: minutes / 60, paws: targetPaws, delta }
		});
		if (input.internalNote) {
			await logEvent(tx, {
				projectId,
				actorId: admin.id,
				type: 'note',
				message: input.internalNote,
				internal: true
			});
		}
		if (input.decision === 'approved') await queueSubmission(tx, projectId);
		await notify(
			tx,
			maker.id,
			decisionNotification(
				updated.title,
				input.decision,
				minutes / 60,
				targetPaws,
				input.noteToMaker
			)
		);
		return updated;
	});

	// Airtable and Slack happen after the decision is saved; their failures are recorded, not thrown.
	if (input.decision === 'approved')
		await pushSubmission(projectId).catch((err) => console.error('Airtable push failed:', err));
	else
		await revokeSubmission(projectId).catch((err) => console.error('Airtable revoke failed:', err));
	void sendDm(
		maker.slackId,
		decisionDm(maker, project.title, input.decision, minutes / 60, targetPaws, input.noteToMaker)
	);
	return project;
}

function decisionNotification(
	title: string,
	decision: ReviewInput['decision'],
	hours: number,
	paws: number,
	note: string
) {
	if (decision === 'approved') {
		return {
			type: 'project_approved',
			title: 'Project approved',
			message: `"${title}" was approved for ${hours}h: +${paws} paws.`
		};
	}
	if (decision === 'changes_requested') {
		return { type: 'project_changes', title: 'Changes requested', message: `"${title}": ${note}` };
	}
	return {
		type: 'project_rejected',
		title: 'Project not approved',
		message: `"${title}": ${note}`
	};
}

function decisionDm(
	maker: User,
	title: string,
	decision: ReviewInput['decision'],
	hours: number,
	paws: number,
	note: string
) {
	const name = maker.firstName || maker.name || 'there';
	if (decision === 'approved') {
		return `🌟 *Your Pawgrammed project was approved!*\nHey ${name}, *${title}* was approved for *${hours}h* and earned *${paws} paws* 🐾\n\nKeep shipping!`;
	}
	if (decision === 'changes_requested') {
		return `🛠️ *Changes requested on your Pawgrammed project*\nHey ${name}, the organizers reviewed *${title}* and asked for a few changes:\n\n>${note}`;
	}
	return `📋 *Update on your Pawgrammed project*\nHey ${name}, *${title}* wasn't approved this time.\n\n>${note}`;
}

export async function listForReview(status: string | null) {
	const where =
		status && status !== 'all'
			? eq(projects.status, status as Project['status'])
			: ne(projects.status, 'draft');
	return db
		.select({ project: projects, maker: users })
		.from(projects)
		.innerJoin(users, eq(users.id, projects.userId))
		.where(where)
		.orderBy(asc(projects.submittedAt));
}

export async function projectTimeline(projectId: string, includeInternal: boolean) {
	return db
		.select({ event: projectEvents, actorName: users.name })
		.from(projectEvents)
		.leftJoin(users, eq(users.id, projectEvents.actorId))
		.where(
			and(
				eq(projectEvents.projectId, projectId),
				includeInternal ? undefined : eq(projectEvents.internal, false)
			)
		)
		.orderBy(asc(projectEvents.createdAt));
}

export async function listApprovedForExplore() {
	return db
		.select({
			project: projects,
			nickname: users.nickname,
			slackHandle: users.slackHandle,
			firstName: users.firstName,
			lastName: users.lastName,
			makerAvatar: users.avatarUrl
		})
		.from(projects)
		.innerJoin(users, eq(users.id, projects.userId))
		.where(eq(projects.status, 'approved'))
		.orderBy(desc(projects.decidedAt));
}
