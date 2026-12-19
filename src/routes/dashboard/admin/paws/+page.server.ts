import { error, fail } from '@sveltejs/kit';
import { z } from 'zod';
import { ledgerOverview, listPeople } from '#lib/server/services/admin-queries.ts';
import { adjustPaws } from '#lib/server/services/paws.ts';
import { firstIssue, formToObject, text } from '#lib/server/validation.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	if (!locals.isAdmin) error(404, 'Not found');
	// Filtering by maker happens here, so their whole history shows even past the entry limit.
	const maker = z.uuid().safeParse(url.searchParams.get('maker'));
	const makerId = maker.success ? maker.data : undefined;
	const [ledger, people] = await Promise.all([ledgerOverview(makerId), listPeople()]);
	return {
		...ledger,
		makerId: makerId ?? null,
		makers: people.map((p) => ({ id: p.id, name: p.name, email: p.email, paws: p.paws }))
	};
};

const adjustInput = z.object({
	userId: z.uuid('Pick a maker.'),
	delta: z.coerce
		.number({ message: 'The amount must be a number.' })
		.int('Use a whole number of paws.')
		.refine((v) => v !== 0, 'The amount can not be 0.')
		.refine((v) => Math.abs(v) <= 100_000, 'That amount is too large.'),
	note: text(500).refine((v) => v.length > 0, 'Add a reason for the adjustment.')
});

export const actions: Actions = {
	adjust: async ({ request, locals }) => {
		if (!locals.isAdmin || !locals.user) error(404, 'Not found');
		const parsed = adjustInput.safeParse(formToObject(await request.formData()));
		if (!parsed.success) return fail(400, { message: firstIssue(parsed.error) });
		const result = await adjustPaws({ ...parsed.data, actorId: locals.user.id });
		if (!result) return fail(404, { message: 'That maker no longer exists.' });
		return { delta: parsed.data.delta, balance: result.balance };
	}
};
