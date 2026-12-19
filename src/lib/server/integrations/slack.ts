import { LAZY_REX_BOT_TOKEN, SLACK_BOT_TOKEN, STAGING } from '$app/env/private';
import { fetchWithTimeout, readJson } from '../http';

async function slack(method: string, body: Record<string, unknown>, token = SLACK_BOT_TOKEN) {
	const res = await fetchWithTimeout(
		`https://slack.com/api/${method}`,
		{
			method: 'POST',
			headers: {
				Authorization: `Bearer ${token}`,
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
				errors?: { user?: string; error?: string }[];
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

export type DmButton = { label: string; url: string };

/**
 * The blocks for a DM with a link button under the text, after an empty line. The app has no
 * interactivity URL, so Slack just opens the link.
 */
export function dmBlocks(text: string, button: DmButton) {
	return [
		// A zero-width space keeps the trailing empty line, which Slack would otherwise trim.
		{ type: 'section', text: { type: 'mrkdwn', text: `${text}\n\u200b` } },
		{
			type: 'actions',
			elements: [
				{
					type: 'button',
					text: { type: 'plain_text', text: button.label, emoji: true },
					url: button.url
				}
			]
		}
	];
}

/** Best effort: a failed DM never fails the action that triggered it. */
export async function sendDm(slackId: string | null | undefined, text: string, button?: DmButton) {
	if (!slackId || !SLACK_BOT_TOKEN || STAGING) return false;
	try {
		const open = await slack('conversations.open', { users: slackId });
		const channel = open?.channel?.id;
		if (!channel) return false;
		const posted = await slack('chat.postMessage', {
			channel,
			text,
			...(button ? { blocks: dmBlocks(text, button) } : {}),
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
 * Adds someone to a channel. Done by Lazy Rex: needs channels:manage (public) or groups:write
 * (private), and Lazy Rex in the channel. Someone already there counts as done.
 */
export async function inviteToChannel(channel: string, slackId: string) {
	if (!LAZY_REX_BOT_TOKEN || STAGING) return { ok: false, error: 'not_configured' };
	if (!isChannelId(channel)) return { ok: false, error: 'invalid_channel' };
	try {
		const res = await slack(
			'conversations.invite',
			{ channel, users: slackId },
			LAZY_REX_BOT_TOKEN
		);
		if (res?.ok || res?.error === 'already_in_channel') return { ok: true, error: null };
		return { ok: false, error: res?.error ?? 'request_failed' };
	} catch {
		return { ok: false, error: 'request_failed' };
	}
}

/** Form-encoded Web API call, for the read methods that don't take a JSON body. */
async function slackForm<T>(method: string, params: Record<string, string>) {
	const res = await fetchWithTimeout(
		`https://slack.com/api/${method}`,
		{
			method: 'POST',
			headers: {
				Authorization: `Bearer ${LAZY_REX_BOT_TOKEN}`,
				'Content-Type': 'application/x-www-form-urlencoded'
			},
			body: new URLSearchParams(params).toString()
		},
		10_000
	);
	return res.ok ? readJson<T & { ok?: boolean; error?: string }>(res) : null;
}

let ownUserId: string | null = null;
/** The bot's own Slack user id (it's a member of every channel it works in). */
export async function botUserId() {
	if (ownUserId || !LAZY_REX_BOT_TOKEN) return ownUserId;
	const res = await slackForm<{ user_id?: string }>('auth.test', {});
	ownUserId = res?.ok ? (res.user_id ?? null) : null;
	return ownUserId;
}

/**
 * Everyone in a channel. Needs channels:read (public) or groups:read (private), and the bot in
 * a private channel. Returns Slack's error instead of a partial list.
 */
export async function channelMembers(
	channel: string
): Promise<{ ok: true; members: string[] } | { ok: false; error: string }> {
	if (!LAZY_REX_BOT_TOKEN || STAGING) return { ok: false, error: 'not_configured' };
	if (!isChannelId(channel)) return { ok: false, error: 'invalid_channel' };
	const members: string[] = [];
	let cursor = '';
	try {
		for (let page = 0; page < 50; page++) {
			const res = await slackForm<{
				members?: string[];
				response_metadata?: { next_cursor?: string };
			}>('conversations.members', { channel, limit: '1000', ...(cursor ? { cursor } : {}) });
			if (!res?.ok) return { ok: false, error: res?.error ?? 'request_failed' };
			members.push(...(res.members ?? []));
			cursor = res.response_metadata?.next_cursor ?? '';
			if (!cursor) break;
		}
		return { ok: true, members };
	} catch {
		return { ok: false, error: 'request_failed' };
	}
}

/**
 * Adds several people to a channel at once. With force, Slack adds everyone it can and lists
 * the ones it couldn't (bots, guests, deactivated accounts) instead of failing the batch.
 */
export async function inviteManyToChannel(channel: string, slackIds: string[]) {
	if (!LAZY_REX_BOT_TOKEN || STAGING) return { ok: false, error: 'not_configured', failed: [] };
	if (!isChannelId(channel)) return { ok: false, error: 'invalid_channel', failed: [] };
	try {
		const res = await slack(
			'conversations.invite',
			{
				channel,
				users: slackIds.join(','),
				force: true
			},
			LAZY_REX_BOT_TOKEN
		);
		const failed = (res?.errors ?? [])
			.filter((e) => e.user && e.error !== 'already_in_channel')
			.map((e) => ({ user: e.user ?? '', error: e.error ?? 'unknown' }));
		if (res?.ok || res?.error === 'already_in_channel') return { ok: true, error: null, failed };
		// A batch-level error (missing scope, bot not in channel) names no users.
		return { ok: failed.length > 0, error: res?.error ?? 'request_failed', failed };
	} catch {
		return { ok: false, error: 'request_failed', failed: [] };
	}
}

// Whether an account is a real, active person never changes back, so answers are kept.
const personCache = new Map<string, boolean>();

/** For tests: forget cached account lookups. */
export function resetPersonCache() {
	personCache.clear();
}

/**
 * True for an active human account; false for bots, apps, Slackbot and deactivated accounts;
 * null when Slack couldn't be asked. Uses the Tailon Updates token, which has users:read.
 */
export async function isActivePerson(slackId: string): Promise<boolean | null> {
	if (slackId === 'USLACKBOT') return false;
	const known = personCache.get(slackId);
	if (known !== undefined) return known;
	if (!SLACK_BOT_TOKEN) return null;
	try {
		const res = await fetchWithTimeout(
			`https://slack.com/api/users.info?user=${encodeURIComponent(slackId)}`,
			{ headers: { Authorization: `Bearer ${SLACK_BOT_TOKEN}` } },
			5_000
		);
		const data = res.ok
			? await readJson<{
					ok?: boolean;
					error?: string;
					user?: { is_bot?: boolean; is_app_user?: boolean; deleted?: boolean };
				}>(res)
			: null;
		if (!data?.ok || !data.user) {
			if (data?.error === 'user_not_found') personCache.set(slackId, false);
			return data?.error === 'user_not_found' ? false : null;
		}
		const person = !data.user.is_bot && !data.user.is_app_user && !data.user.deleted;
		// A person can be deactivated later, so only "not a person" answers are kept for good.
		if (!person) personCache.set(slackId, false);
		return person;
	} catch {
		return null;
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

export type SlackMessage = {
	ts: string;
	text?: string;
	user?: string;
	subtype?: string;
	username?: string;
	bot_profile?: { name?: string; icons?: Record<string, string> };
	edited?: { ts?: string };
	files?: { name?: string; title?: string; permalink?: string }[];
};

/**
 * A channel's top-level messages, newest first (thread replies stay in their threads). Needs
 * channels:history (public) or groups:history (private) on Lazy Rex, who has to be in the
 * channel. Returns Slack's error instead of a partial list.
 */
export async function channelHistory(
	channel: string,
	max = 500
): Promise<{ ok: true; messages: SlackMessage[] } | { ok: false; error: string }> {
	if (!LAZY_REX_BOT_TOKEN || STAGING) return { ok: false, error: 'not_configured' };
	if (!isChannelId(channel)) return { ok: false, error: 'invalid_channel' };
	const messages: SlackMessage[] = [];
	let cursor = '';
	try {
		while (messages.length < max) {
			const res = await slackForm<{
				messages?: SlackMessage[];
				response_metadata?: { next_cursor?: string };
			}>('conversations.history', { channel, limit: '200', ...(cursor ? { cursor } : {}) });
			if (!res?.ok) return { ok: false, error: res?.error ?? 'request_failed' };
			messages.push(...(res.messages ?? []));
			cursor = res.response_metadata?.next_cursor ?? '';
			if (!cursor) break;
		}
		return { ok: true, messages: messages.slice(0, max) };
	} catch {
		return { ok: false, error: 'request_failed' };
	}
}

/** The workspace's custom emoji (name → image URL or "alias:name"). Needs emoji:read. */
export async function customEmoji(): Promise<Record<string, string> | null> {
	if (!LAZY_REX_BOT_TOKEN || STAGING) return null;
	try {
		const res = await slackForm<{ emoji?: Record<string, string> }>('emoji.list', {});
		return res?.ok ? (res.emoji ?? {}) : null;
	} catch {
		return null;
	}
}
