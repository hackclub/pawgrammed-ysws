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
		? readJson<{ ok?: boolean; channel?: { id?: string }; user?: Record<string, unknown> }>(res)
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
