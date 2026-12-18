import { and, desc, eq, inArray, notInArray, sql } from 'drizzle-orm';
import { db } from '../db';
import { ariDeliveries, projects, users } from '../db/schema';
import {
	approvedMinutesFrom,
	ariConfig,
	deliveryCreatedAt,
	fetchShipStatus,
	MAX_APPROVED_MINUTES,
	justificationFrom,
	type AriDelivery
} from '../integrations/ari';
import { eligibilityProblem, refreshEligibility } from './eligibility';
import { approvalProblems, currentShipFacts, pushSubmission, submissionFor } from './submissions';
import { notify } from './notifications';
import { PUBLIC_URL } from '$app/env/private';
import { sendDm, slackEscape } from '../integrations/slack';
import { isAllowedScreenshotUrl } from './uploads';
import { httpUrlOr } from '../validation';
import {
	applyDecision,
	logEvent,
	ProjectError,
	reopenForReview,
	TagConflictError,
	type Decision
} from './projects';

const DECISIONS: Record<string, Decision> = {
	'review.approved': 'approved',
	'review.changes': 'changes_requested',
	'review.rejected': 'rejected'
};

const DEFAULT_NOTES: Record<Decision, string> = {
	approved: '',
	changes_requested: 'The reviewers asked for some changes. Fix them up and ship again.',
	rejected: "The reviewers didn't approve this project."
};

export type DeliveryOutcome =
	| 'duplicate'
	| 'unknown_project'
	| 'applied'
	| 'reopened'
	| 'held_ineligible'
	| 'stale'
	| 'bad_hours'
	| 'tag_conflict'
	| 'ignored'
	| 'unchanged'
	| 'logged';

/**
 * Applies one verified Ari webhook delivery. Each delivery id is applied at most once, and an
 * outcome is always returned (never thrown) for things Ari can't fix by retrying.
 */
export async function handleAriDelivery(
	deliveryId: string,
	delivery: AriDelivery,
	raw: Record<string, unknown>
): Promise<DeliveryOutcome> {
	const event = typeof delivery.event === 'string' ? delivery.event.slice(0, 100) : 'unknown';
	const externalId = typeof delivery.external_id === 'string' ? delivery.external_id : '';
	const [project] = externalId
		? await db.select().from(projects).where(eq(projects.id, externalId))
		: [];

	const [fresh] = await db
		.insert(ariDeliveries)
		.values({ deliveryId, projectId: project?.id ?? null, event, payload: raw })
		.onConflictDoNothing({ target: ariDeliveries.deliveryId })
		.returning({ deliveryId: ariDeliveries.deliveryId });
	if (!fresh) return 'duplicate';

	let outcome: DeliveryOutcome;
	try {
		outcome = project ? await apply(event, delivery, project, deliveryId) : 'unknown_project';
	} catch (err) {
		// Forget the delivery so Ari's retry is applied instead of skipped as a duplicate.
		await db.delete(ariDeliveries).where(eq(ariDeliveries.deliveryId, deliveryId));
		throw err;
	}
	if (outcome === 'unknown_project')
		console.error(`[ari] delivery ${deliveryId} (${event}) names unknown project ${externalId}`);
	await db.update(ariDeliveries).set({ outcome }).where(eq(ariDeliveries.deliveryId, deliveryId));
	return outcome;
}

async function apply(
	event: string,
	delivery: AriDelivery,
	project: typeof projects.$inferSelect,
	deliveryId: string,
	retry = false
): Promise<DeliveryOutcome> {
	const [maker] = await db.select().from(users).where(eq(users.id, project.userId));
	if (!maker) return 'unknown_project';
	try {
		return await applyFor(event, delivery, project, deliveryId, maker, retry);
	} catch (err) {
		if (!(err instanceof TagConflictError)) throw err;
		// Retrying won't fix this, so record it for an admin instead of failing the delivery.
		await logEvent(db, {
			projectId: project.id,
			actorId: null,
			type: 'ari_held',
			message: `Ari sent "${event}", but it wasn't applied: ${err.message} Sort it out with the maker, then review this project here.`,
			internal: true
		});
		return 'tag_conflict';
	}
}

async function applyFor(
	event: string,
	delivery: AriDelivery,
	project: typeof projects.$inferSelect,
	deliveryId: string,
	maker: typeof users.$inferSelect,
	retry: boolean
): Promise<DeliveryOutcome> {
	const ariDecision = DECISIONS[event];
	if (ariDecision) {
		if (project.status === 'draft') return 'ignored';
		if (await supersededByNewer(project.id, deliveryId)) return 'stale';
		if (await isStale(project.id, ariDecision)) return 'stale';
		// Ari's own automatic rejections (unreachable repo, failed screens) come from its system
		// reviewer. They're fixable, so the maker gets to fix them instead of a final rejection.
		const automatic = delivery.review?.reviewer?.email?.trim().toLowerCase() === 'system@ari';
		const decision: Decision =
			automatic && ariDecision === 'rejected' ? 'changes_requested' : ariDecision;
		const minutes = decision === 'approved' ? approvedMinutesFrom(delivery) : 0;
		// Ari can resend a delivery by hand under a new id: one that changes nothing is skipped,
		// so the maker isn't told twice.
		if (project.status === decision && !retry) {
			const facts = currentShipFacts(project);
			if (decision !== 'approved' || project.approvedMinutes === facts.earlierMinutes + minutes)
				return 'unchanged';
		}
		if (decision === 'approved' && (minutes <= 0 || minutes > MAX_APPROVED_MINUTES)) {
			await logEvent(db, {
				projectId: project.id,
				actorId: null,
				type: 'ari_held',
				message: `Ari approved this for ${Math.round((minutes / 60) * 100) / 100}h, which looks wrong (it must be more than 0 and at most ${MAX_APPROVED_MINUTES / 60}h), so it wasn't applied. Check the hours in Ari and have them re-approve it.`,
				internal: true
			});
			return 'bad_hours';
		}
		const reviewer = await reviewerFor(delivery);
		const audit = delivery.review?.audit_note?.trim();
		const note = delivery.review?.note_to_maker?.trim() || DEFAULT_NOTES[decision];

		let current = maker;
		if (decision === 'approved') {
			current = await refreshEligibility(maker);
			const problem = eligibilityProblem(current);
			if (problem) {
				// Paws and the Airtable record wait until an admin applies it once this is sorted.
				await logEvent(db, {
					projectId: project.id,
					actorId: reviewer,
					type: 'ari_held',
					message: `Ari approved this for ${minutes / 60}h, but the maker is not eligible yet: "${problem}". Apply the held approval on this page once that is fixed.`,
					internal: true
				});
				return 'held_ineligible';
			}
			// Nothing is approved that Unified would turn away. Ari still shows the ship approved
			// (and counts later updates from it), so the approval is held, not undone: the maker
			// is told what to fix, and an admin applies it here once it's done.
			const existing = await submissionFor(project.id, project.ship);
			const problems = existing ? [] : await approvalProblems(project, minutes);
			if (problems.length) {
				await logEvent(db, {
					projectId: project.id,
					actorId: reviewer,
					type: 'ari_held',
					message: `Ari approved this for ${Math.round((minutes / 60) * 100) / 100}h, but Unified would turn it away: ${problems.join(' ')} Apply the held approval on this page once that is fixed.`,
					internal: true
				});
				if (!retry) await tellMakerWhatToFix(current, project, problems);
				return 'held_ineligible';
			}
		}

		await applyDecision({
			project,
			maker: current,
			decision,
			minutes,
			noteToMaker: note.slice(0, 5000),
			internalNote: [
				automatic && ariDecision === 'rejected'
					? 'Ari rejected this automatically; Tailon sends it back as changes requested so the maker can fix it.'
					: '',
				audit ? `Ari reviewer note: ${audit}` : ''
			]
				.filter(Boolean)
				.join('\n\n')
				.slice(0, 5000),
			justification: decision === 'approved' ? justificationFrom(delivery) : null,
			actorId: reviewer,
			reviewerId: reviewer,
			via: 'ari'
		});
		return 'applied';
	}

	if (event === 'review.reverted' || event === 'review.requeued') {
		if (project.status === 'draft') return 'ignored';
		if (await supersededByNewer(project.id, deliveryId)) return 'stale';
		if (await isStale(project.id, null)) return 'stale';
		if (event === 'review.reverted') {
			// A revert is final in Ari: the ship won't be decided again, so it goes back to the
			// maker with the reviewer's note and they can ship again.
			const note =
				delivery.review?.note_to_maker?.trim() ||
				'A reviewer took the decision back. Check your project and ship it again.';
			await reopenForReview(project, maker, 'Ari reverted the decision.', {
				note: note.slice(0, 5000)
			});
		} else
			await reopenForReview(project, maker, 'Ari put the ship back on the queue for a fresh look.');
		return 'reopened';
	}

	if (event === 'ship.updated') return applyShipEdits(delivery, project);
	if (event === 'review.fraud') {
		await recordFraudCheck(delivery, project.id);
		return 'logged';
	}
	return 'ignored';
}

/** Fields an Ari reviewer can correct that Tailon takes over, and what makers call them. */
const EDITABLE = {
	title: { column: 'title', label: 'title' },
	description: { column: 'description', label: 'description' },
	repo_url: { column: 'repoUrl', label: 'code link' },
	demo_url: { column: 'demoUrl', label: 'playable link' },
	thumbnail_url: { column: 'screenshotUrl', label: 'screenshot' }
} as const;
type Editable = keyof typeof EDITABLE;
const OTHER_FIELDS: Record<string, string> = {
	hackatime_projects: 'Hackatime projects',
	author_names: 'author names',
	track: 'track'
};

/** A corrected value Tailon can store, or null when it can't be taken as it is. */
function editedValue(field: Editable, raw: unknown): string | null {
	const value = typeof raw === 'string' ? raw.trim() : '';
	if (field === 'title') return value ? value.slice(0, 200) : null;
	if (field === 'description') return value.slice(0, 5000);
	if (field === 'thumbnail_url') return value && isAllowedScreenshotUrl(value) ? value : null;
	// A cleared link is kept cleared; anything that isn't http(s) is not taken.
	return !value ? '' : httpUrlOr(value.slice(0, 2000)) || null;
}

/**
 * A reviewer corrected the ship in Ari: take the corrections over (as Macondo does), so the
 * project and its Airtable record match what was reviewed. Hackatime projects stay the
 * maker's to change here, since Tailon counts time from its own list.
 */
async function applyShipEdits(
	delivery: AriDelivery,
	project: typeof projects.$inferSelect
): Promise<DeliveryOutcome> {
	// A withdrawn ship's draft is the maker's again; their own edits win.
	if (project.status === 'draft') return 'ignored';
	const snapshot = delivery.ship ?? {};
	const changed = new Set(
		(Array.isArray(delivery.changes) ? delivery.changes : [])
			.map((c) => (c && typeof c === 'object' ? (c as { field?: unknown }).field : null))
			.filter((f): f is string => typeof f === 'string')
	);
	const set: Partial<typeof projects.$inferInsert> = {};
	const taken: string[] = [];
	const left: string[] = [];
	for (const field of changed) {
		if (field in EDITABLE) {
			const { column, label } = EDITABLE[field as Editable];
			const value = editedValue(field as Editable, snapshot[field]);
			if (value === null) left.push(label);
			else {
				set[column] = value;
				taken.push(label);
			}
		} else left.push(OTHER_FIELDS[field] ?? field);
	}
	const editor = delivery.edited_by?.email ?? delivery.edited_by?.slack_id ?? null;
	const editorId = editor ? await reviewerFor({ review: { reviewer: delivery.edited_by } }) : null;

	if (taken.length) {
		await db.update(projects).set(set).where(eq(projects.id, project.id));
		await logEvent(db, {
			projectId: project.id,
			actorId: editorId,
			type: 'ari_updated',
			message: `A reviewer corrected the ${listOf(taken)} in Ari.`,
			data: { changes: delivery.changes ?? null }
		});
	}
	if (left.length) {
		await logEvent(db, {
			projectId: project.id,
			actorId: editorId,
			type: 'note',
			internal: true,
			message: `A reviewer${editor ? ` (${editor})` : ''} also changed the ${listOf(left)} in Ari. Tailon didn't take ${left.length > 1 ? 'those' : 'that'} over: change it here by hand if it should apply.`
		});
	}
	if (!taken.length) return left.length ? 'logged' : 'ignored';

	// An approved ship's Airtable record is updated to match, unless Unified already has it.
	if (project.status === 'approved') {
		const sub = await submissionFor(project.id, project.ship);
		if (sub && sub.state !== 'revoked') {
			if (sub.yswsRecordId) {
				await logEvent(db, {
					projectId: project.id,
					actorId: null,
					type: 'note',
					internal: true,
					message: `The corrected ${listOf(taken)} didn't reach Unified YSWS, which already has this record (${sub.yswsRecordId}). Update it there by hand.`
				});
			} else await pushSubmission(sub.id);
		}
	}
	return 'applied';
}

const listOf = (items: string[]) =>
	items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

/**
 * Ari's after-approval fraud check (only sent in its relay mode) never changes the ship. It's
 * recorded for admins to act on in Ari, never applied here, so a mistaken flag can't take
 * paws or touch Airtable by itself.
 */
async function recordFraudCheck(delivery: AriDelivery, projectId: string) {
	const fraud = delivery.fraud ?? {};
	const verdict =
		fraud.verdict === 'passed' || fraud.verdict === 'failed' ? fraud.verdict : 'unknown';
	const checks = (Array.isArray(fraud.checks) ? fraud.checks : []).slice(0, 20).map((c) => ({
		who: String(c?.email ?? c?.slack_id ?? 'maker').slice(0, 200),
		trustScore: typeof c?.trust_score === 'number' ? c.trust_score : null,
		justification: typeof c?.justification === 'string' ? c.justification.slice(0, 1000) : '',
		removedSeconds:
			typeof c?.deflate_seconds === 'number' && c.deflate_seconds > 0
				? Math.round(c.deflate_seconds)
				: 0
	}));
	const removedSeconds = checks.reduce((sum, c) => sum + c.removedSeconds, 0);
	const removed = Math.round((removedSeconds / 3600) * 100) / 100;
	const headline =
		verdict === 'failed'
			? "Ari's after-approval fraud check failed. The approval still stands here: if it shouldn't, revert or reject it in Ari."
			: removedSeconds > 0
				? `Ari's after-approval fraud check passed, but the fraud team removed ${removed}h that is already credited here. Have it re-reviewed in Ari if the lower hours should apply.`
				: verdict === 'passed'
					? "Ari's after-approval fraud check passed."
					: 'Ari sent a fraud check result without a verdict.';
	const details = checks.map(
		(c) =>
			`${c.who}: trust ${c.trustScore ?? '?'}/10${c.removedSeconds ? `, ${Math.round((c.removedSeconds / 3600) * 100) / 100}h removed` : ''}${c.justification ? `. ${c.justification}` : ''}`
	);
	await logEvent(db, {
		projectId,
		actorId: null,
		type: 'ari_fraud',
		message: [headline, ...details].join('\n').slice(0, 5000),
		internal: true,
		data: { verdict, removedSeconds, checks }
	});
}

/** The Tailon account of the Ari reviewer, matched by email, if they have one. */
async function reviewerFor(delivery: AriDelivery) {
	const email = delivery.review?.reviewer?.email?.trim().toLowerCase();
	if (!email) return null;
	const [row] = await db
		.select({ id: users.id })
		.from(users)
		.where(sql`lower(${users.email}) = ${email}`)
		.limit(1);
	return row?.id ?? null;
}

const ARI_DECISION: Record<Decision, string> = {
	approved: 'approved',
	changes_requested: 'changes',
	rejected: 'rejected'
};

/** Outcomes where a delivery changed (or is waiting to change) the project's review state. */
const ACTED = [
	'applied',
	'reopened',
	'held_ineligible',
	'bad_hours',
	'tag_conflict',
	'applied_after_hold',
	'reopened_after_hold'
];

/**
 * True when Ari made a newer decision for this project that was already handled here, so this
 * delivery is an old retry that arrived late. A newer re-review (different hours, or rejected
 * then approved, or the other way round) is always newer than what it replaces, so it still applies.
 */
async function supersededByNewer(projectId: string, deliveryId: string) {
	const mine = deliveryCreatedAt(deliveryId);
	if (mine === null) return false;
	const rows = await db
		.select({ deliveryId: ariDeliveries.deliveryId })
		.from(ariDeliveries)
		.where(
			and(
				eq(ariDeliveries.projectId, projectId),
				inArray(ariDeliveries.event, STATE_EVENTS),
				inArray(ariDeliveries.outcome, ACTED)
			)
		);
	return rows.some(
		(r) => r.deliveryId !== deliveryId && (deliveryCreatedAt(r.deliveryId) ?? 0) > mine
	);
}

/**
 * Ari retries a delivery for hours, so an old one can arrive after a newer decision. Ask Ari what
 * the ship's current state is and skip a delivery that no longer matches it. If Ari can't be
 * asked, the delivery is applied, since it is signed and most likely current.
 */
async function isStale(projectId: string, decision: Decision | null) {
	const cfg = ariConfig();
	if (!cfg) return false;
	const status = await fetchShipStatus(cfg, projectId);
	if (!status) return false;
	// The maker took the ship back out of the queue: nothing that arrives for it still applies.
	if (status.phase === 'withdrawn') return true;
	if (decision) return status.decision !== null && status.decision !== ARI_DECISION[decision];
	// A rollback is out of date once the ship has been decided again.
	return status.phase === 'reviewed' && status.decision !== null;
}

/**
 * Applies an Ari approval that was held because the maker was not eligible at the time, once
 * an admin has checked it is sorted. Only the latest Ari decision for the project counts.
 */
export async function applyHeldApproval(adminId: string, projectId: string) {
	const latest = await latestDecisionDelivery(projectId);
	if (!latest || latest.outcome !== 'held_ineligible')
		throw new ProjectError('There is no held Ari approval for this project.');
	const [project] = await db.select().from(projects).where(eq(projects.id, projectId));
	if (!project) throw new ProjectError('Project not found.', 404);
	if (project.userId === adminId)
		throw new ProjectError('You can not apply an approval to your own project.', 403);
	const outcome = await apply(latest.event, latest.payload, project, latest.deliveryId, true);
	if (outcome === 'held_ineligible')
		throw new ProjectError(
			"It still can't be approved (see the newest held note in the timeline), so it stays on hold."
		);
	await db
		.update(ariDeliveries)
		.set({ outcome: `${outcome}_after_hold` })
		.where(eq(ariDeliveries.deliveryId, latest.deliveryId));
	await logEvent(db, {
		projectId,
		actorId: adminId,
		type: 'note',
		message: `Applied the held Ari approval (${outcome}).`,
		internal: true
	});
	return outcome;
}

const STATE_EVENTS = [...Object.keys(DECISIONS), 'review.reverted', 'review.requeued'];

/**
 * The newest Ari delivery that decided or reopened this project, by when Ari made the decision
 * (falling back to when it arrived). Late retries that were skipped don't count.
 */
async function latestDecisionDelivery(projectId: string) {
	const rows = await db
		.select()
		.from(ariDeliveries)
		.where(
			and(
				eq(ariDeliveries.projectId, projectId),
				inArray(ariDeliveries.event, STATE_EVENTS),
				notInArray(ariDeliveries.outcome, ['stale', 'duplicate', 'ignored'])
			)
		)
		.orderBy(desc(ariDeliveries.receivedAt));
	const when = (r: (typeof rows)[number]) =>
		deliveryCreatedAt(r.deliveryId) ?? r.receivedAt.getTime();
	return rows.reduce<(typeof rows)[number] | null>(
		(a, r) => (!a || when(r) > when(a) ? r : a),
		null
	);
}

export async function hasHeldApproval(projectId: string) {
	return (await latestDecisionDelivery(projectId))?.outcome === 'held_ineligible';
}

// Problems only an organizer can sort out; the maker isn't asked to fix these.
const ORGANIZER_ONLY = [/no duplicate justification$/, /^Approved hours must be/];
const FROM_AUTH = /first name|last name|birthday|street address|city|state|ZIP|country/i;

/** Tells the maker what to fix before a held approval can go through. */
async function tellMakerWhatToFix(
	maker: typeof users.$inferSelect,
	project: typeof projects.$inferSelect,
	problems: string[]
) {
	const theirs = problems.filter((p) => !ORGANIZER_ONLY.some((r) => r.test(p)));
	if (!theirs.length) return;
	const lines = theirs.map((p) =>
		p
			.replace(/ Check it's the maker's legal (last )?name\./, '')
			.replace(
				/ An organizer has to confirm it with a name note first\./,
				' If that really is your full legal name, say so in #tailon-help.'
			)
	);
	const auth = theirs.some((p) => FROM_AUTH.test(p))
		? 'Name, birthday and address come from Hack Club Auth: change them at auth.hackclub.com, then log in here again.'
		: '';
	const message = [
		`"${project.title}" was approved by a reviewer, but it can't be finished until you fix:`,
		...lines.map((l) => `• ${l}`),
		auth
	]
		.filter(Boolean)
		.join('\n');
	await notify(db, maker.id, { type: 'project_held', title: 'One more thing', message });
	void sendDm(
		maker.slackId,
		`${slackEscape(message)}\nOnce it's fixed, an organizer will finish the approval. ${PUBLIC_URL}/dashboard/projects`
	);
}
