import { desc, eq, inArray } from 'drizzle-orm';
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
import { normalizeLink } from '../integrations/unified';
import { getEventConfig } from './config';
import { ageOn } from './eligibility';

export type Validation = { valid: boolean; errors: string[] };
export type Payload = { fields: Record<string, unknown>; validation: Validation };

/** Hours shown to one decimal can round a little below the logged time; that is not a cut. */
export const DEFLATION_SLACK_MINUTES = 3;

const hoursOf = (minutes: number) => Math.round((minutes / 60) * 100) / 100;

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
	opts: { startDate: string; otherProjects: Pick<Project, 'id' | 'repoUrl'>[] }
): Payload {
	const errors: string[] = [];
	const hours = hoursOf(project.approvedMinutes);
	const address = maker?.address ?? null;
	const firstName = maker?.firstName ?? '';
	const lastName = maker?.lastName ?? '';
	const screenshot = absoluteUrl(project.screenshotUrl);
	const endDate = (project.decidedAt ?? project.submittedAt ?? new Date())
		.toISOString()
		.slice(0, 10);
	const dateRange = `${opts.startDate} to ${endDate}`;
	const tags = project.hackatimeProjects.join(', ');

	if (!maker) errors.push('The maker no longer has an account');
	if (!maker?.email) errors.push('Missing email address');
	if (!firstName || !lastName) errors.push('Missing first or last name');
	if (!maker?.birthday) errors.push('Missing birthday');
	if (!address?.line1) errors.push('Missing street address');
	if (!address?.city) errors.push('Missing city');
	if (!address?.state) errors.push('Missing state / province');
	if (!address?.postalCode) errors.push('Missing ZIP / postal code');
	if (!address?.country) errors.push('Missing country');
	if (!project.description) errors.push('Missing description');
	if (!project.repoUrl) errors.push('Missing code URL');
	if (!project.demoUrl) errors.push('Missing playable URL');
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
			'Code URL is also used by another Pawgrammed project and there is no duplicate justification'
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
	const reviewedIn = viaAri ? 'Ari' : 'Pawgrammed';
	const logged = hoursOf(Math.round(project.secondsLogged / 60));
	const hackatimeRanges = review?.hackatimeProjects || (tags ? `${tags} (${dateRange})` : '');
	const features = review?.technicalFeatures || project.description;
	// Ari counts time over its own window, so only its reviewer knows whether hours were cut: use
	// its deflation reason as written (as 3am does). An admin review here compares with the
	// logged time and must give a reason for a cut (as tty does).
	const deflated =
		project.approvedMinutes < Math.round(project.secondsLogged / 60) - DEFLATION_SLACK_MINUTES;
	const deflation = viaAri
		? (review?.deflationReason ?? '')
		: deflated
			? [`Deflated from ${logged} hours to ${hours} hours.`, review?.deflationReason ?? '']
					.filter(Boolean)
					.join(' ')
			: '';

	set('Optional - Override Hours Spent', hours);
	set(
		'Optional - Override Hours Spent Justification',
		[
			`[HACKATIME]\nProjects: ${hackatimeRanges || 'none'}\nDates: ${dateRange}\nLogged: ${logged}h`,
			review?.lapseLinks ? `[LAPSE]\n${review.lapseLinks}` : '',
			`[PROJECT]\n${features}`,
			`[REVIEW]\nApproved in ${reviewedIn} for ${hours}h.`,
			deflation ? `[DEFLATION]\n${deflation}` : ''
		]
			.filter(Boolean)
			.join('\n\n')
	);
	set('Justification - Hackatime Project Name(s) + Date Range(s)', hackatimeRanges);
	set(
		'Justification - Submitter Hackatime ID',
		maker?.hackatimeId || (viaAri ? review?.hackatimeUserId : '')
	);
	set('Justification - Lapse Links, comma-separated', review?.lapseLinks);
	set('Justification - Specific Technical Features', features);
	set('Justification - Deflation Justification', deflation);
	set('Justification - Additional Justification', `Approved in ${reviewedIn} for ${hours}h.`);
	set('Optional - Override Duplicate Justification', project.duplicateJustification);

	return { fields, validation: { valid: errors.length === 0, errors } };
}

async function payloadFor(exec: Executor, project: Project) {
	const [maker] = await exec.select().from(users).where(eq(users.id, project.userId));
	const others = await exec
		.select({ id: projects.id, repoUrl: projects.repoUrl })
		.from(projects)
		.where(inArray(projects.status, ['submitted', 'approved']));
	const { startDate } = await getEventConfig(exec);
	return buildPayload(project, maker ?? null, { startDate, otherProjects: others });
}

/** Makes sure an approved project has a submission row, queued for sending. */
export async function queueSubmission(exec: Executor, projectId: string) {
	const [row] = await exec
		.insert(yswsSubmissions)
		.values({ id: makeId('sub'), projectId, state: 'queued' })
		.onConflictDoUpdate({
			target: yswsSubmissions.projectId,
			set: { state: 'queued', error: null }
		})
		.returning();
	return row!;
}

type Outcome = { ok: boolean; state: YswsSubmission['state']; error: string | null };

/**
 * Sends (or updates) one approved project in Airtable. The submission row stays locked
 * for the whole call, so an approval and a manual push can't both create a record.
 */
export async function pushSubmission(projectId: string): Promise<Outcome> {
	return db.transaction(async (tx) => {
		const [sub] = await tx
			.select()
			.from(yswsSubmissions)
			.where(eq(yswsSubmissions.projectId, projectId))
			.for('update');
		const [project] = await tx.select().from(projects).where(eq(projects.id, projectId));
		if (!sub)
			return { ok: false, state: 'error' as const, error: 'No submission for this project.' };

		const save = async (patch: Partial<YswsSubmission>): Promise<Outcome> => {
			const [row] = await tx
				.update(yswsSubmissions)
				.set({ ...patch, lastAttemptAt: new Date() })
				.where(eq(yswsSubmissions.id, sub.id))
				.returning();
			return { ok: !row!.error, state: row!.state, error: row!.error };
		};

		if (!project || project.status !== 'approved') {
			return save({ state: 'error', error: 'Only approved projects are sent to Airtable.' });
		}
		if (sub.yswsRecordId) {
			if (sub.pushedMinutes !== null && sub.pushedMinutes !== project.approvedMinutes) {
				return save({
					state: 'needs_manual_fix',
					error: `Approved hours changed from ${hoursOf(sub.pushedMinutes)} to ${hoursOf(project.approvedMinutes)} after it reached Unified YSWS (${sub.yswsRecordId}). Fix it there by hand.`
				});
			}
			return save({ state: 'unified_synced', error: null });
		}

		const payload = await payloadFor(tx, project);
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
			pushedMinutes: project.approvedMinutes,
			sentAt: new Date()
		});
	});
}

/**
 * The project is no longer approved, so its hours must leave Airtable. Records that already
 * reached Unified YSWS can't be pulled back automatically and are flagged for a human.
 */
export async function revokeSubmission(projectId: string): Promise<Outcome | null> {
	return db.transaction(async (tx) => {
		const [sub] = await tx
			.select()
			.from(yswsSubmissions)
			.where(eq(yswsSubmissions.projectId, projectId))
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
	return project ? payloadFor(db, project) : null;
}
