import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '../db';
import { notifications, projects, users, yswsSubmissions } from '../db/schema';
import { decrypt, encrypt } from '../crypto';
import { makeUser, resetDatabase } from '../testing/db';
import { mockFetch } from '../testing/fetch';
import { eligibilityProblem } from './eligibility';
import {
	checkBanBySlack,
	connectHackatime,
	refreshHackatimeIfStale,
	sweepHackatimeBans
} from './hackatime';
import { pushSubmission } from './submissions';

function hackatime(opts: { trust?: string; id?: number; projectsStatus?: number }) {
	return mockFetch((url) => {
		if (url.hostname !== 'hackatime.hackclub.com') return undefined;
		if (url.pathname === '/oauth/token') return Response.json({ access_token: 'ht-token' });
		if (url.pathname === '/api/v1/authenticated/me') {
			return Response.json({
				id: opts.id ?? 42,
				slack_id: 'U1',
				github_username: 'kid',
				trust_factor: { trust_level: opts.trust ?? 'blue' }
			});
		}
		if (url.pathname === '/api/v1/authenticated/projects') {
			if (opts.projectsStatus) return new Response('restricted', { status: opts.projectsStatus });
			return Response.json({
				projects: [{ name: 'paw-bot', total_seconds: 7200, languages: ['TS'] }]
			});
		}
		return undefined;
	});
}

describe('Hackatime', () => {
	beforeEach(resetDatabase);
	afterEach(() => vi.unstubAllGlobals());

	it('connects, stores the token encrypted and counts from the event start', async () => {
		const user = await makeUser();
		const calls = hackatime({});
		expect(await connectHackatime(user, 'code')).toEqual({ ok: true });
		const [after] = await db.select().from(users).where(eq(users.id, user.id));
		expect(after!.hackatimeToken).not.toBe('ht-token');
		expect(decrypt(after!.hackatimeToken)).toBe('ht-token');
		expect(after!.hackatimeSeconds).toBe(7200);
		const projectsCall = calls.find((c) => c.url.pathname === '/api/v1/authenticated/projects')!;
		expect(projectsCall.url.searchParams.get('start_date')).toBe('2026-12-20');
	});

	it('pulls new Hackatime projects on a page load once the list is a minute old', async () => {
		// Connected before starting a new Hackatime project: only paw-bot is saved yet.
		const user = await makeUser({
			hackatimeToken: encrypt('t'),
			hackatimeProjects: [],
			hackatimeSyncedAt: new Date(Date.now() - 2 * 60_000)
		});
		const [draft] = await db
			.insert(projects)
			.values({ id: 'p_refresh', userId: user.id, title: 'pet', hackatimeProjects: ['paw-bot'] })
			.returning();
		const calls = hackatime({});
		const fresh = await refreshHackatimeIfStale(user);
		expect(fresh.hackatimeProjects.map((p) => p.name)).toEqual(['paw-bot']);
		const [after] = await db.select().from(users).where(eq(users.id, user.id));
		expect(after!.hackatimeProjects.map((p) => p.name)).toEqual(['paw-bot']);
		expect(after!.hackatimeSyncedAt!.getTime()).toBeGreaterThan(Date.now() - 10_000);
		const [p] = await db.select().from(projects).where(eq(projects.id, draft!.id));
		expect(p!.secondsLogged).toBe(7200);

		// Within the minute, page loads use the saved list without asking Hackatime again.
		const before = calls.length;
		expect(await refreshHackatimeIfStale(after!)).toBe(after);
		expect(calls.length).toBe(before);
	});

	it("doesn't refresh banned or unconnected makers", async () => {
		const calls = hackatime({});
		const unconnected = await makeUser();
		const banned = await makeUser({ hackatimeToken: encrypt('t'), hackatimeBannedAt: new Date() });
		expect(await refreshHackatimeIfStale(unconnected)).toBe(unconnected);
		expect(await refreshHackatimeIfStale(banned)).toBe(banned);
		expect(calls).toHaveLength(0);
	});

	it('the ban sweep leaves the project sync time alone', async () => {
		const user = await makeUser({ hackatimeToken: encrypt('t') });
		hackatime({});
		await sweepHackatimeBans();
		const [after] = await db.select().from(users).where(eq(users.id, user.id));
		expect(after!.hackatimeCheckedAt).not.toBeNull();
		expect(after!.hackatimeSyncedAt).toBeNull();
	});

	it('refuses and marks red (convicted) accounts', async () => {
		const user = await makeUser();
		hackatime({ trust: 'red' });
		expect(await connectHackatime(user, 'code')).toEqual({ ok: false, error: 'hackatime_banned' });
		const [after] = await db.select().from(users).where(eq(users.id, user.id));
		expect(after!.hackatimeBannedAt).not.toBeNull();
		expect(after!.hackatimeToken).toBeNull();
	});

	it('treats a refused projects call as a ban', async () => {
		const user = await makeUser();
		hackatime({ projectsStatus: 401 });
		expect(await connectHackatime(user, 'code')).toEqual({ ok: false, error: 'hackatime_banned' });
	});

	it('allows one Tailon account per Hackatime account', async () => {
		await makeUser({ hackatimeId: '42' });
		const user = await makeUser();
		hackatime({ id: 42 });
		expect(await connectHackatime(user, 'code')).toEqual({
			ok: false,
			error: 'account_already_linked'
		});
	});

	it('the sweep bans newly red accounts and clears ones Hackatime cleared', async () => {
		const flagged = await makeUser({ hackatimeToken: encrypt('t1') });
		const cleared = await makeUser({
			hackatimeId: '2',
			hackatimeToken: encrypt('t2'),
			hackatimeBannedAt: new Date()
		});
		mockFetch((url, init) => {
			const token = new Headers(init?.headers).get('authorization');
			if (url.pathname === '/api/v1/authenticated/me') {
				return Response.json({
					id: token === 'Bearer t1' ? 1 : 2,
					trust_factor: { trust_level: token === 'Bearer t1' ? 'red' : 'green' }
				});
			}
			return undefined;
		});
		const summary = await sweepHackatimeBans();
		expect(summary).toMatchObject({ checked: 2, banned: 1, unbanned: 1 });
		const [a] = await db.select().from(users).where(eq(users.id, flagged.id));
		const [b] = await db.select().from(users).where(eq(users.id, cleared.id));
		expect(a!.hackatimeBannedAt).not.toBeNull();
		expect(b!.hackatimeBannedAt).toBeNull();
	});

	it('keeps a ban when the person links a different, clean Hackatime account', async () => {
		const user = await makeUser({ hackatimeId: '7', hackatimeBannedAt: new Date() });
		hackatime({ id: 99, trust: 'green' });
		expect(await connectHackatime(user, 'code')).toEqual({ ok: false, error: 'hackatime_banned' });
		const [after] = await db.select().from(users).where(eq(users.id, user.id));
		expect(after!.hackatimeBannedAt).not.toBeNull();
		expect(after!.hackatimeId).toBe('7');
	});

	it('a ban on first connect sticks when a second, clean account is linked', async () => {
		let user = await makeUser();
		hackatime({ id: 7, trust: 'red' });
		expect(await connectHackatime(user, 'code')).toEqual({ ok: false, error: 'hackatime_banned' });
		[user] = (await db.select().from(users).where(eq(users.id, user.id))) as [typeof user];
		expect(user.hackatimeId).toBe('7');

		vi.unstubAllGlobals();
		hackatime({ id: 99, trust: 'green' });
		expect(await connectHackatime(user, 'code')).toEqual({ ok: false, error: 'hackatime_banned' });
		const [after] = await db.select().from(users).where(eq(users.id, user.id));
		expect(after).toMatchObject({ hackatimeId: '7', hackatimeToken: null });
		expect(after!.hackatimeBannedAt).not.toBeNull();
		expect(await sweepHackatimeBans()).toMatchObject({ unbanned: 0 });
	});

	it('a banned maker with no flagged account on record cannot link one', async () => {
		const user = await makeUser({ hackatimeBannedAt: new Date() });
		hackatime({ id: 99, trust: 'green' });
		expect(await connectHackatime(user, 'code')).toEqual({ ok: false, error: 'hackatime_banned' });
	});

	it('the sweep never lifts a ban for an account other than the flagged one', async () => {
		const user = await makeUser({
			hackatimeId: '7',
			hackatimeToken: encrypt('t3'),
			hackatimeBannedAt: new Date()
		});
		mockFetch((url) =>
			url.pathname === '/api/v1/authenticated/me'
				? Response.json({ id: 99, trust_factor: { trust_level: 'green' } })
				: undefined
		);
		expect(await sweepHackatimeBans()).toMatchObject({ unbanned: 0 });
		const [after] = await db.select().from(users).where(eq(users.id, user.id));
		expect(after!.hackatimeBannedAt).not.toBeNull();
	});

	it('makes makers who revoke their Hackatime login reconnect before shipping or ordering', async () => {
		const user = await makeUser({ hackatimeId: '5', hackatimeToken: encrypt('gone') });
		mockFetch((url) =>
			url.pathname === '/api/v1/authenticated/me'
				? new Response('nope', { status: 401 })
				: undefined
		);
		expect(await sweepHackatimeBans()).toMatchObject({ revoked: 1, banned: 0 });
		const [after] = await db.select().from(users).where(eq(users.id, user.id));
		expect(after!.hackatimeToken).toBeNull();
		expect(after!.hackatimeBannedAt).toBeNull();
		expect(eligibilityProblem(after!)).toMatch(/Hackatime login expired/);
	});

	it("doesn't send anyone a notification about a ban", async () => {
		await makeUser({ email: 'admin@example.test', role: 'admin' });
		await makeUser({ hackatimeId: '1', hackatimeToken: encrypt('t1') });
		mockFetch((url) =>
			url.pathname === '/api/v1/authenticated/me'
				? Response.json({ id: 1, trust_factor: { trust_level: 'red' } })
				: undefined
		);
		expect(await sweepHackatimeBans()).toMatchObject({ banned: 1 });
		expect(await db.select().from(notifications)).toHaveLength(0);
	});

	it("never sends a banned maker's project to Airtable", async () => {
		const maker = await makeUser({ hackatimeId: '1', hackatimeToken: encrypt('t1') });
		await db.insert(projects).values([
			{ id: 'old', userId: maker.id, title: 'Old Bot', status: 'approved', approvedMinutes: 120 },
			{ id: 'new', userId: maker.id, title: 'New Bot', status: 'approved', approvedMinutes: 120 }
		]);
		await db.insert(yswsSubmissions).values([
			{ id: 's1', projectId: 'old', state: 'sent', recordId: 'recAAAAAAAAAAAAAA' },
			{ id: 's2', projectId: 'new', state: 'queued' }
		]);
		const calls = mockFetch((url) =>
			url.pathname === '/api/v1/authenticated/me'
				? Response.json({ id: 1, trust_factor: { trust_level: 'red' } })
				: undefined
		);
		await sweepHackatimeBans();

		expect(await pushSubmission('s2')).toMatchObject({ state: 'blocked' });
		expect(calls.some((c) => c.url.hostname === 'api.airtable.com')).toBe(false);
	});
});

/** Hackatime's public trust lookup by Slack ID: `levels` maps Slack ID to a trust level. */
function trustBySlack(levels: Record<string, string>) {
	return mockFetch((url) => {
		const m = /^\/api\/v1\/users\/([^/]+)\/trust_factor$/.exec(url.pathname);
		if (url.hostname !== 'hackatime.hackclub.com' || !m) return undefined;
		const level = levels[m[1]!] ?? 'none';
		if (level === 'down') return new Response('oops', { status: 502 });
		if (level === 'none') return Response.json({ error: 'User not found' }, { status: 404 });
		return Response.json({ trust_level: level, trust_value: 0 });
	});
}

describe('Hackatime bans by Slack ID', () => {
	beforeEach(resetDatabase);
	afterEach(() => vi.unstubAllGlobals());

	const banOf = async (id: string) =>
		(await db.select().from(users).where(eq(users.id, id)))[0]!.hackatimeBannedAt;

	it('catches a red account at login, before Hackatime is connected', async () => {
		const user = await makeUser({ slackId: 'UBAD' });
		trustBySlack({ UBAD: 'red' });
		expect(await checkBanBySlack(user)).toBe(true);
		expect(await banOf(user.id)).not.toBeNull();
	});

	it('lets clean, unknown and unreachable lookups through without banning', async () => {
		const clean = await makeUser({ slackId: 'UOK' });
		const unknown = await makeUser({ slackId: 'UNEW' });
		const down = await makeUser({ slackId: 'UDOWN' });
		const noSlack = await makeUser();
		trustBySlack({ UOK: 'green', UDOWN: 'down' });
		for (const u of [clean, unknown, down, noSlack]) {
			expect(await checkBanBySlack(u)).toBe(false);
			expect(await banOf(u.id)).toBeNull();
		}
	});

	it('the sweep bans and clears makers who never connected, by Slack ID', async () => {
		const flagged = await makeUser({ slackId: 'UBAD' });
		const cleared = await makeUser({ slackId: 'UOK', hackatimeBannedAt: new Date() });
		const gone = await makeUser({ slackId: 'UGONE', hackatimeBannedAt: new Date() });
		trustBySlack({ UBAD: 'red', UOK: 'blue' });
		const summary = await sweepHackatimeBans();
		expect(summary).toMatchObject({ banned: 1, unbanned: 1 });
		expect(await banOf(flagged.id)).not.toBeNull();
		expect(await banOf(cleared.id)).toBeNull();
		// No Hackatime account any more isn't a clearance.
		expect(await banOf(gone.id)).not.toBeNull();
	});

	it('the sweep checks each unconnected maker at most hourly', async () => {
		await makeUser({ slackId: 'UOK' });
		const calls = trustBySlack({ UOK: 'green' });
		await sweepHackatimeBans();
		await sweepHackatimeBans();
		expect(calls.filter((c) => c.url.pathname.endsWith('/trust_factor'))).toHaveLength(1);
	});

	it('never lifts a ban while the Slack-linked account is still red', async () => {
		const maker = await makeUser({
			slackId: 'UBAD',
			hackatimeId: '2',
			hackatimeToken: encrypt('t2'),
			hackatimeBannedAt: new Date()
		});
		mockFetch((url) => {
			if (url.pathname === '/api/v1/authenticated/me')
				return Response.json({ id: 2, trust_factor: { trust_level: 'green' } });
			if (url.pathname === '/api/v1/users/UBAD/trust_factor')
				return Response.json({ trust_level: 'red' });
			return undefined;
		});
		const summary = await sweepHackatimeBans();
		expect(summary.unbanned).toBe(0);
		expect(await banOf(maker.id)).not.toBeNull();
	});
});
