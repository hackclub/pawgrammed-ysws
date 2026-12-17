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
	deliveryId: string
): Promise<DeliveryOutcome> {
	const [maker] = await db.select().from(users).where(eq(users.id, project.userId));
	if (!maker) return 'unknown_project';
	try {
		return await applyFor(event, delivery, project, deliveryId, maker);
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
	maker: typeof users.$inferSelect
): Promise<DeliveryOutcome> {
	const decision = DECISIONS[event];
	if (decision) {
		if (project.status === 'draft') return 'ignored';
		if (await supersededByNewer(project.id, deliveryId)) return 'stale';
		if (await isStale(project.id, decision)) return 'stale';
		const minutes = decision === 'approved' ? approvedMinutesFrom(delivery) : 0;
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
		}

		await applyDecision({
			project,
			maker: current,
			decision,
			minutes,
			noteToMaker: note.slice(0, 5000),
			internalNote: audit ? `Ari reviewer note: ${audit}`.slice(0, 5000) : '',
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
		await reopenForReview(
			project,
			maker,
			event === 'review.reverted'
				? 'Ari rolled the decision back.'
				: 'Ari put the ship back on the queue for a fresh look.'
		);
		return 'reopened';
	}

	if (event === 'review.fraud' || event === 'ship.updated') {
		await logEvent(db, {
			projectId: project.id,
			actorId: null,
			type: event === 'review.fraud' ? 'ari_fraud' : 'ari_updated',
			message:
				event === 'review.fraud'
					? 'Ari flagged this ship for fraud review.'
					: 'A reviewer edited this ship in Ari.',
			internal: true,
			data: event === 'ship.updated' ? { changes: delivery.changes ?? null } : {}
		});
		return 'logged';
	}
	return 'ignored';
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
	const outcome = await apply(latest.event, latest.payload, project, latest.deliveryId);
	if (outcome === 'held_ineligible')
		throw new ProjectError('The maker is still not eligible, so the approval stays on hold.');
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
