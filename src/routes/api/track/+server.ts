import { z } from 'zod';
import { recordIdeaRoll, recordVisit } from '#lib/server/services/event-info.ts';
import { ideaFromKey } from '#lib/ideas.ts';
import { MAX_VISIT_SECONDS, TRACKED_PAGES } from '#lib/tracking.ts';
import type { RequestHandler } from './$types';

const report = z.discriminatedUnion('kind', [
	z.object({
		kind: z.literal('visit'),
		id: z.string().min(8).max(64),
		route: z.string().refine((r) => r in TRACKED_PAGES),
		seconds: z.number().int().min(0)
	}),
	z.object({ kind: z.literal('idea_rolled'), detail: z.string().max(100) })
]);

// The site's own pages post here (lib/analytics.ts). It always answers 204: there is nothing a
// page could do about a refused report. Admins aren't counted, so testing doesn't skew the numbers.
export const POST: RequestHandler = async ({ request, locals }) => {
	const done = new Response(null, { status: 204 });
	if (locals.isAdmin) return done;
	let parsed;
	try {
		parsed = report.safeParse(JSON.parse((await request.text()).slice(0, 2000)));
	} catch {
		return done;
	}
	if (!parsed.success) return done;
	const userId = locals.user?.id ?? null;
	try {
		if (parsed.data.kind === 'visit') {
			await recordVisit({
				visitId: parsed.data.id,
				route: parsed.data.route,
				seconds: Math.min(parsed.data.seconds, MAX_VISIT_SECONDS),
				userId
			});
		} else if (userId && ideaFromKey(parsed.data.detail)) {
			await recordIdeaRoll(parsed.data.detail, userId);
		}
	} catch (err) {
		console.error('track failed:', (err as Error).message);
	}
	return done;
};
