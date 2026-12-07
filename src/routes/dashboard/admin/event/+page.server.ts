import { error, fail } from '@sveltejs/kit';
import { z } from 'zod';
import { getEventConfig, updateEventConfig } from '#lib/server/services/config.ts';
import { checkbox, firstIssue, formToObject, text } from '#lib/server/validation.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.isAdmin) error(404, 'Not found');
	const c = await getEventConfig();
	return {
		config: {
			eventName: c.eventName,
			submissionsOpen: c.submissionsOpen,
			resubmissionsOpen: c.resubmissionsOpen,
			startDate: c.startDate,
			endDate: c.endDate,
			multiplier: c.multiplier,
			maxPawsCap: c.maxPawsCap,
			announcement: c.announcement
		}
	};
};

const isoDate = (label: string) =>
	z
		.string({ message: `${label} is required.` })
		.trim()
		.regex(/^\d{4}-\d{2}-\d{2}$/, `${label} must be a date (YYYY-MM-DD).`)
		.refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), `${label} is not a real date.`);

const eventInput = z
	.object({
		eventName: text(100).refine((v) => v.length > 0, 'Give the event a name.'),
		startDate: isoDate('Start date'),
		endDate: isoDate('Submission deadline'),
		multiplier: z.coerce
			.number({ message: 'The multiplier must be a number.' })
			.gt(0, 'The multiplier must be more than 0.')
			.max(100, 'The multiplier is too large.'),
		maxPawsCap: z.coerce
			.number({ message: 'The cap must be a number.' })
			.int('The cap must be a whole number.')
			.gt(0, 'The cap must be more than 0.')
			.max(1_000_000, 'The cap is too large.'),
		submissionsOpen: checkbox,
		resubmissionsOpen: checkbox,
		announcement: z
			.string()
			.optional()
			.transform((v) => (v ?? '').trim())
			.refine((v) => v.length <= 500, 'Keep the announcement under 500 characters.')
	})
	.refine((v) => v.endDate >= v.startDate, {
		message: 'The deadline must be on or after the start date.',
		path: ['endDate']
	});

export const actions: Actions = {
	save: async ({ request, locals }) => {
		if (!locals.isAdmin) error(404, 'Not found');
		const parsed = eventInput.safeParse(formToObject(await request.formData()));
		if (!parsed.success) return fail(400, { message: firstIssue(parsed.error) });
		await updateEventConfig(parsed.data);
		return { saved: true };
	}
};
