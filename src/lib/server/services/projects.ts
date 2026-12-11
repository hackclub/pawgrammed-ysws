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
import {
	absoluteUrl,
	DEFLATION_SLACK_MINUTES,
	pushSubmission,
	queueSubmission,
	revokeSubmission
} from './submissions';
import { PUBLIC_URL } from '$app/env/private';
import { sendDm, slackEscape, slackLink, slackQuote } from '../integrations/slack';
import {
	ariConfig,
	sendShip,
	withdrawShip,
	type AriShip,
	type ReviewJustification
} from '../integrations/ari';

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

/** A rejected project can't come back while one of its Hackatime projects counts elsewhere. */
export class TagConflictError extends ProjectError {
	constructor(readonly tag: string) {
		super(`The Hackatime project "${tag}" now counts towards another of this maker's projects.`);
	}
}

/**
 * Rejected projects free their Hackatime projects for reuse, so bringing one back (approved,
 * changes requested, or reopened) must not count the same time twice. Run inside the user lock.
 */
async function assertCanRevive(exec: Executor, projectId: string, userId: string) {
	const [row] = await exec
		.select({ status: projects.status, tags: projects.hackatimeProjects })
		.from(projects)
		.where(eq(projects.id, projectId));
	if (row?.status !== 'rejected') return;
	const taken = await claimedTag(exec, userId, projectId, row.tags);
	if (taken) throw new TagConflictError(taken);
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
	reviewerNote: text(2000),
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
		reviewerNote: p.reviewerNote,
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
	const deleted = await db.transaction(async (tx) => {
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
		return project;
	});
	// A ship waiting in Ari's queue goes with it.
	const ari = ariConfig();
	if (ari && deleted.status === 'submitted' && deleted.ariShipId)
		await withdrawShip(ari, deleted.id);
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
	const ari = ariConfig();
	if (ari && !current.slackId) {
		throw new ProjectError(
			'Link your Slack account in Hack Club Auth, then log in again before shipping.'
		);
	}
	const previous = { status: project.status, submittedAt: project.submittedAt };

	const shipped = await db.transaction(async (tx) => {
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
	if (!ari) return shipped;

	// Reviews happen in Ari: hand the ship over, or undo the ship if Ari can't take it.
	const sent = await sendToAri(shipped, current, previous.status, user.id);
	if (sent.ok) return sent.project;
	await db
		.update(projects)
		.set({ status: previous.status, submittedAt: previous.submittedAt })
		.where(and(eq(projects.id, projectId), eq(projects.status, 'submitted')));
	throw new ProjectError(sent.message, sent.status);
}

/**
 * Sends a shipped project to Ari's queue and records the outcome on the project's timeline.
 * Also used by admins to resend a ship that never reached Ari.
 */
export async function sendToAri(
	project: Project,
	maker: User,
	previousStatus: Project['status'],
	actorId: string
): Promise<{ ok: true; project: Project } | { ok: false; message: string; status: number }> {
	const ari = ariConfig();
	if (!ari) return { ok: false, message: 'Ari is not set up.', status: 400 };
	if (!maker.slackId)
		return { ok: false, message: 'The maker has no Slack account linked.', status: 400 };
	const { startDate } = await getEventConfig();
	const result = await sendShip(ari, ariShipFor(project, maker, previousStatus, startDate));
	if (result.status === 'queued' || result.status === 'already_queued') {
		const ariShipId = result.status === 'queued' ? (result.id ?? project.id) : project.id;
		const [row] = await db
			.update(projects)
			.set({ ariShipId })
			.where(eq(projects.id, project.id))
			.returning();
		await logEvent(db, {
			projectId: project.id,
			actorId,
			type: 'sent_to_ari',
			message: result.status === 'queued' ? 'Sent to Ari for review.' : "Already in Ari's queue.",
			internal: true
		});
		return { ok: true, project: row ?? project };
	}
	await logEvent(db, {
		projectId: project.id,
		actorId,
		type: 'ship_failed',
		message: result.message,
		internal: true
	});
	return { ok: false, message: result.message, status: result.status === 'rejected' ? 400 : 503 };
}

/** What Ari's reviewers see for a ship. */
export function ariShipFor(
	project: Project,
	maker: User,
	previousStatus: Project['status'],
	startDate: string
): AriShip {
	const name = maker.name?.trim() || [maker.firstName, maker.lastName].filter(Boolean).join(' ');
	const ship: AriShip = {
		external_id: project.id,
		title: project.title,
		description: project.description,
		maker: {
			email: maker.email.trim().toLowerCase(),
			name: name || maker.email,
			slack_id: maker.slackId ?? '',
			...(maker.hackatimeId ? { hackatime_id: maker.hackatimeId } : {})
		},
		repo_url: project.repoUrl,
		demo_url: project.demoUrl,
		thumbnail_url: absoluteUrl(project.screenshotUrl),
		hackatime_projects: project.hackatimeProjects.slice(0, 50),
		track: 'software',
		evidence: ['commits', 'elapsed', 'devlog'],
		meta: {
			'Pawgrammed admin page': `${PUBLIC_URL}/dashboard/admin/submissions/${project.id}`,
			'Hackatime hours logged since the event started': String(
				Math.round((project.secondsLogged / 3600) * 100) / 100
			),
			'Event start date': startDate,
			...(project.aiDeclaration ? { 'AI use': project.aiDeclaration.slice(0, 2000) } : {}),
			...(project.reviewerNote ? { 'Note from maker': project.reviewerNote.slice(0, 2000) } : {})
		}
	};
	if (project.isPriorProject && project.updateDescription) {
		ship.is_update = true;
		ship.update_message = project.updateDescription.slice(0, 2000);
	} else if (previousStatus === 'changes_requested') {
		ship.is_update = true;
	}
	return ship;
}

export const reviewInput = z
	.object({
		decision: z.enum(['approved', 'changes_requested', 'rejected']),
		approvedHours: z.coerce.number().min(0).max(1000).optional(),
		noteToMaker: text(5000),
		internalNote: text(5000),
		duplicateJustification: text(5000),
		deflationReason: text(5000).optional()
	})
	.refine((v) => v.decision === 'approved' || v.noteToMaker.length > 0, {
		message: 'Tell the maker what to change or why it was not approved.',
		path: ['noteToMaker']
	});
export type ReviewInput = z.infer<typeof reviewInput>;
export type Decision = ReviewInput['decision'];

const loggedMinutes = (p: Pick<Project, 'secondsLogged'>) => Math.round(p.secondsLogged / 60);

/** An admin's decision on a project, made in Pawgrammed. Paws follow it through the ledger. */
export async function reviewProject(admin: User, projectId: string, input: ReviewInput) {
	if (ariConfig())
		throw new ProjectError('Projects are reviewed in Ari, so decisions can not be made here.', 409);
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

	const minutes =
		input.decision === 'approved'
			? Math.round(
					Math.min(1000, Math.max(0.5, input.approvedHours ?? existing.secondsLogged / 3600)) * 60
				)
			: 0;
	const deflationReason = input.deflationReason?.trim() ?? '';
	if (
		input.decision === 'approved' &&
		minutes < loggedMinutes(existing) - DEFLATION_SLACK_MINUTES &&
		!deflationReason
	) {
		throw new ProjectError(
			'You approved fewer hours than were logged. Say why in the deflation reason: it goes to Airtable as the Deflation Justification.'
		);
	}

	return applyDecision({
		project: existing,
		maker,
		decision: input.decision,
		minutes,
		noteToMaker: input.noteToMaker,
		internalNote: input.internalNote,
		duplicateJustification: input.duplicateJustification,
		justification:
			input.decision === 'approved' && deflationReason
				? { source: 'pawgrammed', deflationReason }
				: null,
		actorId: admin.id,
		reviewerId: admin.id
	});
}

/**
 * Saves a decision, settles paws, notifies the maker, then sends or revokes the Airtable record.
 * Used by both admin reviews and Ari's webhooks.
 */
export async function applyDecision(d: {
	project: Project;
	maker: User;
	decision: Decision;
	minutes: number;
	noteToMaker: string;
	internalNote?: string;
	duplicateJustification?: string;
	justification: ReviewJustification | null;
	actorId: string | null;
	reviewerId: string | null;
	via?: 'ari';
}) {
	const { maker, decision, minutes, noteToMaker } = d;
	const projectId = d.project.id;
	const config = await getEventConfig();
	const targetPaws = decision === 'approved' ? pawsForMinutes(minutes, config.multiplier) : 0;

	const project = await db.transaction(async (tx) => {
		// Same lock order as the maker's own writes (user, then project), so they can't deadlock.
		await lockUser(tx, maker.id);
		if (decision !== 'rejected') await assertCanRevive(tx, projectId, maker.id);
		const [updated] = await tx
			.update(projects)
			.set({
				status: decision,
				approvedMinutes: minutes,
				noteToMaker,
				reviewerId: d.reviewerId,
				reviewJustification: d.justification,
				ariShipId: null,
				decidedAt: new Date(),
				...(d.duplicateJustification ? { duplicateJustification: d.duplicateJustification } : {})
			})
			.where(eq(projects.id, projectId))
			.returning();
		if (!updated) throw new ProjectError('Project not found.', 404);
		const delta = await reconcileProjectPaws(tx, {
			userId: maker.id,
			projectId,
			projectTitle: updated.title,
			target: targetPaws,
			actorId: d.actorId
		});
		await logEvent(tx, {
			projectId,
			actorId: d.actorId,
			type: decision,
			message: noteToMaker,
			data: { hours: minutes / 60, paws: targetPaws, delta, ...(d.via ? { via: d.via } : {}) }
		});
		if (d.internalNote) {
			await logEvent(tx, {
				projectId,
				actorId: d.actorId,
				type: 'note',
				message: d.internalNote,
				internal: true
			});
		}
		if (decision === 'approved') await queueSubmission(tx, projectId);
		await notify(
			tx,
			maker.id,
			decisionNotification(updated.title, decision, minutes / 60, targetPaws, noteToMaker)
		);
		return updated;
	});

	// Airtable and Slack happen after the decision is saved; their failures are recorded, not thrown.
	if (decision === 'approved')
		await pushSubmission(projectId).catch((err) => console.error('Airtable push failed:', err));
	else
		await revokeSubmission(projectId).catch((err) => console.error('Airtable revoke failed:', err));
	void sendDm(
		maker.slackId,
		decisionDm(maker, project.title, decision, minutes / 60, targetPaws, noteToMaker)
	);
	return project;
}

/**
 * Ari rolled a decision back and the ship is waiting for a fresh look: undo the paws and the
 * Airtable record, and put the project back under review.
 */
export async function reopenForReview(project: Project, maker: User, reason: string) {
	const updated = await db.transaction(async (tx) => {
		await lockUser(tx, maker.id);
		await assertCanRevive(tx, project.id, maker.id);
		const [row] = await tx
			.update(projects)
			.set({
				status: 'submitted',
				approvedMinutes: 0,
				reviewerId: null,
				reviewJustification: null,
				decidedAt: null
			})
			.where(eq(projects.id, project.id))
			.returning();
		if (!row) throw new ProjectError('Project not found.', 404);
		const delta = await reconcileProjectPaws(tx, {
			userId: maker.id,
			projectId: project.id,
			projectTitle: row.title,
			target: 0,
			actorId: null
		});
		await logEvent(tx, {
			projectId: project.id,
			actorId: null,
			type: 'reopened',
			message: reason,
			data: { delta, via: 'ari' }
		});
		if (project.status !== 'submitted') {
			await notify(tx, maker.id, {
				type: 'project_reopened',
				title: 'Back under review',
				message: `"${row.title}" is being looked at again. We'll let you know the new decision.`
			});
		}
		return row;
	});
	await revokeSubmission(project.id).catch((err) => console.error('Airtable revoke failed:', err));
	return updated;
}

function decisionNotification(
	title: string,
	decision: Decision,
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
	decision: Decision,
	hours: number,
	paws: number,
	note: string
) {
	const name = slackEscape(maker.firstName || maker.name || 'there');
	const project = `*${slackEscape(title)}*`;
	const link = slackLink(`${PUBLIC_URL}/dashboard/projects`, 'Open your projects on Pawgrammed');
	const feedback = note.trim() ? `\n\n${slackQuote(note)}` : '';
	if (decision === 'approved') {
		const h = Math.round(hours * 10) / 10;
		return `🌟 *Your Pawgrammed project was approved!*\nHey ${name}, ${project} was approved for *${h} ${h === 1 ? 'hour' : 'hours'}* and earned you *${paws} paws* 🐾${feedback}\n\nSpend them in the shop, and keep shipping! ${link}`;
	}
	if (decision === 'changes_requested') {
		return `🛠️ *Changes requested on your Pawgrammed project*\nHey ${name}, ${project} was reviewed and needs a few changes before it can be approved:${feedback || '\n\n>(No details were given. Ask the organizers what needs changing.)'}\n\nMake the changes, then resubmit it. ${link}`;
	}
	return `📋 *Update on your Pawgrammed project*\nHey ${name}, ${project} wasn't approved this time.${feedback ? `\n\nWhy:${feedback}` : ''}\n\n${link}`;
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
