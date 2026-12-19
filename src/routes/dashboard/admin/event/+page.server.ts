import { error, fail } from '@sveltejs/kit';
import { z } from 'zod';
import { getEventConfig, updateEventConfig } from '#lib/server/services/config.ts';
import { checkbox, firstIssue, formToObject, text } from '#lib/server/validation.ts';
import {
	AUDIENCES,
	ReminderError,
	audienceCounts,
	recentReminders,
	reminderInput,
	sendReminder
} from '#lib/server/services/slack-bot.ts';
import { slackReady, isChannelId } from '#lib/server/integrations/slack.ts';
import { FEATURES, READ_ONLY_PAUSES, featureSet, type Feature } from '#lib/features.ts';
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
			announcement: c.announcement,
			readOnly: c.readOnly,
			features: featureSet(c.features),
			slackReviewChannel: c.slackReviewChannel,
			slackMakersChannel: c.slackMakersChannel,
			slackLinkedChannels: c.slackLinkedChannels,
			slackBulletinChannel: c.slackBulletinChannel
		},
		slack: {
			ready: slackReady(),
			audiences: AUDIENCES,
			counts: await audienceCounts(),
			recent: (await recentReminders()).map((r) => ({
				...r,
				createdAt: r.createdAt.toISOString(),
				finishedAt: r.finishedAt?.toISOString() ?? null
			}))
		}
	};
};

const isoDate = (label: string) =>
	z
		.string({ message: `${label} is required.` })
		.trim()
		.regex(/^\d{4}-\d{2}-\d{2}$/, `${label} must be a date (YYYY-MM-DD).`)
		.refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), `${label} is not a real date.`);

const channel = (label: string) =>
	z
		.string()
		.optional()
		.transform((v) => (v ?? '').trim().toUpperCase())
		.refine(
			(v) => v === '' || isChannelId(v),
			`${label} must be a Slack channel ID, like C0123ABCDEF (in Slack: channel details, at the bottom).`
		);

const eventInput = z
	.object({
		eventName: text(100).refine((v) => v.length > 0, 'Give the event a name.'),
		startDate: isoDate('Start date'),
		endDate: isoDate('Submission deadline'),
		multiplier: z.coerce
			.number({ message: 'The multiplier must be a number.' })
			.gt(0, 'The multiplier must be more than 0.')
			.max(100, 'The multiplier is too large.'),
		submissionsOpen: checkbox,
		resubmissionsOpen: checkbox,
		readOnly: checkbox,
		slackReviewChannel: channel('The review channel'),
		slackMakersChannel: channel('The makers channel'),
		slackBulletinChannel: channel('The announcements channel'),
		slackLinkedChannels: z
			.string()
			.optional()
			.transform((v) =>
				(v ?? '')
					.split(/[\s,]+/)
					.map((id) => id.trim().toUpperCase())
					.filter(Boolean)
			)
			.refine(
				(ids) => ids.every(isChannelId),
				'Linked channels must be Slack channel IDs, like C0123ABCDEF, separated by commas.'
			)
			.transform((ids) => [...new Set(ids)].join(', ')),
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
		const form = formToObject(await request.formData());
		const parsed = eventInput.safeParse(form);
		if (!parsed.success) return fail(400, { message: firstIssue(parsed.error) });
		// Unticked checkboxes aren't sent, so every feature is set from the form, on or off.
		const features = Object.fromEntries(
			(Object.keys(FEATURES) as Feature[]).map((f) => [f, form[`feature_${f}`] === 'on'])
		);
		// Read-only mode greys out submissions and some features (unticked, so not sent). Keep their
		// saved settings, so turning read-only off later brings them back as they were.
		if (parsed.data.readOnly) {
			const stored = await getEventConfig();
			const storedFeatures = featureSet(stored.features);
			parsed.data.submissionsOpen = stored.submissionsOpen;
			parsed.data.resubmissionsOpen = stored.resubmissionsOpen;
			for (const f of READ_ONLY_PAUSES) features[f] = storedFeatures[f];
		}
		await updateEventConfig({ ...parsed.data, features });
		return { saved: true };
	},
	remind: async ({ request, locals }) => {
		if (!locals.isAdmin || !locals.user) error(404, 'Not found');
		const parsed = reminderInput.safeParse(formToObject(await request.formData()));
		if (!parsed.success) return fail(400, { remindError: firstIssue(parsed.error) });
		try {
			const sent = await sendReminder(parsed.data, locals.user.id);
			return { reminded: sent.recipients };
		} catch (err) {
			if (err instanceof ReminderError) return fail(400, { remindError: err.message });
			throw err;
		}
	}
};
