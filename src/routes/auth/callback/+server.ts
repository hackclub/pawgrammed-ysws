import { redirect } from '@sveltejs/kit';
import { exchangeHcaCode, fetchHcaProfile } from '#lib/server/integrations/hca.ts';
import { HACKATIME_STATE_PREFIX } from '#lib/server/integrations/hackatime.ts';
import { fetchSlackProfile } from '#lib/server/integrations/slack.ts';
import { checkBanBySlack, connectHackatime } from '#lib/server/services/hackatime.ts';
import { cookieName, createSession, setSessionCookie } from '#lib/server/services/sessions.ts';
import { inviteMaker } from '#lib/server/services/slack-channels.ts';
import { isAdminIdentity, upsertFromHca } from '#lib/server/services/users.ts';
import { FRAUD_URL } from '#lib/server/security.ts';
import { safeReturnTo } from '#lib/server/validation.ts';
import type { RequestHandler } from './$types';

/** Both OAuth apps (Hack Club Auth and Hackatime) send people back here. */
export const GET: RequestHandler = async ({ url, cookies, locals }) => {
	const secure = url.protocol === 'https:';
	const code = url.searchParams.get('code');
	const state = url.searchParams.get('state') ?? '';
	const providerError = url.searchParams.get('error');

	// Route on the returned state, so a leftover cookie from an abandoned Hackatime connect
	// can't swallow a Hack Club login.
	if (state.startsWith(HACKATIME_STATE_PREFIX)) {
		const saved = cookies.get(cookieName(secure, 'hackatime_state'));
		cookies.delete(cookieName(secure, 'hackatime_state'), { path: '/' });
		if (providerError) redirect(303, '/dashboard?hackatime_error=denied');
		if (!code || !saved || saved !== state)
			redirect(303, '/dashboard?hackatime_error=invalid_state');
		if (!locals.user) redirect(303, '/login?return_to=/dashboard');
		const result = await connectHackatime(locals.user, code);
		redirect(
			303,
			result.ok ? '/dashboard?hackatime=connected' : `/dashboard?hackatime_error=${result.error}`
		);
	}

	const saved = cookies.get(cookieName(secure, 'hca_state'));
	cookies.delete(cookieName(secure, 'hca_state'), { path: '/' });
	if (providerError) redirect(303, '/?error=denied');
	if (!code || !state) redirect(303, '/?error=missing_code');
	if (!saved || saved !== state) redirect(303, '/?error=session_expired');

	const tokens = await exchangeHcaCode(code);
	if (!tokens) redirect(303, '/?error=token_exchange_failed');
	const profile = await fetchHcaProfile(tokens.accessToken);
	if (!profile || !profile.email) redirect(303, '/?error=identity_unavailable');

	const slack = await fetchSlackProfile(profile.slackId);
	const user = await upsertFromHca(profile, tokens, {
		slackHandle: slack?.handle,
		slackAvatar: slack?.avatar ?? undefined
	});
	setSessionCookie(cookies, secure, await createSession(user.id));

	// Flagged on Hackatime (checked by Slack ID, so even before they connect it): straight to
	// the fraud team's page. Admins still get in, so a wrong flag can't lock organizers out.
	const banned = await checkBanBySlack(user);
	if (banned && !(user.role === 'admin' && isAdminIdentity(user))) redirect(303, FRAUD_URL);
	void inviteMaker(user);

	const returnTo = safeReturnTo(cookies.get(cookieName(secure, 'return_to')));
	cookies.delete(cookieName(secure, 'return_to'), { path: '/' });
	redirect(303, returnTo);
};
