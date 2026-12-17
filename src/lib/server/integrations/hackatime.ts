import { HACKATIME_CLIENT_ID, HACKATIME_CLIENT_SECRET, PUBLIC_URL } from '$app/env/private';
import { fetchWithTimeout, readJson } from '../http';
import type { HackatimeProject } from '../db/schema';

export const HACKATIME = 'https://hackatime.hackclub.com';

// Both OAuth apps share /auth/callback; a state starting with "hackatime_" means Hackatime.
export const HACKATIME_STATE_PREFIX = 'hackatime_';
export const hackatimeRedirectUri = () => `${PUBLIC_URL}/auth/callback`;
export const hackatimeConfigured = () => Boolean(HACKATIME_CLIENT_ID && HACKATIME_CLIENT_SECRET);

export function hackatimeAuthorizeUrl(state: string) {
	const params = new URLSearchParams({
		client_id: HACKATIME_CLIENT_ID ?? '',
		redirect_uri: hackatimeRedirectUri(),
		response_type: 'code',
		scope: 'profile read',
		state
	});
	return `${HACKATIME}/oauth/authorize?${params}`;
}

export async function exchangeHackatimeCode(code: string) {
	const res = await fetchWithTimeout(`${HACKATIME}/oauth/token`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({
			grant_type: 'authorization_code',
			client_id: HACKATIME_CLIENT_ID ?? '',
			client_secret: HACKATIME_CLIENT_SECRET ?? '',
			redirect_uri: hackatimeRedirectUri(),
			code
		})
	});
	if (!res.ok) return null;
	const data = await readJson<{ access_token?: string }>(res);
	return data?.access_token ?? null;
}

export type HackatimeMe = {
	id: string;
	slackId: string | null;
	github: string | null;
	/** blue (unscored), green (trusted), red (convicted). Yellow shows as blue to unverified apps. */
	trustLevel: string | null;
};

/** null = Hackatime couldn't be reached; 'unauthorized' = the token no longer works. */
export async function fetchMe(token: string): Promise<HackatimeMe | 'unauthorized' | null> {
	try {
		const res = await fetchWithTimeout(`${HACKATIME}/api/v1/authenticated/me`, {
			headers: { Authorization: `Bearer ${token}` }
		});
		if (res.status === 401 || res.status === 403) return 'unauthorized';
		if (!res.ok) return null;
		const data = await readJson<{
			id?: string | number;
			slack_id?: string;
			github_username?: string;
			trust_factor?: { trust_level?: string };
		}>(res);
		if (data?.id === undefined || data.id === null) return null;
		return {
			id: String(data.id),
			slackId: data.slack_id || null,
			github: data.github_username || null,
			trustLevel: data.trust_factor?.trust_level ?? null
		};
	} catch {
		return null;
	}
}

/**
 * Public trust lookup by Slack ID, so a ban shows up before the maker connects Hackatime.
 * Returns the trust level ('red', 'green'…), 'none' when no Hackatime account has that
 * Slack ID, or null when Hackatime couldn't be reached (callers must treat that as
 * "don't know", never as a ban).
 */
export async function fetchTrustBySlackId(slackId: string): Promise<string | null> {
	if (!/^[UW][A-Z0-9]{2,30}$/.test(slackId)) return null;
	try {
		const res = await fetchWithTimeout(
			`${HACKATIME}/api/v1/users/${slackId}/trust_factor`,
			{},
			8_000
		);
		if (res.status === 404) return 'none';
		if (!res.ok) return null;
		const data = await readJson<{ trust_level?: string }>(res);
		return data?.trust_level || null;
	} catch {
		return null;
	}
}

/**
 * Projects with time since `startDate`. 'restricted' means Hackatime refused: it does that
 * for convicted (red) accounts and accounts pending deletion.
 */
export async function fetchProjects(
	token: string,
	startDate: string
): Promise<HackatimeProject[] | 'restricted' | null> {
	try {
		const res = await fetchWithTimeout(
			`${HACKATIME}/api/v1/authenticated/projects?start_date=${encodeURIComponent(startDate)}`,
			{ headers: { Authorization: `Bearer ${token}` } }
		);
		if (res.status === 401 || res.status === 403) return 'restricted';
		if (!res.ok) return null;
		const data = await readJson<{ projects?: Record<string, unknown>[] }>(res);
		return (data?.projects ?? [])
			.map((p) => ({
				name: typeof p.name === 'string' ? p.name.trim() : '',
				totalSeconds: Math.max(0, Math.round(Number(p.total_seconds ?? 0))),
				languages: Array.isArray(p.languages) ? p.languages.map(String) : [],
				mostRecentHeartbeat:
					typeof p.most_recent_heartbeat === 'string' ? p.most_recent_heartbeat : null
			}))
			.filter((p) => p.name && p.totalSeconds > 0)
			.sort((a, b) => b.totalSeconds - a.totalSeconds);
	} catch {
		return null;
	}
}
