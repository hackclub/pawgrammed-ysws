import { and, asc, count, desc, eq, inArray, lt, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, type Executor } from '../db';
import {
	pawsLedger,
	projectEvents,
	projectVersions,
	projects,
	users,
	yswsSubmissions,
	type Project,
	type ProjectVersion,
	type User,
	type VersionFields
} from '../db/schema';
import { makeId } from '../crypto';
import { checkbox, httpUrlOr, optionalHttpUrl, text, uniqueList } from '../validation';
import type { ProjectView, VersionView } from '#lib/types.ts';
import { featureSet } from '#lib/features.ts';
import { getEventConfig } from './config';
import { eligibilityProblem, refreshEligibility } from './eligibility';
import { secondsForTags, syncHackatime } from './hackatime';
import { notify } from './notifications';
import { lockUser, pawsForMinutes, projectPaws, reconcileProjectPaws } from './paws';
import { isAllowedScreenshotUrl } from './uploads';
import { shipProblems } from './ship-checks';
import { announceShip } from './slack-channels';
import {
	absoluteUrl,
	approvalProblems,
	DEFLATION_SLACK_MINUTES,
	currentShipFacts,
	pushSubmission,
	queueSubmission,
	revokeSubmission,
	submissionFor
} from './submissions';
import { PUBLIC_URL } from '$app/env/private';
import { sendDm, slackEscape, slackLink, slackQuote } from '../integrations/slack';
import {
	ariConfig,
	fetchShipStatus,
	sendShip,
	withdrawShip,
	type AriShip,
	type ReviewJustification
} from '../integrations/ari';

export const MAX_PROJECTS_PER_USER = 50;

/** Whether two reads of a project would ship the same thing. */
function sameShipContent(a: Project, b: Project) {
	return (
		UPDATE_FIELDS.every((k) => a[k] === b[k]) &&
		a.status === b.status &&
		a.ship === b.ship &&
		a.isPriorProject === b.isPriorProject &&
		a.track === b.track &&
		a.hackatimeProjects.join('\n') === b.hackatimeProjects.join('\n')
	);
}

// Work finished after a response is sent (Airtable pushes for Ari's webhook), so tests and
// shutdown can wait for it.
const background = new Set<Promise<unknown>>();
function inBackground(work: Promise<unknown>) {
	background.add(work);
	void work.finally(() => background.delete(work));
}
export async function settleBackground() {
	while (background.size) await Promise.allSettled([...background]);
}
export const MIN_SHIP_SECONDS = 60 * 60;
/** An approved project can be shipped again once this much new time is logged on it. */
export const RESHIP_MIN_SECONDS = 60 * 60;

/** Fields a maker can change when shipping an update to an approved project. */
const UPDATE_FIELDS = [
	'title',
	'description',
	'repoUrl',
	'demoUrl',
	'screenshotUrl',
	'aiDeclaration',
	'updateDescription',
	'reviewerNote'
] as const;
type UpdateFields = VersionFields;
const updateFieldsOf = (p: Partial<UpdateFields>): UpdateFields =>
	Object.fromEntries(
		UPDATE_FIELDS.map((k) => [k, typeof p[k] === 'string' ? p[k] : ''])
	) as UpdateFields;

/**
 * Versions: v1 is a project's first ship and every update is the next one. The project row holds
 * what is live. Each decided ship is also kept as a version, so an update that isn't approved
 * never replaces the approved project, and the maker never loses what they wrote for it.
 */
async function saveVersion(
	exec: Executor,
	project: Project,
	outcome: ProjectVersion['outcome'],
	note: string,
	minutes: number
) {
	const values = {
		outcome,
		fields: updateFieldsOf(project),
		note,
		minutes,
		decidedAt: new Date()
	};
	await exec
		.insert(projectVersions)
		.values({ projectId: project.id, ship: project.ship, ...values })
		.onConflictDoUpdate({
			target: [projectVersions.projectId, projectVersions.ship],
			set: values
		});
}

const dropVersion = (exec: Executor, projectId: string, ship: number) =>
	exec
		.delete(projectVersions)
		.where(and(eq(projectVersions.projectId, projectId), eq(projectVersions.ship, ship)));

/** The project as it was last approved before its current ship, or null if that isn't known. */
async function approvedBefore(exec: Executor, project: Project): Promise<UpdateFields | null> {
	const [version] = await exec
		.select({ fields: projectVersions.fields })
		.from(projectVersions)
		.where(
			and(
				eq(projectVersions.projectId, project.id),
				eq(projectVersions.outcome, 'approved'),
				lt(projectVersions.ship, project.ship)
			)
		)
		.orderBy(desc(projectVersions.ship))
		.limit(1);
	if (version) return updateFieldsOf(version.fields);
	// Ships from before versions were kept: the copy saved when the update was shipped. A
	// resubmission after changes were requested has no copy, so look back for the one that does.
	const shipped = await exec
		.select({ data: projectEvents.data })
		.from(projectEvents)
		.where(and(eq(projectEvents.projectId, project.id), eq(projectEvents.type, 'submitted')))
		.orderBy(desc(projectEvents.createdAt), desc(projectEvents.id))
		.limit(50);
	const before = shipped
		.map((e) => (e.data as { before?: Partial<UpdateFields> } | null)?.before)
		.find((b) => b && typeof b === 'object');
	return before ? updateFieldsOf(before) : null;
}

/**
 * A rejected update is kept as a version while the project shows the approved one. When that ship
 * is decided again (or reopened), its content goes back on the project first, so the decision
 * lands on what was actually reviewed.
 */
async function reviveRejected(exec: Executor, project: Project): Promise<Project> {
	if (project.status !== 'approved' || project.ship <= 1) return project;
	const [version] = await exec
		.select()
		.from(projectVersions)
		.where(
			and(
				eq(projectVersions.projectId, project.id),
				eq(projectVersions.ship, project.ship),
				eq(projectVersions.outcome, 'rejected')
			)
		);
	if (!version) return project;
	const [row] = await exec
		.update(projects)
		.set(updateFieldsOf(version.fields))
		.where(eq(projects.id, project.id))
		.returning();
	return row ?? project;
}

/** New Hackatime time on an approved project since it was last approved. */
export const newSecondsOf = (p: Pick<Project, 'secondsLogged' | 'creditedSeconds'>) =>
	Math.max(0, p.secondsLogged - p.creditedSeconds);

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
	// Anything else (or nothing, from an older form) is a software project.
	track: z.enum(['software', 'hardware']).catch('software'),
	updateDescription: text(5000),
	reviewerNote: text(2000),
	hackatimeProjects: z
		.union([z.string(), z.array(z.string())])
		.optional()
		.transform((v) => uniqueList(Array.isArray(v) ? v : v ? [v] : [], 20, 100))
});
export type ProjectInput = z.infer<typeof projectInput>;

export function toProjectView(p: Project, paws = 0, versions: ProjectVersion[] = []): ProjectView {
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
		track: p.track,
		updateDescription: p.updateDescription,
		reviewerNote: p.reviewerNote,
		hackatimeProjects: p.hackatimeProjects,
		secondsLogged: p.secondsLogged,
		hoursLogged: Math.round((p.secondsLogged / 3600) * 10) / 10,
		status: p.status,
		hoursApproved: Math.round((p.approvedMinutes / 60) * 100) / 100,
		ship: p.ship,
		newSeconds: p.status === 'approved' ? newSecondsOf(p) : 0,
		paws,
		noteToMaker: p.noteToMaker,
		createdAt: p.createdAt.toISOString(),
		submittedAt: p.submittedAt?.toISOString() ?? null,
		decidedAt: p.decidedAt?.toISOString() ?? null,
		versions: versions.filter((v) => v.projectId === p.id).map((v) => toVersionView(p, v, versions))
	};
}

function toVersionView(p: Project, v: ProjectVersion, all: ProjectVersion[]): VersionView {
	const f = updateFieldsOf(v.fields);
	const newestApproved = Math.max(
		0,
		...all.filter((x) => x.projectId === p.id && x.outcome === 'approved').map((x) => x.ship)
	);
	return {
		ship: v.ship,
		outcome: v.outcome,
		// What people see on Explore right now.
		live: p.status === 'approved' && v.outcome === 'approved' && v.ship === newestApproved,
		title: f.title,
		description: f.description,
		repoUrl: httpUrlOr(f.repoUrl),
		demoUrl: httpUrlOr(f.demoUrl),
		screenshotUrl: isAllowedScreenshotUrl(f.screenshotUrl) ? f.screenshotUrl : '',
		aiDeclaration: f.aiDeclaration,
		updateDescription: f.updateDescription,
		reviewerNote: f.reviewerNote,
		note: v.note,
		hours: Math.round((v.minutes / 60) * 100) / 100,
		decidedAt: v.decidedAt.toISOString()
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
	const ids = rows.map((p) => p.id);
	const [paws, versions] = await Promise.all([
		pawsByProject(db, ids),
		// Newest first, the way the project popup lists them.
		ids.length
			? db
					.select()
					.from(projectVersions)
					.where(inArray(projectVersions.projectId, ids))
					.orderBy(desc(projectVersions.ship))
			: []
	]);
	return rows.map((p) => toProjectView(p, paws.get(p.id) ?? 0, versions));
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

/** `idea` is the idea machine's key, when the project was started from one of its ideas. */
export async function createProject(user: User, input: ProjectInput, idea: string | null = null) {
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
				idea,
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
		// An update is counted on the Hackatime projects that were approved before.
		const tags = project.ship > 1 ? project.hackatimeProjects : input.hackatimeProjects;
		const taken = await claimedTag(tx, user.id, project.id, tags);
		if (taken)
			throw new ProjectError(`"${taken}" is already attached to another of your projects.`);
		const [updated] = await tx
			.update(projects)
			.set({
				...input,
				isPriorProject: project.ship > 1 ? project.isPriorProject : input.isPriorProject,
				// An update is the same kind of project its earlier ships were.
				track: project.ship > 1 ? project.track : input.track,
				hackatimeProjects: tags,
				secondsLogged: secondsForTags(tags, user.hackatimeProjects)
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

/**
 * Where a withdrawn project goes back to: a first ship becomes a draft the maker can keep
 * editing, and an update goes back to the approved project as it was before the update.
 */
async function stateBeforeShip(exec: Executor, project: Project) {
	if (project.ship <= 1) return { status: 'draft' as const, submittedAt: null };
	return {
		status: 'approved' as const,
		ship: project.ship - 1,
		...((await approvedBefore(exec, project)) ?? {})
	};
}

/**
 * Takes a project back out of review, so the maker can keep working on it. Only a project
 * waiting for review can be withdrawn: decided ones (approved or rejected) stay as they are.
 * With Ari, the ship leaves Ari's queue first, so no decision can land on it afterwards.
 */
export async function withdrawProject(user: User, projectId: string) {
	const project = await getOwnedProject(user, projectId);
	if (!project) throw new ProjectError('Project not found.', 404);
	if (project.status !== 'submitted')
		throw new ProjectError('Only a project that is waiting for review can be withdrawn.');

	const ari = ariConfig();
	if (ari && project.ariShipId) {
		const result = await withdrawShip(ari, project.id);
		if (result === 'unavailable')
			throw new ProjectError("Couldn't reach the review queue. Try again in a minute.", 503);
		if (result === 'not_queued') {
			// Not waiting in Ari's queue any more: a reviewer may have just decided it.
			// Only a ship Ari has let go of can be taken back here: one held for second pass has
			// no decision yet but will still get one.
			const status = await fetchShipStatus(ari, project.id);
			if (!status || (status.phase !== 'withdrawn' && status.phase !== 'reverted'))
				throw new ProjectError(
					'A reviewer has already picked this up, so it can no longer be withdrawn.',
					409
				);
		}
	}

	return db.transaction(async (tx) => {
		await lockUser(tx, user.id);
		const [row] = await tx
			.update(projects)
			.set({ ...(await stateBeforeShip(tx, project)), ariShipId: null })
			.where(and(eq(projects.id, project.id), eq(projects.status, 'submitted')))
			.returning();
		if (!row)
			throw new ProjectError('This project changed while you were withdrawing it. Refresh.', 409);
		await logEvent(tx, { projectId: project.id, actorId: user.id, type: 'withdrawn' });
		return row;
	});
}

// "Changes requested" is for fixable work; a rejection closes the project for good.
const REJECTED_IS_FINAL =
	"This project wasn't approved, and that decision is final. You're welcome to start a new one.";

/**
 * Ships a project for review, after re-checking eligibility and fresh Hackatime time. An
 * approved project can be shipped again as an update (with `update`, the maker's edits and
 * what's new) once it has an hour of new work; only that new work is reviewed and counted.
 */
export async function submitProject(user: User, projectId: string, update?: ProjectInput) {
	const config = await getEventConfig();
	if (!config.submissionsOpen) throw new ProjectError('Submissions are closed right now.');

	let project = await getOwnedProject(user, projectId);
	if (!project) throw new ProjectError('Project not found.', 404);
	const reship = project.status === 'approved';
	if (reship && !update) throw new ProjectError('This project has already been approved.');
	if (reship && !featureSet(config.features).updateShips)
		throw new ProjectError('Update ships are paused right now.');
	// Hackatime projects stay as they were: new work is counted on the same ones.
	const withUpdate = (p: Project): Project =>
		reship && update ? { ...p, ...updateFieldsOf(update) } : p;
	project = withUpdate(project);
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
		[project.demoUrl, project.track === 'hardware' ? 'a demo video link' : 'a playable link'],
		[project.hackatimeProjects.length, 'at least one Hackatime project']
	];
	const gap = missing.find(([value]) => !value);
	if (gap) throw new ProjectError(`Add ${gap[1]} before shipping.`);
	if ((reship || project.isPriorProject) && !project.updateDescription.trim()) {
		throw new ProjectError(
			reship
				? "Say what's new since the last ship before shipping an update."
				: 'Describe what you added before shipping.'
		);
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

	const stored = (await getOwnedProject(current, projectId))!;
	if (stored.status !== (reship ? 'approved' : project.status))
		throw new ProjectError('This project changed while you were shipping it. Refresh.', 409);
	project = withUpdate(stored);
	const problems = await shipProblems(project, current);
	if (problems.length) throw new ProjectError(problems.join(' '));
	if (reship) {
		const fresh = newSecondsOf(project);
		if (fresh < RESHIP_MIN_SECONDS)
			throw new ProjectError(
				`Log at least an hour of new work on this project before shipping an update. Hackatime has ${Math.floor(fresh / 60)} minutes since it was approved.`
			);
	} else if (project.secondsLogged < MIN_SHIP_SECONDS) {
		throw new ProjectError(
			`Attach at least an hour of Hackatime time (since the event started) to ship this project. It has ${Math.floor(project.secondsLogged / 60)} minutes so far.`
		);
	}
	const ari = ariConfig();
	if (ari && !current.slackId) {
		throw new ProjectError(
			'Link your Slack account in Hack Club Auth, then log in again before shipping.'
		);
	}
	const previous = {
		status: stored.status,
		submittedAt: stored.submittedAt,
		...(reship
			? { ship: stored.ship, bankedMinutes: stored.bankedMinutes, ...updateFieldsOf(stored) }
			: {})
	};

	const shipped = await db.transaction(async (tx) => {
		await lockUser(tx, user.id);
		// Checked again here: a tag freed by a rejection may since be on another active project.
		const taken = await claimedTag(tx, user.id, projectId, project.hackatimeProjects);
		if (taken)
			throw new ProjectError(
				`"${taken}" is now attached to another of your projects, so it can't count here too.`
			);
		// What ships is exactly what was checked above: an edit saved in between (edits take the
		// same lock) would otherwise go to review unchecked.
		const [now] = await tx.select().from(projects).where(eq(projects.id, projectId)).for('update');
		if (!now || !sameShipContent(now, stored))
			throw new ProjectError(
				'This project changed while you were shipping it. Refresh and try again.',
				409
			);
		// The approved project as it stands is a version of its own before the update replaces it.
		if (reship)
			await tx
				.insert(projectVersions)
				.values({
					projectId,
					ship: stored.ship,
					outcome: 'approved',
					fields: updateFieldsOf(stored),
					note: stored.noteToMaker,
					minutes: Math.max(0, stored.approvedMinutes - stored.bankedMinutes),
					decidedAt: stored.decidedAt ?? new Date()
				})
				.onConflictDoNothing();
		const [updated] = await tx
			.update(projects)
			.set({
				status: 'submitted',
				submittedAt: new Date(),
				// An update is the next ship: earlier approved time is banked, not reviewed again.
				...(reship
					? {
							...updateFieldsOf(project),
							ship: stored.ship + 1,
							bankedMinutes: stored.approvedMinutes
						}
					: {})
			})
			.where(
				and(
					eq(projects.id, projectId),
					inArray(projects.status, reship ? ['approved'] : ['draft', 'changes_requested'])
				)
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
			message: reship ? `Shipped an update: ${project.updateDescription}`.slice(0, 5000) : '',
			data: reship
				? {
						hours: Math.round((newSecondsOf(stored) / 3600) * 10) / 10,
						ship: updated.ship,
						// So a withdrawn update can put the approved project back as it was.
						before: updateFieldsOf(stored)
					}
				: { hours: Math.round((updated.secondsLogged / 3600) * 10) / 10 }
		});
		return updated;
	});
	if (!ari) {
		void announceShip(shipped, current);
		return shipped;
	}

	// Reviews happen in Ari: hand the ship over, or undo the ship if Ari can't take it.
	const sent = await sendToAri(shipped, current, previous.status, user.id);
	if (sent.ok) {
		void announceShip(sent.project, current);
		return sent.project;
	}
	await db
		.update(projects)
		.set(previous)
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
	// Reviewers see this, so it's the maker's first (preferred) name, never the legal full name.
	const name = maker.firstName?.trim() || maker.name?.trim().split(/\s+/)[0] || '';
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
		track: project.track,
		evidence: ['commits', 'elapsed'],
		meta: {
			...(project.track === 'hardware'
				? { 'Project type': 'Hardware: the demo link is a video of it working' }
				: {}),
			'Tailon admin page': `${PUBLIC_URL}/dashboard/admin/submissions/${project.id}`,
			'Hackatime hours logged since the event started': String(
				Math.round((project.secondsLogged / 3600) * 100) / 100
			),
			'Event start date': startDate,
			...(project.aiDeclaration ? { 'AI use': project.aiDeclaration.slice(0, 2000) } : {}),
			...(project.reviewerNote ? { 'Note from maker': project.reviewerNote.slice(0, 2000) } : {})
		}
	};
	if (project.ship > 1) {
		// Ari counts only the time since the last approved ship of this project.
		ship.is_update = true;
		ship.update_message = project.updateDescription.slice(0, 2000);
		ship.meta = {
			...ship.meta,
			'Update ship': String(project.ship),
			'Hours approved on earlier ships': String(
				Math.round((project.bankedMinutes / 60) * 100) / 100
			),
			'Hackatime hours since the last approval': String(
				Math.round((newSecondsOf(project) / 3600) * 100) / 100
			),
			// Reserved key, hidden from reviewers: Ari only counts time after this, so hours
			// approved before (here, or before Ari was connected) are never counted twice.
			...(project.creditedAt ? { _prior_credited_at: project.creditedAt.toISOString() } : {})
		};
	} else if (project.isPriorProject && project.updateDescription) {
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

/** Logged minutes this ship is reviewed on: for an update, only the time since the last approval. */
const loggedMinutes = (p: Project) => Math.round(currentShipFacts(p).loggedSeconds / 60);

/** An admin's decision on a project, made in Tailon. Paws follow it through the ledger. */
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
					Math.min(1000, Math.max(0.5, input.approvedHours ?? loggedMinutes(existing) / 60)) * 60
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
// Problems only the reviewer can fix: an approval with these is refused, not sent back.
const REVIEWER_PROBLEMS = [/^Approved hours must be/, /no duplicate justification$/];

/**
 * Nothing is approved that Unified would turn away. An approval whose ship is missing something
 * the maker has to fix (legal name, address, links…) becomes a changes request listing it, so
 * the maker hears what to fix instead of the record silently stalling before Airtable.
 */
async function guardApproval<T extends Parameters<typeof applyDecision>[0]>(d: T): Promise<T> {
	// Ari approvals are held instead (see services/ari.ts): Ari keeps showing a ship approved,
	// so turning it into changes requested here would lose its hours on the next ship.
	if (d.decision !== 'approved' || d.via === 'ari') return d;
	const project = d.duplicateJustification
		? { ...d.project, duplicateJustification: d.duplicateJustification }
		: d.project;
	// A ship that already has a record keeps it; its numbers were checked when first approved.
	if (await submissionFor(project.id, project.ship)) return d;
	const problems = await approvalProblems(project, d.minutes);
	if (!problems.length) return d;
	const reviewerOnly = problems.filter((p) => REVIEWER_PROBLEMS.some((r) => r.test(p)));
	if (reviewerOnly.length) throw new ProjectError(`Can't approve yet: ${reviewerOnly.join(' ')}`);
	return {
		...d,
		decision: 'changes_requested',
		noteToMaker: [
			"Your project was reviewed, but it can't be approved until these are fixed:",
			...problems.map((p) => `• ${p}`),
			'',
			'Your name, birthday and address come from Hack Club Auth: change them at auth.hackclub.com, then log in here again and ship.'
		].join('\n'),
		internalNote: [
			`Approval for ${Math.round((d.minutes / 60) * 100) / 100}h held back: the ship isn't ready for Unified (${problems.join('; ')}). Sent back to the maker as changes requested.`,
			d.noteToMaker ? `Reviewer's note: ${d.noteToMaker}` : '',
			d.internalNote ?? ''
		]
			.filter(Boolean)
			.join('\n\n')
	};
}

export async function applyDecision(input: {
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
	const d = await guardApproval(input);
	const { maker, decision, minutes, noteToMaker } = d;
	const projectId = d.project.id;
	const config = await getEventConfig();

	const outcome = await db.transaction(async (tx) => {
		// Same lock order as the maker's own writes (user, then project), so they can't deadlock.
		await lockUser(tx, maker.id);
		if (decision !== 'rejected') await assertCanRevive(tx, projectId, maker.id);
		const [locked] = await tx
			.select()
			.from(projects)
			.where(eq(projects.id, projectId))
			.for('update');
		if (!locked) throw new ProjectError('Project not found.', 404);
		const before = await reviveRejected(tx, locked);
		// An update only decides its own new work: earlier ships stay approved whatever happens.
		const facts = currentShipFacts(before);
		const update = facts.ship > 1;
		const earlier = facts.earlierMinutes;
		const total = decision === 'approved' ? earlier + minutes : earlier;
		const status = decision === 'rejected' && update ? ('approved' as const) : decision;
		// An unapproved update has no ledger entries yet. Once approved, its submission
		// remembers exactly where the previous ships ended, even after a rate change.
		const existing = await submissionFor(projectId, facts.ship, tx);
		const earlierPaws = existing?.earlierPaws ?? (update ? await projectPaws(tx, projectId) : 0);
		const pawsMultiplier = existing?.pawsMultiplier ?? config.multiplier;
		const shipPaws =
			decision !== 'approved'
				? 0
				: existing?.minutes === minutes
					? existing.awardedPaws
					: pawsForMinutes(minutes, pawsMultiplier);
		const targetPaws = earlierPaws + shipPaws;
		const credit = decision === 'approved' && !existing;

		const [updated] = await tx
			.update(projects)
			.set({
				status,
				approvedMinutes: total,
				...(credit ? { creditedSeconds: before.secondsLogged, creditedAt: new Date() } : {}),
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
		// Keep this ship as a version. An update that isn't approved is saved there and the
		// project goes back to how it was last approved, which is what everyone else sees.
		let live = updated;
		if (decision === 'approved') await saveVersion(tx, updated, 'approved', noteToMaker, minutes);
		else if (decision === 'rejected' && update) {
			await saveVersion(tx, updated, 'rejected', noteToMaker, 0);
			const approved = await approvedBefore(tx, updated);
			if (approved)
				[live = updated] = await tx
					.update(projects)
					.set(approved)
					.where(eq(projects.id, projectId))
					.returning();
		} else await dropVersion(tx, projectId, facts.ship);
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
			data: {
				hours: minutes / 60,
				paws: targetPaws,
				delta,
				...(update ? { ship: facts.ship, earlierHours: earlier / 60 } : {}),
				...(d.via ? { via: d.via } : {})
			}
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
		const sub =
			decision === 'approved'
				? await queueSubmission(tx, projectId, {
						...facts,
						earlierPaws,
						awardedPaws: shipPaws,
						pawsMultiplier,
						minutes,
						...(existing ? { loggedSeconds: existing.loggedSeconds ?? facts.loggedSeconds } : {}),
						...(existing ? { windowStart: existing.windowStart } : {})
					})
				: null;
		const news: DecisionNews = {
			title: updated.title,
			decision,
			hours: minutes / 60,
			paws: delta,
			note: noteToMaker,
			earlierHours: update ? Math.round((earlier / 60) * 100) / 100 : null
		};
		await notify(tx, maker.id, decisionNotification(news));
		return { project: live, ship: facts.ship, subId: sub?.id ?? null, news };
	});

	// Airtable and Slack happen after the decision is saved; their failures are recorded, not thrown.
	// For Ari they run in the background, since Ari wants its webhook answered within 10 seconds.
	const airtable = outcome.subId
		? pushSubmission(outcome.subId).catch((err) => console.error('Airtable push failed:', err))
		: revokeSubmission(projectId, outcome.ship).catch((err) =>
				console.error('Airtable revoke failed:', err)
			);
	if (d.via === 'ari') inBackground(airtable);
	else await airtable;
	void sendDm(maker.slackId, decisionDm(maker, outcome.news));
	return outcome.project;
}

/**
 * Ari rolled a decision back and the ship is waiting for a fresh look: undo the paws and the
 * Airtable record, and put the project back under review.
 */
export async function reopenForReview(
	project: Project,
	maker: User,
	reason: string,
	sendBack?: { note: string }
) {
	const { updated, ship } = await db.transaction(async (tx) => {
		await lockUser(tx, maker.id);
		await assertCanRevive(tx, project.id, maker.id);
		const [locked] = await tx
			.select()
			.from(projects)
			.where(eq(projects.id, project.id))
			.for('update');
		if (!locked) throw new ProjectError('Project not found.', 404);
		// The ship being looked at again is no longer decided, so it has no version for now.
		const before = await reviveRejected(tx, locked);
		await dropVersion(tx, project.id, before.ship);
		// Only the ship being looked at again goes back: earlier ships' time stays approved.
		const { ship, earlierMinutes } = currentShipFacts(before);
		const existing = await submissionFor(project.id, ship, tx);
		const [row] = await tx
			.update(projects)
			.set({
				// A reverted decision is final in Ari: the maker fixes things and ships again.
				status: sendBack ? 'changes_requested' : 'submitted',
				...(sendBack ? { noteToMaker: sendBack.note } : {}),
				ariShipId: sendBack ? null : before.ariShipId,
				approvedMinutes: earlierMinutes,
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
			target: existing?.earlierPaws ?? (ship > 1 ? await projectPaws(tx, project.id) : 0),
			actorId: null
		});
		await logEvent(tx, {
			projectId: project.id,
			actorId: null,
			type: 'reopened',
			message: reason,
			data: { delta, via: 'ari' }
		});
		if (sendBack) {
			await notify(tx, maker.id, {
				type: 'project_changes',
				title: 'Changes requested',
				message: `A reviewer took back the decision on "${row.title}": ${sendBack.note}`
			});
		} else if (project.status !== 'submitted') {
			await notify(tx, maker.id, {
				type: 'project_reopened',
				title: 'Back under review',
				message: `"${row.title}" is being looked at again. We'll let you know the new decision.`
			});
		}
		return { updated: row, ship };
	});
	inBackground(
		revokeSubmission(project.id, ship).catch((err) => console.error('Airtable revoke failed:', err))
	);
	if (sendBack)
		void sendDm(
			maker.slackId,
			`A reviewer took back the decision on *${slackEscape(updated.title)}*.\n${slackQuote(sendBack.note)}\nFix it up and ship again: ${PUBLIC_URL}/dashboard/projects`
		);
	return updated;
}

/** What a decision means for the maker. `earlierHours` is set when the ship was an update. */
type DecisionNews = {
	title: string;
	decision: Decision;
	hours: number;
	paws: number;
	note: string;
	earlierHours: number | null;
};

function decisionNotification({ title, decision, hours, paws, note, earlierHours }: DecisionNews) {
	const isUpdate = earlierHours !== null;
	if (decision === 'approved') {
		const change = paws > 0 ? `+${paws}` : String(paws);
		return {
			type: 'project_approved',
			title: isUpdate ? 'Update approved' : 'Project approved',
			message: isUpdate
				? `Your update to "${title}" was approved for ${hours}h of new work: ${change} paws.`
				: `"${title}" was approved for ${hours}h: ${change} paws.`
		};
	}
	if (decision === 'changes_requested') {
		return { type: 'project_changes', title: 'Changes requested', message: `"${title}": ${note}` };
	}
	return {
		type: 'project_rejected',
		title: isUpdate ? 'Update not approved' : 'Project not approved',
		message: isUpdate
			? `Your update to "${title}" wasn't approved: ${note} The ${earlierHours}h approved before still count.`
			: `"${title}": ${note}`
	};
}

function decisionDm(
	maker: User,
	{ title, decision, hours, paws, note, earlierHours }: DecisionNews
) {
	const isUpdate = earlierHours !== null;
	const name = slackEscape(maker.firstName || maker.name || 'there');
	const project = `*${slackEscape(title)}*`;
	const link = slackLink(`${PUBLIC_URL}/dashboard/projects`, 'Open your projects on Tailon');
	const feedback = note.trim() ? `\n\n${slackQuote(note)}` : '';
	if (decision === 'approved') {
		const h = Math.round(hours * 10) / 10;
		if (paws <= 0) {
			const change =
				paws === 0 ? 'Your balance is unchanged.' : `Your balance decreased by ${-paws} paws.`;
			return `Hey ${name}, ${project} was approved for ${h}h${isUpdate ? ' of new work' : ''}. ${change}${feedback}\n\n${link}`;
		}
		if (isUpdate)
			return `🌟 *Your Tailon update was approved!*\nHey ${name}, the update to ${project} was approved for *${h} ${h === 1 ? 'hour' : 'hours'}* of new work and earned you *${paws} more paws* 🐾${feedback}\n\nKeep building! ${link}`;
		return `🌟 *Your Tailon project was approved!*\nHey ${name}, ${project} was approved for *${h} ${h === 1 ? 'hour' : 'hours'}* and earned you *${paws} paws* 🐾${feedback}\n\nSpend them in the shop, and keep shipping! ${link}`;
	}
	if (decision === 'changes_requested') {
		return `🛠️ *Changes requested on your Tailon project*\nHey ${name}, ${project} was reviewed and needs a few changes before it can be approved:${feedback || '\n\n>(No details were given. Ask the organizers what needs changing.)'}\n\nMake the changes, then resubmit it. ${link}`;
	}
	if (isUpdate)
		return `📋 *Your Tailon update wasn't approved*\nHey ${name}, the update to ${project} wasn't approved this time. The ${earlierHours}h approved before still count.${feedback ? `\n\nWhy:${feedback}` : ''}\n\n${link}`;
	return `📋 *Update on your Tailon project*\nHey ${name}, ${project} wasn't approved this time.${feedback ? `\n\nWhy:${feedback}` : ''}\n\n${link}`;
}

/** Every project with its maker, oldest submission first; the review page filters them itself. */
export async function listForReview() {
	return db
		.select({ project: projects, maker: users })
		.from(projects)
		.innerJoin(users, eq(users.id, projects.userId))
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

/**
 * Why a project that another program (or another Tailon project) already covers isn't the same
 * work paid twice. Set on its own for an Ari approval that is on hold for it.
 */
export async function setDuplicateJustification(projectId: string, actorId: string, note: string) {
	const text = note.trim().slice(0, 5000);
	await db.transaction(async (tx) => {
		const [project] = await tx
			.select({ duplicateJustification: projects.duplicateJustification })
			.from(projects)
			.where(eq(projects.id, projectId))
			.for('update');
		if (!project) throw new ProjectError('Project not found.', 404);
		if (project.duplicateJustification === text) return;
		await tx
			.update(projects)
			.set({ duplicateJustification: text })
			.where(eq(projects.id, projectId));
		await logEvent(tx, {
			projectId,
			actorId,
			type: 'note',
			internal: true,
			message: text ? `Duplicate justification: ${text}` : 'Duplicate justification removed.'
		});
	});
}

/**
 * An organizer confirms an unusual name (no last name, or initials) is the maker's real one.
 * The note is kept on the maker and goes into the Unified justification.
 */
export async function setNameNote(projectId: string, actorId: string, note: string) {
	const text = note.trim().slice(0, 500);
	await db.transaction(async (tx) => {
		const [project] = await tx
			.select({ userId: projects.userId })
			.from(projects)
			.where(eq(projects.id, projectId));
		if (!project) throw new ProjectError('Project not found.', 404);
		await tx.update(users).set({ nameNote: text }).where(eq(users.id, project.userId));
		await logEvent(tx, {
			projectId,
			actorId,
			type: 'note',
			internal: true,
			message: text ? `Name confirmed: ${text}` : 'Name note removed.'
		});
	});
}
