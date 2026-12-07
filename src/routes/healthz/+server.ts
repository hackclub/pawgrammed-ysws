import { sql } from 'drizzle-orm';
import { db } from '#lib/server/db/index.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async () => {
	try {
		await db.execute(sql`select 1`);
		return new Response('ok', { headers: { 'Cache-Control': 'no-store' } });
	} catch {
		return new Response('database unavailable', { status: 503 });
	}
};
