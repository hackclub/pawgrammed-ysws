import { error } from '@sveltejs/kit';
import { ordersCsv } from '#lib/server/services/shop.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals }) => {
	if (!locals.isAdmin) error(404, 'Not found');
	const date = new Date().toISOString().slice(0, 10);
	return new Response(await ordersCsv(), {
		headers: {
			'Content-Type': 'text/csv; charset=utf-8',
			'Content-Disposition': `attachment; filename="pawgrammed-orders-${date}.csv"`,
			'Cache-Control': 'no-store'
		}
	});
};
