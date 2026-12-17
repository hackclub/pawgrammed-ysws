import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '../db';
import { projects, slackReminders, users } from '../db/schema';
import { makeUser, resetDatabase } from '../testing/db';
import { mockFetch } from '../testing/fetch';
import { slackQuote } from '../integrations/slack';
import {
	ReminderError,
	reminderInput,
	reminderRecipients,
	reminderText,
	sendReminder,
	syncSlackAvatars
} from './slack-bot';

vi.mock('$app/env/private', async (importOriginal) => ({
	...(await importOriginal<Record<string, unknown>>()),
	SLACK_BOT_TOKEN: 'xoxb-test',
	STAGING: false
}));

const ok = (body: unknown) =>
	new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });

async function waitFor(check: () => Promise<boolean>) {
	for (let i = 0; i < 100; i++) {
		if (await check()) return;
		await new Promise((r) => setTimeout(r, 20));
	}
	throw new Error('timed out');
}

describe('Tailon Updates bot', () => {
	beforeEach(resetDatabase);
	afterEach(() => vi.unstubAllGlobals());

	it('picks the right makers for each group', async () => {
		const drafter = await makeUser({ slackId: 'UDRAFT', email: 'Draft@Example.test' });
		const fixer = await makeUser({ slackId: 'UFIX' });
		const idle = await makeUser({ slackId: 'UIDLE' });
		await makeUser({ slackId: null });
		await makeUser({ slackId: 'UBAN', hackatimeBannedAt: new Date() });
		await db.insert(projects).values([
			{ id: 'd1', userId: drafter.id, title: 'Draft', status: 'draft' },
			{ id: 'c1', userId: fixer.id, title: 'Fix', status: 'changes_requested' }
		]);
		const ids = async (...args: Parameters<typeof reminderRecipients>) =>
			(await reminderRecipients(...args)).map((r) => r.slackId).sort();

		expect(await ids('all')).toEqual(['UDRAFT', 'UFIX', 'UIDLE']);
		expect(await ids('drafting')).toEqual(['UDRAFT']);
		expect(await ids('changes')).toEqual(['UFIX']);
		expect(await ids('no_projects')).toEqual([idle.slackId]);
		expect(await ids('one', 'draft@example.test')).toEqual(['UDRAFT']);
		expect(await ids('one', 'UFIX')).toEqual(['UFIX']);
		expect(await ids('one', 'UBAN')).toEqual([]);
	});

	it('finds makers without Hackatime, and makers who never shipped', async () => {
		const shipper = await makeUser({ slackId: 'USHIP', hackatimeId: '1' });
		const stuck = await makeUser({ slackId: 'USTUCK', hackatimeId: '2' });
		await makeUser({ slackId: 'UNEW' });
		await db.insert(projects).values([
			{ id: 's1', userId: shipper.id, title: 'Shipped', status: 'submitted' },
			{ id: 's2', userId: shipper.id, title: 'Another', status: 'draft' },
			{ id: 'k1', userId: stuck.id, title: 'Stuck', status: 'draft' }
		]);
		const ids = async (a: Parameters<typeof reminderRecipients>[0]) =>
			(await reminderRecipients(a)).map((r) => r.slackId).sort();
		expect(await ids('no_hackatime')).toEqual(['UNEW']);
		expect(await ids('never_shipped')).toEqual(['USTUCK']);
	});

	it('fills in names and keeps maker text from becoming links or pings', () => {
		const text = reminderText('Hi {name}! <!channel> ship by Friday & win', {
			firstName: 'Ana',
			name: 'Ana B'
		});
		expect(text).toContain('Hi Ana! &lt;!channel&gt; ship by Friday &amp; win');
		expect(text).toContain('/dashboard|Open Tailon>');
		expect(slackQuote('line one\nline two')).toBe('>line one\n>line two');
	});

	it('requires a message, and a maker when sending to one person', () => {
		expect(reminderInput.safeParse({ audience: 'all', message: '  ' }).success).toBe(false);
		expect(reminderInput.safeParse({ audience: 'one', message: 'hi' }).success).toBe(false);
		expect(reminderInput.safeParse({ audience: 'one', who: 'U1', message: 'hi' }).success).toBe(
			true
		);
	});

	it('sends a reminder to each maker and records how it went', async () => {
		const admin = await makeUser();
		await makeUser({ slackId: 'UA', firstName: 'Ana' });
		await makeUser({ slackId: 'UB', firstName: 'Bo' });
		const calls = mockFetch((url, init) => {
			if (url.pathname === '/api/conversations.open') {
				const { users: who } = JSON.parse(init?.body as string) as { users: string };
				return ok(who === 'UB' ? { ok: false } : { ok: true, channel: { id: `D${who}` } });
			}
			if (url.pathname === '/api/chat.postMessage') return ok({ ok: true });
		});

		const input = reminderInput.parse({ audience: 'all', message: 'Hey {name}' });
		const sent = await sendReminder(input, admin.id, 0);
		expect(sent.recipients).toBe(2);
		await waitFor(async () => {
			const [r] = await db.select().from(slackReminders).where(eq(slackReminders.id, sent.id));
			return Boolean(r?.finishedAt);
		});
		const [row] = await db.select().from(slackReminders);
		expect(row).toMatchObject({ recipients: 2, delivered: 1, failed: 1, sentBy: admin.id });
		const post = calls.find((c) => c.url.pathname === '/api/chat.postMessage');
		expect((post?.body as { text: string }).text).toContain('Hey Ana');

		// Nobody in the group: refused before anything is recorded.
		await expect(
			sendReminder(reminderInput.parse({ audience: 'changes', message: 'x' }), admin.id, 0)
		).rejects.toBeInstanceOf(ReminderError);
	});

	it('refuses a second reminder while one is still sending', async () => {
		const admin = await makeUser({ slackId: 'UADMIN' });
		await db.insert(slackReminders).values({ audience: 'all', message: 'first', sentBy: admin.id });
		await expect(
			sendReminder(reminderInput.parse({ audience: 'all', message: 'again' }), admin.id, 0)
		).rejects.toThrow(/still sending/);
	});

	it('updates profile pictures from Slack', async () => {
		const u = await makeUser({ slackId: 'UPIC', avatarUrl: null });
		await makeUser({ slackId: 'UNONE', avatarUrl: 'https://old.example/a.png' });
		mockFetch((url) => {
			if (url.pathname !== '/api/users.info') return;
			return url.searchParams.get('user') === 'UPIC'
				? ok({
						ok: true,
						user: { name: 'pic', profile: { image_192: 'https://avatars.slack-edge.com/p.png' } }
					})
				: ok({ ok: false, error: 'user_not_found' });
		});
		expect(await syncSlackAvatars(0)).toEqual({ checked: 2, updated: 1 });
		const [row] = await db.select().from(users).where(eq(users.id, u.id));
		expect(row?.avatarUrl).toBe('https://avatars.slack-edge.com/p.png');
	});
});
