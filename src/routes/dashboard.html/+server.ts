import { redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

/** Old links pointed at /dashboard.html. */
export const GET: RequestHandler = () => redirect(301, '/dashboard');
