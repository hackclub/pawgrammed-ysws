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

/**
 * Typing /logout or a link on this site still works. Anything else, including sibling
 * *.hackclub.com sites (which browsers call "same-site"), can't log people out.
 */
export const GET: RequestHandler = (event) => {
	const site = event.request.headers.get('sec-fetch-site');
	if (site !== 'same-origin' && site !== 'none') redirect(303, '/');
	return logout(event);
};
