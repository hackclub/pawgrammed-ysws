import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetDatabase } from '../testing/db';
import { db } from '../db';
import { eventConfig } from '../db/schema';
import { mockFetch } from '../testing/fetch';
import { resetPersonCache } from '../integrations/slack';
import { updateEventConfig } from './config';
import {
	channelSyncJob,
	inviteMaker,
	linkedChannels,
	resetChannelSync,
	syncLinkedChannels
} from './slack-channels';

vi.mock('$app/env/private', async (importOriginal) => ({
	...(await importOriginal<Record<string, unknown>>()),
	SLACK_BOT_TOKEN: 'xoxb-test',
	LAZY_REX_BOT_TOKEN: 'xoxb-rex',
	STAGING: false
}));

const ok = (body: unknown) =>
	new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });

/** A fake Slack workspace: channel members, plus users Slack refuses to add. */
function fakeSlack(members: Record<string, string[]>, refuse: string[] = []) {
	const calls = mockFetch((url, init) => {
		const method = url.pathname.split('/').pop();
		if (method === 'auth.test') return ok({ ok: true, user_id: 'UBOT' });
		if (method === 'users.info') {
			const id = url.searchParams.get('user')!;
			const bot = id.startsWith('UAPP') || id.startsWith('UBOT');
			return ok({ ok: true, user: { id, is_bot: bot, deleted: id === 'UGONE' } });
		}
		if (method === 'conversations.members') {
			const channel = new URLSearchParams(init?.body as string).get('channel')!;
			const list = members[channel];
			return ok(list ? { ok: true, members: list } : { ok: false, error: 'channel_not_found' });
		}
		if (method === 'conversations.invite') {
			const body = JSON.parse(init?.body as string) as { channel: string; users: string };
			const errors = body.users
				.split(',')
				.filter((u) => refuse.includes(u))
				.map((user) => ({ user, ok: false, error: 'user_is_restricted' }));
			for (const u of body.users.split(','))
				if (!refuse.includes(u)) members[body.channel]!.push(u);
			return ok(errors.length ? { ok: false, error: errors[0]!.error, errors } : { ok: true });
		}
		return undefined;
	});
	return calls;
}

const invites = (calls: ReturnType<typeof mockFetch>) =>
	calls
		.filter((c) => c.url.pathname.endsWith('conversations.invite'))
		.map((c) => c.body as { channel: string; users: string });

describe('Linked Slack channels', () => {
	beforeEach(async () => {
		await resetDatabase();
		resetChannelSync();
		resetPersonCache();
		await updateEventConfig({
			features: { linkChannels: true },
			slackLinkedChannels: 'C0TAILON1, C0BULLET1, C0HELP001'
		});
	});
	afterEach(() => vi.unstubAllGlobals());

	it('reads the channel list loosely and drops junk', () => {
		expect(linkedChannels(' c0tailon1,C0BULLET1  C0HELP001, nope, C0TAILON1')).toEqual([
			'C0TAILON1',
			'C0BULLET1',
			'C0HELP001'
		]);
	});

	it('adds everyone in any linked channel to all the others, both ways', async () => {
		const members = {
			C0TAILON1: ['UBOT', 'UANA', 'UBEN'],
			C0BULLET1: ['UBOT', 'UANA'],
			C0HELP001: ['UBOT', 'UCAT']
		};
		const calls = fakeSlack(members);
		expect(await syncLinkedChannels()).toEqual({ added: 5, refused: [], problems: [] });
		expect(invites(calls)).toEqual([
			{ channel: 'C0TAILON1', users: 'UCAT', force: true },
			{ channel: 'C0BULLET1', users: 'UBEN,UCAT', force: true },
			{ channel: 'C0HELP001', users: 'UANA,UBEN', force: true }
		]);
		// The bot is never invited, and a second run finds nothing to do.
		expect(invites(calls).some((i) => i.users.includes('UBOT'))).toBe(false);
		expect(await syncLinkedChannels()).toBeUndefined();
	});

	it('respects departures from both the original and invited channels across restarts and logins', async () => {
		await updateEventConfig({
			features: { linkChannels: true, inviteMakers: true },
			slackMakersChannel: 'C0TAILON1'
		});
		const members = { C0TAILON1: ['UANA'], C0BULLET1: [], C0HELP001: [] };
		const calls = fakeSlack(members);
		await syncLinkedChannels();
		members.C0TAILON1.pop();
		members.C0HELP001.pop();
		resetChannelSync();
		expect(await syncLinkedChannels()).toBeUndefined();
		members.C0BULLET1.pop();
		await inviteMaker({ id: 'test', slackId: 'UANA' });
		members.C0TAILON1.push('UANA');
		expect(await syncLinkedChannels()).toBeUndefined();
		expect(invites(calls)).toHaveLength(2);
	});

	it('shares a single invitation between concurrent logins and future sweeps', async () => {
		await updateEventConfig({
			features: { linkChannels: true, inviteMakers: true },
			slackMakersChannel: 'C0TAILON1'
		});
		const members = { C0TAILON1: [], C0BULLET1: ['UANA'], C0HELP001: ['UANA'] };
		const calls = fakeSlack(members);
		const maker = { id: 'test', slackId: 'UANA' };
		await Promise.all([inviteMaker(maker), inviteMaker(maker)]);
		expect(invites(calls)).toHaveLength(1);
		members.C0TAILON1.pop();
		await syncLinkedChannels();
		await inviteMaker(maker);
		expect(invites(calls)).toHaveLength(1);
	});

	it('preserves existing choices at upgrade and onboards newcomers afterwards', async () => {
		await db.update(eventConfig).set({ slackBaselinePending: true });
		const members = { C0TAILON1: ['UANA'], C0BULLET1: [], C0HELP001: [] };
		const calls = fakeSlack(members);
		await syncLinkedChannels();
		expect(invites(calls)).toHaveLength(0);
		members.C0TAILON1.push('UBEN');
		await syncLinkedChannels();
		expect(invites(calls).map((i) => i.users)).toEqual(['UBEN', 'UBEN']);
	});

	it('retries only refused accounts after the cooldown', async () => {
		const refuse = ['UBEN'];
		const members = { C0TAILON1: ['UANA', 'UBEN'], C0BULLET1: [], C0HELP001: ['UANA', 'UBEN'] };
		const calls = fakeSlack(members, refuse);
		await syncLinkedChannels();
		members.C0BULLET1.pop();
		resetChannelSync();
		refuse.pop();
		await syncLinkedChannels();
		expect(invites(calls).map((i) => i.users)).toEqual(['UANA,UBEN', 'UBEN']);
	});

	it("skips people Slack won't add instead of retrying them every minute", async () => {
		const members = { C0TAILON1: ['UANA', 'UGUEST'], C0BULLET1: ['UANA'], C0HELP001: ['UANA'] };
		const calls = fakeSlack(members, ['UGUEST']);
		const first = await syncLinkedChannels();
		expect(first).toMatchObject({ added: 0, problems: [] });
		expect(first?.refused).toHaveLength(2);
		expect(await syncLinkedChannels()).toBeUndefined();
		expect(invites(calls)).toHaveLength(2);
	});

	it('does nothing when a channel list fails or the switch is off', async () => {
		const calls = fakeSlack({ C0TAILON1: ['UANA'], C0BULLET1: [] });
		expect(await syncLinkedChannels()).toEqual({
			added: 0,
			refused: [],
			problems: ['C0HELP001: channel_not_found']
		});
		expect(invites(calls)).toHaveLength(0);
		await updateEventConfig({ features: { linkChannels: false } });
		expect(await syncLinkedChannels()).toBeUndefined();
	});

	it('logs a plain summary only when people were added, with no error wording', async () => {
		fakeSlack({ C0TAILON1: ['UANA'], C0BULLET1: [], C0HELP001: ['UANA'] });
		const log = await channelSyncJob();
		expect(log).toEqual({ added: 1 });
		expect(JSON.stringify(log)).not.toMatch(/error|fail/i);
		expect(await channelSyncJob()).toBeUndefined();
	});

	it('never copies bots, apps or deactivated accounts between channels', async () => {
		const members = {
			C0TAILON1: ['UANA', 'UAPPGITHUB', 'UGONE', 'USLACKBOT'],
			C0BULLET1: ['UANA'],
			C0HELP001: ['UANA', 'UAPPZAP']
		};
		const calls = fakeSlack(members);
		expect(await syncLinkedChannels()).toBeUndefined();
		expect(invites(calls)).toHaveLength(0);
		// A person joining later is still copied.
		members.C0HELP001.push('UBEN');
		expect(await syncLinkedChannels()).toEqual({ added: 2, refused: [], problems: [] });
	});
});
