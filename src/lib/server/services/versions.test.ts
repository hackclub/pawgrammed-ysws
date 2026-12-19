import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { db } from '../db';
import { ariDeliveries, projects, users } from '../db/schema';
import { makeUser, resetDatabase } from '../testing/db';
import { mockFetch } from '../testing/fetch';
import { handleAriDelivery } from './ari';
import { connectHackatime, resetHackatimeLink } from './hackatime';
import { encryptStoredDetails, trimAriPayloads } from './privacy';
import {
	listUserProjects,
	projectInput,
	settleBackground,
	submitProject,
	updateProject,
	withdrawProject
} from './projects';
import { countInWindow } from './uploads';

vi.mock('$app/env/private', async (importOriginal) => ({
	...(await importOriginal<Record<string, unknown>>()),
	ARI_BASE_URL: 'https://ari.test',
	ARI_PROGRAM_ID: 'paw',
	ARI_INGEST_SECRET: 'ingest-secret',
	ARI_WEBHOOK_SECRET: 'hook-secret'
}));

const address = {
	name: 'Kid',
	line1: '1 Paw St',
	line2: '',
	city: 'Pune',
	state: 'MH',
	postalCode: '411001',
	country: 'IN'
};
const SHOT = 'https://cdn.hackclub.com/x/shot.png';

function services(extra?: (url: URL) => Promise<void> | void) {
	return mockFetch((url, init) => {
		if (extra) return Promise.resolve(extra(url)).then(() => route(url, init)!);
		return route(url, init);
	});
}
function route(url: URL, init: RequestInit | undefined) {
	if (url.hostname === 'auth.hackclub.com') return Response.json({ result: 'verified_eligible' });
	if (url.hostname === 'api.airtable.com') return Response.json({ id: 'recAAAAAAAAAAAAAA' });
	if (url.hostname === 'ari.test' && init?.method === 'POST')
		return Response.json({ id: 'ship_2' }, { status: 202 });
	if (url.hostname === 'ari.test') return new Response(null);
	return undefined;
}

const decision = (event: string, seconds: number, note = 'Nice!') => ({
	event,
	decision: event.split('.')[1],
	external_id: 'p1',
	review: { approved_seconds: seconds, note_to_maker: note }
});
const deliver = async (id: string, body: Record<string, unknown>) => {
	const outcome = await handleAriDelivery(id, body, body);
	await settleBackground();
	return outcome;
};
const project = async () => (await db.select().from(projects).where(eq(projects.id, 'p1')))[0]!;
const updateInput = (overrides: Record<string, unknown> = {}) =>
	projectInput.parse({
		title: 'Paw Bot 2',
		description: 'Cat facts bot, now with dog facts',
		repoUrl: 'https://github.com/kid/paw-bot',
		demoUrl: 'https://kid.dev',
		screenshotUrl: SHOT,
		aiDeclaration: 'none',
		updateDescription: 'Added dog facts',
		reviewerNote: '',
		hackatimeProjects: ['paw-bot'],
		...overrides
	});

/** A maker whose first ship was approved for 2.5h, with two more hours logged since. */
async function approvedProject() {
	const maker = await makeUser({ birthday: '2010-05-05', address, slackId: 'U123KID' });
	await db.insert(projects).values({
		id: 'p1',
		userId: maker.id,
		title: 'Paw Bot',
		description: 'Cat facts bot',
		repoUrl: 'https://github.com/kid/paw-bot',
		demoUrl: 'https://kid.dev',
		screenshotUrl: SHOT,
		hackatimeProjects: ['paw-bot'],
		secondsLogged: 3 * 3600,
		status: 'submitted',
		submittedAt: new Date(),
		ariShipId: 'ship_1'
	});
	expect(await deliver('d1', decision('review.approved', 2.5 * 3600))).toBe('applied');
	await db
		.update(projects)
		.set({ secondsLogged: 5 * 3600 })
		.where(eq(projects.id, 'p1'));
	return (await db.select().from(users).where(eq(users.id, maker.id)))[0]!;
}

const versions = async (maker: { id: string }) => (await listUserProjects(maker.id))[0]!.versions;

describe('Project versions', () => {
	beforeEach(resetDatabase);
	afterEach(() => vi.unstubAllGlobals());

	it('keeps a first approved ship as v1, the live version', async () => {
		services();
		const maker = await approvedProject();
		expect(await versions(maker)).toMatchObject([
			{ ship: 1, outcome: 'approved', live: true, title: 'Paw Bot', hours: 2.5, note: 'Nice!' }
		]);
	});

	it('puts the approved project back when an update is rejected, and keeps the update', async () => {
		services();
		const maker = await approvedProject();
		await submitProject(maker, 'p1', updateInput());
		expect(await deliver('d2', decision('review.rejected', 0, 'Too small'))).toBe('applied');
		// What everyone else sees is the approved project, not the update nobody approved.
		expect(await project()).toMatchObject({
			status: 'approved',
			ship: 2,
			title: 'Paw Bot',
			description: 'Cat facts bot',
			updateDescription: '',
			approvedMinutes: 150
		});
		expect(await versions(maker)).toMatchObject([
			{
				ship: 2,
				outcome: 'rejected',
				live: false,
				title: 'Paw Bot 2',
				description: 'Cat facts bot, now with dog facts',
				updateDescription: 'Added dog facts',
				note: 'Too small'
			},
			{ ship: 1, outcome: 'approved', live: true, title: 'Paw Bot' }
		]);
	});

	it('makes an approved update the live version and keeps the one before it', async () => {
		services();
		const maker = await approvedProject();
		await submitProject(maker, 'p1', updateInput());
		await deliver('d2', decision('review.approved', 3600, 'Good update'));
		expect(await versions(maker)).toMatchObject([
			{ ship: 2, outcome: 'approved', live: true, title: 'Paw Bot 2', hours: 1 },
			{ ship: 1, outcome: 'approved', live: false, title: 'Paw Bot', hours: 2.5 }
		]);
	});

	it('ships the next update as v3 after a rejected v2', async () => {
		services();
		const maker = await approvedProject();
		await submitProject(maker, 'p1', updateInput());
		await deliver('d2', decision('review.rejected', 0, 'Too small'));
		await submitProject(maker, 'p1', updateInput({ title: 'Paw Bot 3' }));
		expect(await project()).toMatchObject({ status: 'submitted', ship: 3, title: 'Paw Bot 3' });
		await deliver('d3', decision('review.approved', 3600));
		expect((await versions(maker)).map((v) => [v.ship, v.outcome, v.live, v.title])).toEqual([
			[3, 'approved', true, 'Paw Bot 3'],
			[2, 'rejected', false, 'Paw Bot 2'],
			[1, 'approved', false, 'Paw Bot']
		]);
	});

	it('decides a rejected update again on what was reviewed, not on the restored project', async () => {
		services();
		const maker = await approvedProject();
		await submitProject(maker, 'p1', updateInput());
		await deliver('d2', decision('review.rejected', 0, 'Too small'));
		expect(await deliver('d3', { event: 'review.reverted', external_id: 'p1' })).toBe('reopened');
		expect(await project()).toMatchObject({ ship: 2, title: 'Paw Bot 2' });
		expect((await versions(maker)).map((v) => v.ship)).toEqual([1]);
	});

	it('restores the approved project when a resubmitted update is withdrawn', async () => {
		services();
		const maker = await approvedProject();
		await submitProject(maker, 'p1', updateInput());
		await deliver('d2', decision('review.changes', 0, 'Add a README'));
		expect(await project()).toMatchObject({ status: 'changes_requested', title: 'Paw Bot 2' });
		await submitProject(maker, 'p1');
		await withdrawProject(maker, 'p1');
		expect(await project()).toMatchObject({ status: 'approved', ship: 1, title: 'Paw Bot' });
	});

	it('refuses a ship when the project is edited while it is being checked', async () => {
		const maker = await makeUser({
			birthday: '2010-05-05',
			address,
			slackId: 'U123KID',
			hackatimeProjects: [
				{ name: 'paw-bot', totalSeconds: 3 * 3600, languages: [], mostRecentHeartbeat: null }
			]
		});
		const { hackatimeProjects, ...fields } = updateInput({ updateDescription: '' });
		await db.insert(projects).values({
			id: 'p1',
			userId: maker.id,
			...fields,
			hackatimeProjects,
			secondsLogged: 3 * 3600
		});
		let edited = false;
		// The ship checks call out to other services; an edit lands while they are answering.
		services(async (url) => {
			if (edited || url.hostname === 'auth.hackclub.com') return;
			edited = true;
			await updateProject(maker, 'p1', updateInput({ updateDescription: '', title: 'Swapped' }));
		});
		await expect(submitProject(maker, 'p1')).rejects.toThrow(/changed while you were shipping/);
		expect(edited).toBe(true);
		expect(await project()).toMatchObject({ status: 'draft', title: 'Swapped' });
	});
});

describe('Hackatime account lock', () => {
	beforeEach(resetDatabase);
	afterEach(() => vi.unstubAllGlobals());

	const hackatime = (id: number) =>
		mockFetch((url) => {
			if (url.hostname !== 'hackatime.hackclub.com') return undefined;
			if (url.pathname === '/oauth/token') return Response.json({ access_token: 'ht-token' });
			if (url.pathname === '/api/v1/authenticated/me')
				return Response.json({ id, slack_id: 'U1', trust_factor: { trust_level: 'blue' } });
			return Response.json({ projects: [{ name: 'other', total_seconds: 99 * 3600 }] });
		});

	it('refuses a different account once something is shipped, until an admin resets it', async () => {
		const admin = await makeUser();
		const maker = await makeUser({ hackatimeId: '42' });
		await db.insert(projects).values({ id: 'p1', userId: maker.id, title: 'Paw Bot' });
		hackatime(77);
		// Nothing shipped yet: switching accounts is harmless.
		expect(await connectHackatime(maker, 'code')).toEqual({ ok: true });
		await db.update(projects).set({ status: 'approved' }).where(eq(projects.id, 'p1'));
		const [linked] = await db.select().from(users).where(eq(users.id, maker.id));
		hackatime(88);
		expect(await connectHackatime(linked!, 'code')).toEqual({
			ok: false,
			error: 'different_account'
		});
		hackatime(77);
		expect(await connectHackatime(linked!, 'code')).toEqual({ ok: true });

		expect(await resetHackatimeLink(maker.id, admin.id)).toMatchObject({ ok: true });
		const [cleared] = await db.select().from(users).where(eq(users.id, maker.id));
		expect(cleared).toMatchObject({ hackatimeId: null, hackatimeToken: null });
		hackatime(88);
		expect(await connectHackatime(cleared!, 'code')).toEqual({ ok: true });
	});

	it('keeps a flagged account on record', async () => {
		const maker = await makeUser({ hackatimeId: '42', hackatimeBannedAt: new Date() });
		expect(await resetHackatimeLink(maker.id, maker.id)).toMatchObject({ ok: false });
	});
});

describe('Personal details at rest', () => {
	beforeEach(resetDatabase);

	const raw = async (id: string) =>
		(
			await db.execute<{ birthday: string; phone: string; address: string }>(
				sql`select birthday, phone, address from users where id = ${id}`
			)
		)[0]!;

	it('stores birthday, phone and address encrypted and reads them back', async () => {
		const maker = await makeUser({ birthday: '2010-05-05', phone: '+91 98765', address });
		const stored = await raw(maker.id);
		for (const value of Object.values(stored)) expect(value).toMatch(/^v1\./);
		expect(JSON.stringify(stored)).not.toMatch(/2010|98765|Paw St/);
		const [back] = await db.select().from(users).where(eq(users.id, maker.id));
		expect(back).toMatchObject({ birthday: '2010-05-05', phone: '+91 98765', address });
	});

	it('encrypts rows saved before encryption, without changing what they say', async () => {
		const maker = await makeUser();
		await db.execute(
			sql`update users set birthday = '2011-01-02', address = ${JSON.stringify(address)} where id = ${maker.id}`
		);
		// Still readable as it is, then sealed by the start-up pass.
		expect((await db.select().from(users).where(eq(users.id, maker.id)))[0]!.address).toEqual(
			address
		);
		expect(await encryptStoredDetails()).toEqual({ sealed: 2 });
		expect((await raw(maker.id)).address).toMatch(/^v1\./);
		expect((await db.select().from(users).where(eq(users.id, maker.id)))[0]).toMatchObject({
			birthday: '2011-01-02',
			address
		});
		expect(await encryptStoredDetails()).toEqual({ sealed: 0 });
	});

	it('empties old review webhooks but keeps a held approval', async () => {
		const body = {
			event: 'review.approved',
			maker: { address: '1 Paw St, Pune, a long way away' }
		};
		const old = sql`now() - interval '40 days'`;
		await db.insert(ariDeliveries).values([
			{ deliveryId: 'old', event: 'review.approved', outcome: 'applied', payload: body },
			{ deliveryId: 'held', event: 'review.approved', outcome: 'held_ineligible', payload: body },
			{ deliveryId: 'new', event: 'review.approved', outcome: 'applied', payload: body }
		]);
		await db.execute(
			sql`update ari_deliveries set created_at = ${old} where delivery_id in ('old', 'held')`
		);
		expect(await trimAriPayloads()).toEqual({ trimmed: 1 });
		const rows = await db.select().from(ariDeliveries);
		const payload = (id: string) => rows.find((r) => r.deliveryId === id)!.payload;
		expect(payload('old')).toEqual({});
		expect(payload('held')).toEqual(body);
		expect(payload('new')).toEqual(body);
		expect(await trimAriPayloads()).toEqual({ trimmed: 0 });
	});

	it('counts uploads in the database, and starts again when the window ends', async () => {
		expect(await countInWindow('k', 60_000)).toBe(1);
		expect(await countInWindow('k', 60_000)).toBe(2);
		await db.execute(sql`update rate_counters set reset_at = now() - interval '1 second'`);
		expect(await countInWindow('k', 60_000)).toBe(1);
	});
});
