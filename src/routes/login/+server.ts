import { redirect } from '@sveltejs/kit';
import { randomToken } from '#lib/server/crypto.ts';
import { HCA, hcaAuthorizeUrl } from '#lib/server/integrations/hca.ts';
import { cookieName, cookieOptions } from '#lib/server/services/sessions.ts';
import { safeReturnTo } from '#lib/server/validation.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ url, cookies, locals }) => {
	if (locals.user && !url.searchParams.has('force')) redirect(303, '/dashboard');
	const secure = url.protocol === 'https:';
	const state = randomToken(24);
	cookies.set(cookieName(secure, 'hca_state'), state, cookieOptions(secure, 30 * 60));
	const returnTo = url.searchParams.get('return_to');
	if (returnTo)
		cookies.set(
			cookieName(secure, 'return_to'),
			safeReturnTo(returnTo),
			cookieOptions(secure, 30 * 60)
		);
	const hint = url.searchParams.get('email')?.trim().slice(0, 320) || undefined;
	// Kit only redirects off-site to origins listed here.
	redirect(303, hcaAuthorizeUrl(state, hint), { external: [HCA] });
};
