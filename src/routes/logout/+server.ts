import { redirect } from '@sveltejs/kit';
import { cookieName, deleteSession } from '#lib/server/services/sessions.ts';
import type { RequestHandler } from './$types';

async function logout({ url, cookies }: Parameters<RequestHandler>[0]): Promise<Response> {
	const secure = url.protocol === 'https:';
	const name = cookieName(secure, 'paw_session');
	await deleteSession(cookies.get(name));
	cookies.delete(name, { path: '/' });
	return redirect(303, '/');
}

export const POST: RequestHandler = logout;

/** Plain links still work, but another site can't log people out by linking here. */
export const GET: RequestHandler = (event) => {
	if (event.request.headers.get('sec-fetch-site') === 'cross-site') redirect(303, '/');
	return logout(event);
};
