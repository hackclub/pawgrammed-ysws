import { desc, eq, gte, notInArray } from 'drizzle-orm';
import { db } from '../db';
import { bulletinPosts } from '../db/schema';
import {
	channelHistory,
	customEmoji,
	fetchSlackProfile,
	type SlackMessage
} from '../integrations/slack';
import { mrkdwnToHtml } from '../slack-mrkdwn';
import { getEventConfig } from './config';

// Join/leave notices and channel setting changes aren't announcements.
const SHOWN_SUBTYPES = new Set([
	undefined,
	'bot_message',
	'thread_broadcast',
	'file_share',
	'me_message'
]);

export const isAnnouncement = (m: SlackMessage) =>
	SHOWN_SUBTYPES.has(m.subtype) && Boolean(m.ts) && Boolean(m.text?.trim() || m.files?.length);

const HOUR = 60 * 60_000;
const people = new Map<string, { at: number; name: string; avatar: string | null }>();
let emojiCache: { at: number; emoji: Record<string, string> } | null = null;

async function person(id: string) {
	const known = people.get(id);
	if (known && Date.now() - known.at < 6 * HOUR) return known;
	const profile = await fetchSlackProfile(id);
	// Keep an older answer when Slack can't be asked right now.
	if (!profile) return known ?? null;
	const entry = { at: Date.now(), name: profile.handle, avatar: profile.avatar };
	people.set(id, entry);
	return entry;
}

async function emoji() {
	if (emojiCache && Date.now() - emojiCache.at < 6 * HOUR) return emojiCache.emoji;
	const list = await customEmoji();
	if (list) emojiCache = { at: Date.now(), emoji: list };
	return emojiCache?.emoji ?? {};
}

const mentionedUsers = (text: string) =>
	[...text.matchAll(/<@([UW][A-Z0-9]+)(?:\|[^>]*)?>/g)].map((m) => m[1]!);

/** A message's HTML: its text, then any attached files as links to the message in Slack. */
export function postHtml(
	m: SlackMessage,
	users: Record<string, string>,
	emojiList: Record<string, string>
) {
	const parts = [];
	if (m.text?.trim()) parts.push(mrkdwnToHtml(m.text, { users, customEmoji: emojiList }));
	for (const f of m.files ?? []) {
		const name = f.title || f.name || 'Attachment';
		const link = mrkdwnToHtml(f.permalink ? `<${f.permalink}|📎 ${name}>` : `📎 ${name}`);
		parts.push(`<span class="attachment">${link}</span>`);
	}
	return parts.join('<br />');
}

let lastProblem = '';

/**
 * Copies the announcements channel into bulletin_posts: new and edited messages are written,
 * deleted ones removed. With no channel set, the copy is emptied. Never throws.
 */
export async function syncBulletin() {
	const { slackBulletinChannel: channel } = await getEventConfig();
	if (!channel) {
		await db.delete(bulletinPosts);
		return;
	}
	const history = await channelHistory(channel);
	if (!history.ok) {
		// Say once per new problem, not every minute.
		if (history.error !== lastProblem && history.error !== 'not_configured')
			console.error(`Bulletin sync stopped: ${channel}: ${history.error}`);
		lastProblem = history.error;
		return;
	}
	lastProblem = '';

	const messages = history.messages.filter(isAnnouncement);
	const emojiList = await emoji();
	const ids = new Set<string>();
	for (const m of messages) {
		if (m.user) ids.add(m.user);
		for (const id of mentionedUsers(m.text ?? '')) ids.add(id);
	}
	const users: Record<string, string> = {};
	const avatars: Record<string, string | null> = {};
	for (const id of ids) {
		const p = await person(id);
		if (p?.name) users[id] = p.name;
		avatars[id] = p?.avatar ?? null;
	}

	const existing = new Map(
		(await db.select().from(bulletinPosts).where(eq(bulletinPosts.channel, channel))).map((p) => [
			p.ts,
			p
		])
	);
	let changed = 0;
	for (const m of messages) {
		const row = {
			ts: m.ts,
			channel,
			author: (m.user && users[m.user]) || m.bot_profile?.name || m.username || '',
			authorAvatar:
				(m.user ? avatars[m.user] : null) ??
				m.bot_profile?.icons?.image_72 ??
				m.bot_profile?.icons?.image_48 ??
				null,
			html: postHtml(m, users, emojiList),
			postedAt: new Date(Number(m.ts) * 1000),
			edited: Boolean(m.edited)
		};
		const old = existing.get(m.ts);
		if (
			old &&
			old.html === row.html &&
			old.author === row.author &&
			old.authorAvatar === row.authorAvatar &&
			old.edited === row.edited
		)
			continue;
		await db
			.insert(bulletinPosts)
			.values(row)
			.onConflictDoUpdate({ target: bulletinPosts.ts, set: { ...row, updatedAt: new Date() } });
		changed++;
	}
	// Deleted messages go, and so does everything from a channel that's no longer the one.
	const keep = messages.map((m) => m.ts);
	const removed = await db
		.delete(bulletinPosts)
		.where(keep.length ? notInArray(bulletinPosts.ts, keep) : undefined)
		.returning({ ts: bulletinPosts.ts });
	return changed || removed.length ? { changed, removed: removed.length } : undefined;
}

/** The newest announcements for the dashboard, from the event's start date (00:00 UTC) on. */
export async function listBulletin(limit = 50) {
	const { startDate } = await getEventConfig();
	const rows = await db
		.select()
		.from(bulletinPosts)
		.where(gte(bulletinPosts.postedAt, new Date(`${startDate}T00:00:00Z`)))
		.orderBy(desc(bulletinPosts.postedAt))
		.limit(limit);
	return rows.map((r) => ({
		ts: r.ts,
		channel: r.channel,
		author: r.author,
		authorAvatar: r.authorAvatar,
		html: r.html,
		postedAt: r.postedAt.toISOString(),
		edited: r.edited
	}));
}
