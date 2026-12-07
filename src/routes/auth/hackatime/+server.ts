import { redirect } from '@sveltejs/kit';
import { randomToken } from '#lib/server/crypto.ts';
import {
	HACKATIME_STATE_PREFIX,
	HACKATIME,
	hackatimeAuthorizeUrl,
	hackatimeConfigured
} from '#lib/server/integrations/hackatime.ts';
import { cookieName, cookieOptions } from '#lib/server/services/sessions.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ url, cookies, locals }) => {
	if (!locals.user) redirect(303, '/login?return_to=/dashboard');
	if (!hackatimeConfigured()) redirect(303, '/dashboard?hackatime_error=not_configured');
	const secure = url.protocol === 'https:';
	const state = `${HACKATIME_STATE_PREFIX}${randomToken(24)}`;
	cookies.set(cookieName(secure, 'hackatime_state'), state, cookieOptions(secure, 15 * 60));
	redirect(303, hackatimeAuthorizeUrl(state), { external: [HACKATIME] });
};
