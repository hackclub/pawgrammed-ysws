import { and, desc, eq, inArray } from 'drizzle-orm';
import { PUBLIC_URL, STAGING } from '$app/env/private';
import { db, type Executor } from '../db';
import {
	projects,
	users,
	yswsSubmissions,
	type Project,
	type User,
	type YswsSubmission
} from '../db/schema';
import { makeId } from '../crypto';
import {
	createRecord,
	deleteRecord,
	getRecord,
	isRecordId,
	programAirtable,
	updateRecord
} from '../integrations/airtable';
import { findUnifiedDuplicates, normalizeLink } from '../integrations/unified';
import { getEventConfig } from './config';
import { ageOn } from './eligibility';
import { isMovingImage, isVideoLink, nameProblems } from './ship-checks';

export type Validation = { valid: boolean; errors: string[]; warnings: string[] };
export type Payload = { fields: Record<string, unknown>; validation: Validation };

/** Hours shown to one decimal can round a little below the logged time; that is not a cut. */
export const DEFLATION_SLACK_MINUTES = 3;

const hoursOf = (minutes: number) => Math.round((minutes / 60) * 100) / 100;

/** What one approved ship of a project counts for: re-ships only count their new work. */
export type ShipFacts = {
	ship: number;
	minutes: number;
	loggedSeconds: number;
	earlierMinutes: number;
	windowStart: Date | null;
};

/**
 * The current ship's numbers, worked out from the project as it stands, before the ship's own
 * approval is credited. A first ship counts everything since the event started.
 */
export function currentShipFacts(project: Project): ShipFacts {
	const update = project.ship > 1;
	const earlierMinutes = update ? project.bankedMinutes : 0;
	return {
		ship: project.ship,
		minutes: Math.max(0, project.approvedMinutes - earlierMinutes),
		loggedSeconds: Math.max(0, project.secondsLogged - (update ? project.creditedSeconds : 0)),
		earlierMinutes,
		windowStart: update ? project.creditedAt : null
	};
}

function factsOf(sub: YswsSubmission, project: Project): ShipFacts {
	if (sub.minutes === null) return currentShipFacts(project);
	return {
		ship: sub.ship,
		minutes: sub.minutes,
		loggedSeconds: sub.loggedSeconds ?? project.secondsLogged,
		earlierMinutes: sub.earlierMinutes,
		windowStart: sub.windowStart
	};
}

function githubUsername(repoUrl: string, fallback: string | null) {
	try {
		const u = new URL(repoUrl);
		if (u.hostname.replace(/^www\./, '') === 'github.com') {
			const owner = u.pathname.split('/').filter(Boolean)[0];
			if (owner) return owner;
		}
	} catch {
		/* not a URL */
	}
	return fallback;
}

export function absoluteUrl(url: string) {
	if (!url) return '';
	return url.startsWith('/') ? `${PUBLIC_URL}${url}` : url;
}

/**
 * Builds the Airtable record for an approved project and says whether it may be sent.
 * Nothing is ever invented: missing data is reported as an error, not filled in.
 */
export function buildPayload(
	project: Project,
	maker: User | null,
	opts: {
		startDate: string;
		otherProjects: Pick<Project, 'id' | 'repoUrl'>[];
		facts?: ShipFacts;
	}
): Payload {
	const errors: string[] = [];
	const warnings: string[] = [];
	const facts = opts.facts ?? currentShipFacts(project);
	const isUpdate = facts.ship > 1;
	const hours = hoursOf(facts.minutes);
	const address = maker?.address ?? null;
	const firstName = maker?.firstName ?? '';
	const lastName = maker?.lastName ?? '';
	const screenshot = absoluteUrl(project.screenshotUrl);
	const endDate = (project.decidedAt ?? project.submittedAt ?? new Date())
		.toISOString()
		.slice(0, 10);
	const fromDate =
		isUpdate && facts.windowStart ? facts.windowStart.toISOString().slice(0, 10) : '';
	const dateRange = `${fromDate || opts.startDate} to ${endDate}`;
	const tags = project.hackatimeProjects.join(', ');

	if (!maker) errors.push('The maker no longer has an account');
	if (!maker?.email) errors.push('Missing email address');
	const nameNote = maker?.nameNote?.trim() ?? '';
	if (maker) errors.push(...nameProblems(firstName, lastName, nameNote));
	if (!maker?.birthday) errors.push('Missing birthday');
	if (!address?.line1) errors.push('Missing street address');
	if (!address?.city) errors.push('Missing city');
	if (!address?.state) errors.push('Missing state / province');
	if (!address?.postalCode) errors.push('Missing ZIP / postal code');
	if (!address?.country) errors.push('Missing country');
	if (!project.description) errors.push('Missing description');
	if (!project.repoUrl) errors.push('Missing code URL');
	if (!project.demoUrl) errors.push('Missing playable URL');
	else if (project.track !== 'hardware' && isVideoLink(project.demoUrl))
		errors.push('The playable URL is a video, not something people can try');
	if (isMovingImage(screenshot)) errors.push('The screenshot is a GIF or video, not a still image');
	if (!screenshot || screenshot.includes('localhost') || screenshot.includes('127.0.0.1')) {
		errors.push('Missing a public screenshot');
	}
	if (!tags) errors.push('No Hackatime projects attached');
	if (hours <= 0) errors.push('Approved hours must be more than 0');
	if (maker && !maker.yswsEligible) {
		errors.push(
			maker.verificationStatus === 'verified_but_over_18'
				? 'Maker is over 18 according to Hack Club Auth'
				: 'Maker is not verified as YSWS-eligible in Hack Club Auth'
		);
	}
	if (maker?.hackatimeBannedAt) errors.push('Maker is flagged on Hackatime');
	const age = ageOn(maker?.birthday);
	if (age !== null && age < 13) errors.push(`Maker age (${age}) is below 13`);
	if (age !== null && age > 18) errors.push(`Maker age (${age}) is above 18`);

	const repo = normalizeLink(project.repoUrl);
	const shared =
		Boolean(repo) &&
		opts.otherProjects.some((p) => p.id !== project.id && normalizeLink(p.repoUrl) === repo);
	if (shared && !project.duplicateJustification) {
		errors.push(
			'Code URL is also used by another Tailon project and there is no duplicate justification'
		);
	}

	const fields: Record<string, unknown> = {};
	const set = (key: string, value: unknown) => {
		if (value !== null && value !== undefined && value !== '') fields[key] = value;
	};
	set('First Name', firstName);
	set('Last Name', lastName);
	set('Email', maker?.email);
	set('Birthday', maker?.birthday?.slice(0, 10));
	set('Address (Line 1)', address?.line1);
	set('Address (Line 2)', address?.line2);
	set('City', address?.city);
	set('State / Province', address?.state);
	set('ZIP / Postal Code', address?.postalCode);
	set('Country', address?.country);
	set('Code URL', project.repoUrl);
	set('Playable URL', project.demoUrl);
	if (screenshot.startsWith('https://')) fields['Screenshot'] = [{ url: screenshot }];
	set('Description', project.description);
	set('GitHub Username', githubUsername(project.repoUrl, maker?.hackatimeGithub ?? null));
	const review = project.reviewJustification;
	const viaAri = review?.source === 'ari';
	const reviewedIn = viaAri ? 'Ari' : 'Tailon';
	const loggedMinutes = Math.round(facts.loggedSeconds / 60);
	const logged = hoursOf(loggedMinutes);
	const hackatimeRanges = review?.hackatimeProjects || (tags ? `${tags} (${dateRange})` : '');
	const features = review?.technicalFeatures || project.description;
	// Ari counts time over its own window, so only its reviewer knows whether hours were cut: use
	// its deflation reason as written (as 3am does). An admin review here compares with the
	// logged time and must give a reason for a cut (as tty does).
	const deflated = facts.minutes < loggedMinutes - DEFLATION_SLACK_MINUTES;
	const deflation = viaAri
		? (review?.deflationReason ?? '')
		: deflated
			? [`Deflated from ${logged} hours to ${hours} hours.`, review?.deflationReason ?? '']
					.filter(Boolean)
					.join(' ')
			: '';

	// A re-ship is its own record with only the new hours, marked so it isn't taken for a
	// duplicate of the earlier record for the same code (as Macondo does).
	const earlier = hoursOf(facts.earlierMinutes);
	const updateNote = isUpdate
		? `Update ship ${facts.ship} of this project. Earlier ships were approved for ${earlier}h and have their own record; this record only counts the ${hours}h of new work since ${fromDate || 'the last approval'}.`
		: '';
	const approvedFor = isUpdate
		? `Approved in ${reviewedIn} for ${hours}h of new work (update ship ${facts.ship}).`
		: `Approved in ${reviewedIn} for ${hours}h.`;

	// This field replaces the combined justification in Unified, so it carries everything the
	// separate Justification fields say.
	const hackatimeId = maker?.hackatimeId || (viaAri ? review?.hackatimeUserId : '') || '';
	const duplicateNote = project.duplicateJustification.trim();

	set('Optional - Override Hours Spent', hours);
	set(
		'Optional - Override Hours Spent Justification',
		[
			isUpdate
				? `[UPDATE SHIP - NOT A DUPLICATE]\n${updateNote}${project.updateDescription ? `\nWhat's new: ${project.updateDescription}` : ''}`
				: '',
			`[HACKATIME]\nProjects: ${hackatimeRanges || 'none'}\nDates: ${dateRange}\nLogged: ${logged}h${hackatimeId ? `\nHackatime ID: ${hackatimeId}` : ''}`,
			review?.lapseLinks ? `[LAPSE]\n${review.lapseLinks}` : '',
			`[PROJECT]\n${features}`,
			`[REVIEW]\n${approvedFor}`,
			deflation ? `[DEFLATION]\n${deflation}` : '',
			nameNote ? `[NAME]\n${nameNote}` : '',
			duplicateNote ? `[DUPLICATE]\n${duplicateNote}` : ''
		]
			.filter(Boolean)
			.join('\n\n')
	);
	set('Justification - Hackatime Project Name(s) + Date Range(s)', hackatimeRanges);
	set('Justification - Submitter Hackatime ID', hackatimeId);
	set('Justification - Lapse Links, comma-separated', review?.lapseLinks);
	set('Justification - Specific Technical Features', features);
	set('Justification - Deflation Justification', deflation);
	set('Justification - Additional Justification', approvedFor);
	set(
		'Optional - Override Duplicate Justification',
		[updateNote, project.duplicateJustification].filter(Boolean).join('\n\n')
	);

	return { fields, validation: { valid: errors.length === 0, errors, warnings } };
}

async function payloadFor(exec: Executor, project: Project, facts?: ShipFacts) {
	const [maker] = await exec.select().from(users).where(eq(users.id, project.userId));
	const others = await exec
		.select({ id: projects.id, repoUrl: projects.repoUrl })
		.from(projects)
		.where(inArray(projects.status, ['submitted', 'approved']));
	const { startDate } = await getEventConfig(exec);
	return buildPayload(project, maker ?? null, { startDate, otherProjects: others, facts });
}

/**
 * Another program already paid for these links, and nobody has said why this isn't the same
 * work twice. Hack Club's submission script turns such a record away, so it is caught at
 * approval, while the reviewer can still write the justification and cut the hours. A check
 * that couldn't run doesn't hold anything up: Hack Club's script checks again.
 */
async function unifiedDuplicateProblem(project: Project) {
	if (project.duplicateJustification.trim()) return null;
	const check = await findUnifiedDuplicates({
		codeUrl: project.repoUrl,
		playableUrl: project.demoUrl
	});
	if (check.status !== 'found') return null;
	const programs = [...new Set(check.matches.map((m) => m.program))].join(', ');
	return `Its links are already in Unified YSWS from ${programs} and there is no duplicate justification`;
}

/** What would keep this ship out of Airtable if it were approved now for `minutes`. */
export async function approvalProblems(project: Project, minutes: number) {
	const [payload, duplicate] = await Promise.all([
		payloadFor(db, project, { ...currentShipFacts(project), minutes }),
		unifiedDuplicateProblem(project)
	]);
	return duplicate ? [...payload.validation.errors, duplicate] : payload.validation.errors;
}

/** Makes sure an approved ship has a submission row, queued for sending. */
export async function queueSubmission(
	exec: Executor,
	projectId: string,
	facts: ShipFacts & Pick<YswsSubmission, 'earlierPaws' | 'awardedPaws' | 'pawsMultiplier'>
) {
	const values = {
		earlierPaws: facts.earlierPaws,
		awardedPaws: facts.awardedPaws,
		pawsMultiplier: facts.pawsMultiplier,
		minutes: facts.minutes,
		loggedSeconds: facts.loggedSeconds,
		earlierMinutes: facts.earlierMinutes,
		windowStart: facts.windowStart
	};
	const [row] = await exec
		.insert(yswsSubmissions)
		.values({ id: makeId('sub'), projectId, ship: facts.ship, state: 'queued', ...values })
		.onConflictDoUpdate({
			target: [yswsSubmissions.projectId, yswsSubmissions.ship],
			set: { state: 'queued', error: null, ...values }
		})
		.returning();
	return row!;
}

/** The record for one ship of a project, if it was ever approved. */
export async function submissionFor(projectId: string, ship: number, exec: Executor = db) {
	const [row] = await exec
		.select()
		.from(yswsSubmissions)
		.where(and(eq(yswsSubmissions.projectId, projectId), eq(yswsSubmissions.ship, ship)));
	return row ?? null;
}

type Outcome = { ok: boolean; state: YswsSubmission['state']; error: string | null };

/**
 * Sends (or updates) one approved project in Airtable. The submission row stays locked
 * for the whole call, so an approval and a manual push can't both create a record.
 */
export async function pushSubmission(submissionId: string): Promise<Outcome> {
	return db.transaction(async (tx) => {
		const [sub] = await tx
			.select()
			.from(yswsSubmissions)
			.where(eq(yswsSubmissions.id, submissionId))
			.for('update');
		if (!sub)
			return { ok: false, state: 'error' as const, error: 'No submission for this project.' };
		const [project] = await tx.select().from(projects).where(eq(projects.id, sub.projectId));

		const save = async (patch: Partial<YswsSubmission>): Promise<Outcome> => {
			const [row] = await tx
				.update(yswsSubmissions)
				.set({ ...patch, lastAttemptAt: new Date() })
				.where(eq(yswsSubmissions.id, sub.id))
				.returning();
			return { ok: !row!.error, state: row!.state, error: row!.error };
		};

		// An earlier ship stays approved while a later one is being reviewed.
		if (!project || (project.status !== 'approved' && sub.ship >= project.ship)) {
			return save({ state: 'error', error: 'Only approved projects are sent to Airtable.' });
		}
		const facts = factsOf(sub, project);
		if (sub.yswsRecordId) {
			if (sub.pushedMinutes !== null && sub.pushedMinutes !== facts.minutes) {
				return save({
					state: 'needs_manual_fix',
					error: `Approved hours changed from ${hoursOf(sub.pushedMinutes)} to ${hoursOf(facts.minutes)} after it reached Unified YSWS (${sub.yswsRecordId}). Fix it there by hand.`
				});
			}
			return save({ state: 'unified_synced', error: null });
		}

		const payload = await payloadFor(tx, project, facts);
		if (!payload.validation.valid) {
			return save({
				state: 'blocked',
				payload,
				error: `Not sent to Airtable: ${payload.validation.errors.join('; ')}.`
			});
		}
		const cfg = programAirtable();
		if (!cfg) return save({ state: 'error', payload, error: 'Airtable is not configured.' });
		if (STAGING)
			return save({
				state: 'error',
				payload,
				error: 'Staging copy: Airtable writes are turned off.'
			});

		const attempts = sub.attempts + 1;
		const result = isRecordId(sub.recordId)
			? await updateRecord(cfg, sub.recordId, payload.fields)
			: await createRecord(cfg, payload.fields);
		if (!result.ok) {
			return save({
				state: 'error',
				payload,
				attempts,
				error: result.missing
					? 'The Airtable record was deleted in Airtable. Push again to create a new one.'
					: result.error,
				...(result.missing ? { recordId: null, pushedMinutes: null } : {})
			});
		}
		return save({
			state: 'sent',
			payload,
			attempts,
			error: null,
			recordId: result.id,
			airtableTable: cfg.table,
			pushedMinutes: facts.minutes,
			sentAt: new Date()
		});
	});
}

/**
 * The project is no longer approved, so its hours must leave Airtable. Records that already
 * reached Unified YSWS can't be pulled back automatically and are flagged for a human.
 */
export async function revokeSubmission(projectId: string, ship: number): Promise<Outcome | null> {
	return db.transaction(async (tx) => {
		const [sub] = await tx
			.select()
			.from(yswsSubmissions)
			.where(and(eq(yswsSubmissions.projectId, projectId), eq(yswsSubmissions.ship, ship)))
			.for('update');
		if (!sub || sub.state === 'revoked') return null;
		const save = async (patch: Partial<YswsSubmission>): Promise<Outcome> => {
			const [row] = await tx
				.update(yswsSubmissions)
				.set({ ...patch, lastAttemptAt: new Date() })
				.where(eq(yswsSubmissions.id, sub.id))
				.returning();
			return { ok: !row!.error, state: row!.state, error: row!.error };
		};
		if (sub.yswsRecordId) {
			return save({
				state: 'needs_manual_fix',
				error: `No longer approved, but it already reached Unified YSWS (${sub.yswsRecordId}). Remove it there by hand.`
			});
		}
		if (isRecordId(sub.recordId)) {
			const cfg = programAirtable();
			if (!cfg)
				return save({
					state: 'error',
					error:
						'No longer approved, but Airtable is not configured, so its record was not removed.'
				});
			if (STAGING)
				return save({ state: 'error', error: 'Staging copy: Airtable writes are turned off.' });
			const result = await deleteRecord(cfg, sub.recordId);
			if (!result.ok)
				return save({
					state: 'error',
					error: `No longer approved, but its Airtable record could not be removed: ${result.error}`
				});
		}
		return save({
			state: 'revoked',
			error: null,
			recordId: null,
			pushedMinutes: null,
			revokedAt: new Date()
		});
	});
}

/** Reads back what the Unified YSWS automation wrote on each sent record. */
export async function syncSubmissionsFromAirtable() {
	const cfg = programAirtable();
	if (!cfg) return 0;
	const sent = await db
		.select()
		.from(yswsSubmissions)
		.where(inArray(yswsSubmissions.state, ['sent', 'unified_synced', 'error']));
	let changed = 0;
	for (const sub of sent) {
		if (!isRecordId(sub.recordId)) continue;
		const fields = await getRecord(
			{ ...cfg, table: sub.airtableTable ?? cfg.table },
			sub.recordId
		).catch(() => null);
		if (!fields) continue;
		const yswsId =
			typeof fields['Automation - YSWS Record ID'] === 'string'
				? fields['Automation - YSWS Record ID']
				: null;
		const automationError =
			typeof fields['Automation - Error'] === 'string' ? fields['Automation - Error'] : null;
		const firstSubmitted =
			typeof fields['Automation - First Submitted At'] === 'string'
				? new Date(fields['Automation - First Submitted At'])
				: null;
		await db
			.update(yswsSubmissions)
			.set({
				yswsRecordId: yswsId ?? sub.yswsRecordId,
				state: automationError ? 'error' : yswsId ? 'unified_synced' : sub.state,
				error: automationError ?? (yswsId ? null : sub.error),
				firstSubmittedAt:
					firstSubmitted && !Number.isNaN(firstSubmitted.getTime())
						? firstSubmitted
						: sub.firstSubmittedAt,
				unifiedSubmitting:
					fields['Automation - Submit to Unified YSWS'] === undefined
						? sub.unifiedSubmitting
						: Boolean(fields['Automation - Submit to Unified YSWS'])
			})
			.where(eq(yswsSubmissions.id, sub.id));
		changed++;
	}
	return changed;
}

export async function listSubmissions() {
	return db
		.select({ submission: yswsSubmissions, project: projects, maker: users })
		.from(yswsSubmissions)
		.innerJoin(projects, eq(projects.id, yswsSubmissions.projectId))
		.leftJoin(users, eq(users.id, projects.userId))
		.orderBy(desc(yswsSubmissions.updatedAt));
}

/** Preview of what would be sent right now, for the review screen. */
export async function previewPayload(projectId: string) {
	const [project] = await db.select().from(projects).where(eq(projects.id, projectId));
	if (!project) return null;
	// Once this ship was approved, show what its record holds; before that, what it would be.
	const sub = await submissionFor(project.id, project.ship);
	return payloadFor(
		db,
		project,
		sub && sub.state !== 'revoked' ? factsOf(sub, project) : undefined
	);
}
