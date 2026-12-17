import { SLACK_BOT_TOKEN, STAGING } from '$app/env/private';
import { fetchWithTimeout, readJson } from '../http';

async function slack(method: string, body: Record<string, unknown>) {
	const res = await fetchWithTimeout(
		`https://slack.com/api/${method}`,
		{
			method: 'POST',
			headers: {
				Authorization: `Bearer ${SLACK_BOT_TOKEN}`,
				'Content-Type': 'application/json; charset=utf-8'
			},
			body: JSON.stringify(body)
		},
		5_000
	);
	return res.ok
		? readJson<{
				ok?: boolean;
				error?: string;
				channel?: { id?: string };
				user?: Record<string, unknown>;
			}>(res)
		: null;
}

/** True when DMs can actually go out (a bot token is set and this isn't staging). */
export function slackReady() {
	return Boolean(SLACK_BOT_TOKEN) && !STAGING;
}

/** Makes user-written text safe to drop into a Slack message (no surprise links or pings). */
export function slackEscape(text: string) {
	return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Quotes every line of a note, so multi-line feedback stays one block in Slack. */
export function slackQuote(text: string) {
	return slackEscape(text.trim())
		.split('\n')
		.map((line) => `>${line}`)
		.join('\n');
}

/** A Slack link: <url|label>. */
export function slackLink(url: string, label: string) {
	return `<${url}|${slackEscape(label).replace(/\|/g, '¦')}>`;
}

/** Best effort: a failed DM never fails the action that triggered it. */
export async function sendDm(slackId: string | null | undefined, text: string) {
	if (!slackId || !SLACK_BOT_TOKEN || STAGING) return false;
	try {
		const open = await slack('conversations.open', { users: slackId });
		const channel = open?.channel?.id;
		if (!channel) return false;
		const posted = await slack('chat.postMessage', {
			channel,
			text,
			mrkdwn: true,
			unfurl_links: false
		});
		return Boolean(posted?.ok);
	} catch {
		return false;
	}
}

/** Slack channel IDs look like C0123ABCD (public) or G0123ABCD (private). */
export const isChannelId = (v: string) => /^[CG][A-Z0-9]{6,20}$/.test(v);

/**
 * Posts to a channel the bot is in (or any public one, with chat:write.public). Best effort:
 * returns Slack's error code instead of throwing, so the action that triggered it still succeeds.
 */
export async function postToChannel(channel: string, text: string) {
	if (!SLACK_BOT_TOKEN || STAGING) return { ok: false, error: 'not_configured' };
	if (!isChannelId(channel)) return { ok: false, error: 'invalid_channel' };
	try {
		const res = await slack('chat.postMessage', {
			channel,
			text,
			mrkdwn: true,
			unfurl_links: false
		});
		return { ok: Boolean(res?.ok), error: res?.ok ? null : (res?.error ?? 'request_failed') };
	} catch {
		return { ok: false, error: 'request_failed' };
	}
}

/**
 * Adds someone to a channel. Needs channels:manage (public) or groups:write (private), and the
 * bot must be in the channel. Someone already there counts as done.
 */
export async function inviteToChannel(channel: string, slackId: string) {
	if (!SLACK_BOT_TOKEN || STAGING) return { ok: false, error: 'not_configured' };
	if (!isChannelId(channel)) return { ok: false, error: 'invalid_channel' };
	try {
		const res = await slack('conversations.invite', { channel, users: slackId });
		if (res?.ok || res?.error === 'already_in_channel') return { ok: true, error: null };
		return { ok: false, error: res?.error ?? 'request_failed' };
	} catch {
		return { ok: false, error: 'request_failed' };
	}
}

export async function fetchSlackProfile(slackId: string | null) {
	if (!slackId || !SLACK_BOT_TOKEN) return null;
	try {
		const res = await fetchWithTimeout(
			`https://slack.com/api/users.info?user=${encodeURIComponent(slackId)}`,
			{
				headers: { Authorization: `Bearer ${SLACK_BOT_TOKEN}` }
			},
			5_000
		);
		const data = res.ok
			? await readJson<{
					ok?: boolean;
					user?: { name?: string; profile?: Record<string, string> };
				}>(res)
			: null;
		if (!data?.ok || !data.user) return null;
		const p = data.user.profile ?? {};
		return {
			handle: p.display_name || data.user.name || '',
			avatar: p.image_192 || p.image_512 || p.image_72 || null
		};
	} catch {
		return null;
	}
}
