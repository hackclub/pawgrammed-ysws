import { error, fail } from '@sveltejs/kit';
import { z } from 'zod';
import { programAirtable } from '#lib/server/integrations/airtable.ts';
import { unifiedConfigured } from '#lib/server/integrations/unified.ts';
import {
	listSubmissions,
	pushSubmission,
	syncSubmissionsFromAirtable,
	type Validation
} from '#lib/server/services/submissions.ts';
import { formToObject } from '#lib/server/validation.ts';
import type { Actions, PageServerLoad } from './$types';

const STATES = [
	'queued',
	'blocked',
	'sent',
	'unified_synced',
	'error',
	'needs_manual_fix',
	'revoked'
] as const;

function validationOf(payload: unknown): Validation | null {
	const v = (payload as { validation?: Validation } | null)?.validation;
	return v && typeof v.valid === 'boolean' && Array.isArray(v.errors) ? v : null;
}

export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.isAdmin) error(404, 'Not found');
	const rows = await listSubmissions();
	const submissions = rows.map(({ submission: s, project, maker }) => ({
		id: s.id,
		projectId: project.id,
		projectTitle: project.title,
		makerName: maker?.name || maker?.email || 'Deleted account',
		makerEmail: maker?.email ?? '',
		state: s.state,
		error: s.error,
		recordId: s.recordId,
		yswsRecordId: s.yswsRecordId,
		ship: s.ship,
		// This record's own hours: a re-ship only counts its new work.
		approvedHours: Math.round(((s.minutes ?? project.approvedMinutes) / 60) * 100) / 100,
		pushedHours: s.pushedMinutes === null ? null : Math.round((s.pushedMinutes / 60) * 100) / 100,
		attempts: s.attempts,
		validation: validationOf(s.payload),
		lastAttemptAt: s.lastAttemptAt?.toISOString() ?? null,
		sentAt: s.sentAt?.toISOString() ?? null
	}));
	const counts = Object.fromEntries(STATES.map((st) => [st, 0])) as Record<
		(typeof STATES)[number],
		number
	>;
	for (const s of submissions) counts[s.state]++;
	return {
		submissions,
		counts,
		airtableConfigured: Boolean(programAirtable()),
		unifiedConfigured: unifiedConfigured()
	};
};

const PENDING = new Set(['queued', 'error', 'blocked']);

export const actions: Actions = {
	push: async ({ request, locals }) => {
		if (!locals.isAdmin) error(404, 'Not found');
		const parsed = z
			.object({ submissionId: z.string().min(1).max(100) })
			.safeParse(formToObject(await request.formData()));
		if (!parsed.success) return fail(400, { message: 'Pick a project to send.' });
		const outcome = await pushSubmission(parsed.data.submissionId);
		return {
			message: outcome.ok
				? `Sent to Tailon Airtable: now ${outcome.state.replace(/_/g, ' ')}.`
				: `Not sent (${outcome.state.replace(/_/g, ' ')}): ${outcome.error ?? 'unknown error'}`,
			ok: outcome.ok
		};
	},

	pushAll: async ({ locals }) => {
		if (!locals.isAdmin) error(404, 'Not found');
		const rows = await listSubmissions();
		const pending = rows.filter((r) => PENDING.has(r.submission.state));
		let ok = 0;
		let failed = 0;
		// One at a time: each push holds a row lock and talks to Airtable.
		for (const r of pending) {
			const outcome = await pushSubmission(r.submission.id);
			if (outcome.ok) ok++;
			else failed++;
		}
		return {
			message: pending.length
				? `Tried ${pending.length}: ${ok} sent to Tailon Airtable, ${failed} still failing.`
				: 'Nothing pending to send.',
			ok: failed === 0
		};
	},

	sync: async ({ locals }) => {
		if (!locals.isAdmin) error(404, 'Not found');
		if (!programAirtable()) return fail(400, { message: 'Airtable is not configured.' });
		const changed = await syncSubmissionsFromAirtable();
		return {
			message: `Read back ${changed} Tailon Airtable record${changed === 1 ? '' : 's'} from Airtable.`,
			ok: true
		};
	}
};
