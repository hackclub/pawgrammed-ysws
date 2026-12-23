import {
	sequence,
	type Handle,
	type HandleServerError,
	type ServerInit
} from '@sveltejs/kit/hooks';
import { DISABLE_JOBS } from '$app/env/private';
import { ariConfig, ariWebhookSecret } from '#lib/server/integrations/ari.ts';
import { migrateDatabase } from '#lib/server/migrate.ts';
import { startJobs } from '#lib/server/jobs/index.ts';
import { aliasRedirect } from '#lib/server/domains.ts';
import {
	bannedMayVisit,
	clientIp,
	FRAUD_URL,
	isCrossSiteWrite,
	rateLimit,
	rateLimitKey
} from '#lib/server/security.ts';
import { cookieName, userForSession } from '#lib/server/services/sessions.ts';
import { isAdminIdentity } from '#lib/server/services/users.ts';
import { getEventConfig } from '#lib/server/services/config.ts';

export const init: ServerInit = async () => {
	await migrateDatabase();
	// Ships would go to Ari but its decisions could never come back (as 3am warns too).
	if (ariConfig() && !ariWebhookSecret())
		console.error(
			'[ari] ARI_PROGRAM_ID and ARI_INGEST_SECRET are set but ARI_WEBHOOK_SECRET is not: Ari decisions will be refused.'
		);
	if (!DISABLE_JOBS) startJobs();
};

const aliases: Handle = async ({ event, resolve }) => {
	const target = aliasRedirect(
		event.request.headers.get('host'),
		event.url.pathname + event.url.search
	);
	if (!target) return resolve(event);
	// 308 keeps the method and body for anything that isn't a plain page load.
	const status = ['GET', 'HEAD'].includes(event.request.method) ? 301 : 308;
	return new Response(null, { status, headers: { Location: target } });
};

const securityHeaders: Handle = async ({ event, resolve }) => {
	const response = await resolve(event);
	response.headers.set('X-Frame-Options', 'DENY');
	response.headers.set('X-Content-Type-Options', 'nosniff');
	response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
	response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
	if (event.url.protocol === 'https:')
		response.headers.set('Strict-Transport-Security', 'max-age=15552000');
	return response;
};

const limits: Handle = async ({ event, resolve }) => {
	const path = event.url.pathname;
	const ip = rateLimitKey(clientIp(event));
	const write = event.request.method !== 'GET' && event.request.method !== 'HEAD';
	const checks: [string, number, number][] = [];
	// Signed server-to-server webhooks (Ari): checked by their signature, not by browser origin.
	const webhook = write && path.startsWith('/api/webhooks/');
	if (path.startsWith('/login') || path.startsWith('/auth')) checks.push(['auth', 30, 60_000]);
	if (webhook) checks.push(['webhook', 600, 60_000]);
	// Page-visit reports arrive on every page change: their own allowance, so they can't use up
	// the one for real changes.
	else if (write && path === '/api/track') checks.push(['track', 240, 60_000]);
	else if (write) checks.push(['write', 60, 60_000]);
	// Form actions live in the query string (e.g. /dashboard/projects?/upload).
	if (write && (path.includes('/shop') || `${path}${event.url.search}`.includes('upload')))
		checks.push(['heavy', 15, 60_000]);
	for (const [name, limit, windowMs] of checks) {
		const wait = rateLimit(`${name}:${ip}`, limit, windowMs);
		if (wait) {
			return new Response('Slow down a little and try again in a minute.', {
				status: 429,
				headers: { 'Retry-After': String(wait), 'Content-Type': 'text/plain; charset=utf-8' }
			});
		}
	}
	if (!webhook && isCrossSiteWrite(event)) {
		return new Response('This request has to come from the Tailon site itself.', {
			status: 403
		});
	}
	return resolve(event);
};

const session: Handle = async ({ event, resolve }) => {
	const secure = event.url.protocol === 'https:';
	const token = event.cookies.get(cookieName(secure, 'paw_session'));
	const user = token ? await userForSession(token) : null;
	event.locals.user = user;
	// Admin rights need both the stored role and the config list, so removing someone
	// from ADMIN_EMAILS takes effect on their next request.
	event.locals.isAdmin = Boolean(user && user.role === 'admin' && isAdminIdentity(user));
	return resolve(event);
};

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

// Form actions and +server routes don't run layout loads, so the login and admin
// checks are repeated here as a backstop. Pages and actions still check for themselves.
const guard: Handle = async ({ event, resolve }) => {
	// Check the route Kit actually matched, not the raw path: Kit decodes "%61dmin" to "admin"
	// when routing, so comparing the encoded pathname could be sidestepped.
	let path = event.route.id ?? event.url.pathname;
	if (!event.route.id) {
		try {
			path = decodeURI(path);
		} catch {
			return new Response('Bad request', { status: 400 });
		}
	}
	if (under(path, '/dashboard/admin') && !event.locals.isAdmin) {
		return new Response('Not found', { status: 404 });
	}
	const write = event.request.method !== 'GET' && event.request.method !== 'HEAD';
	// Makers flagged on Hackatime only get the home page; everything else goes to the fraud
	// team's page. Admins keep access so a mistaken flag can't lock the organizers out.
	const flagged = event.locals.user?.hackatimeBannedAt && !event.locals.isAdmin;
	if (flagged && !bannedMayVisit(path)) {
		if (write) return new Response('This account is flagged.', { status: 403 });
		return new Response(null, { status: 303, headers: { Location: FRAUD_URL } });
	}
	if (write && under(path, '/dashboard') && !event.locals.user) {
		return new Response('Log in again.', { status: 401 });
	}
	if (
		write &&
		under(path, '/dashboard') &&
		!event.locals.isAdmin &&
		!READ_ONLY_OK.some((p) => under(path, p))
	) {
		if ((await getEventConfig()).readOnly) return paused(event.request);
	}
	return resolve(event);
};

// Still allowed while Tailon is read-only: they change nothing anyone else sees.
const READ_ONLY_OK = ['/dashboard/notifications', '/dashboard/hackatime'];
const PAUSED = 'Tailon is read-only right now, so changes are paused. Try again once it reopens.';

/** A form action gets a normal failure (shown in the form); anything else gets plain text. */
function paused(request: Request) {
	if (request.headers.get('x-sveltekit-action') === 'true') {
		// The body of an action `fail(503, { message })`: data is devalue-encoded.
		const data = JSON.stringify([{ message: 1 }, PAUSED]);
		return Response.json({ type: 'failure', status: 503, data });
	}
	return new Response(PAUSED, {
		status: 503,
		headers: { 'Content-Type': 'text/plain; charset=utf-8' }
	});
}

export const handle = sequence(aliases, securityHeaders, limits, session, guard);

export const handleError: HandleServerError = (caught) => {
	if (caught.kind !== 'unknown') return;
	// Unknown errors are bugs or outages: log them, but never show the details to visitors.
	console.error('Request error:', caught.error);
	return { message: 'Something went wrong on our side.' };
};
