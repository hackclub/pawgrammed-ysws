import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { db } from '../db';
import { notifications, pawsLedger, projects, users, yswsSubmissions } from '../db/schema';
import { makeUser, resetDatabase } from '../testing/db';
import { mockFetch } from '../testing/fetch';
import { handleAriDelivery } from './ari';
import { getEventConfig, updateEventConfig } from './config';
import { balanceOf, pawsForMinutes } from './paws';
import { projectInput, settleBackground, submitProject, withdrawProject } from './projects';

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

function services() {
	return mockFetch((url, init) => {
		if (url.hostname === 'auth.hackclub.com') return Response.json({ result: 'verified_eligible' });
		if (url.hostname === 'api.airtable.com' && init?.method === 'POST')
			return Response.json({ id: 'recAAAAAAAAAAAAAA' });
		if (url.hostname === 'api.airtable.com') return Response.json({ id: 'recAAAAAAAAAAAAAA' });
		if (url.hostname === 'ari.test' && init?.method === 'POST')
			return Response.json({ id: 'ship_2' }, { status: 202 });
		if (url.hostname === 'ari.test') return new Response(null);
		return undefined;
	});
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

/** A maker whose first ship was approved by Ari. */
async function approvedProject(approvedHours = 2.5, loggedHours = 3) {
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
		secondsLogged: loggedHours * 3600,
		status: 'submitted',
		submittedAt: new Date(),
		ariShipId: 'ship_1'
	});
	expect(await deliver('d1', decision('review.approved', approvedHours * 3600))).toBe('applied');
	const [me] = await db.select().from(users).where(eq(users.id, maker.id));
	return me!;
}

async function logNewWork(seconds: number) {
	await db
		.update(projects)
		.set({ secondsLogged: (await project()).creditedSeconds + seconds })
		.where(eq(projects.id, 'p1'));
}

const pawsFor = async (minutes: number) =>
	pawsForMinutes(minutes, (await getEventConfig()).multiplier);

describe('Re-shipping an approved project', () => {
	beforeEach(resetDatabase);
	afterEach(() => vi.unstubAllGlobals());

	it('needs an hour of new work and a note on what is new', async () => {
		services();
		const maker = await approvedProject();
		await expect(submitProject(maker, 'p1')).rejects.toThrow(/already been approved/);
		await logNewWork(59 * 60);
		await expect(submitProject(maker, 'p1', updateInput())).rejects.toThrow(/59 minutes/);
		await logNewWork(61 * 60);
		await expect(
			submitProject(maker, 'p1', updateInput({ updateDescription: '' }))
		).rejects.toThrow(/what's new/);
		expect(await project()).toMatchObject({ status: 'approved', title: 'Paw Bot', ship: 1 });
	});

	it('sends the update to Ari and counts only its new hours, in a record of its own', async () => {
		const calls = services();
		const maker = await approvedProject();
		await logNewWork(90 * 60);
		const shipped = await submitProject(maker, 'p1', updateInput());
		expect(shipped).toMatchObject({
			status: 'submitted',
			ship: 2,
			bankedMinutes: 150,
			approvedMinutes: 150,
			title: 'Paw Bot 2',
			hackatimeProjects: ['paw-bot']
		});
		const sent = calls.find((c) => c.url.hostname === 'ari.test' && c.method === 'POST')!;
		expect(sent.body).toMatchObject({
			external_id: 'p1',
			is_update: true,
			update_message: 'Added dog facts',
			meta: { 'Update ship': '2', 'Hours approved on earlier ships': '2.5' }
		});

		expect(await deliver('d2', decision('review.approved', 3600, 'Good update'))).toBe('applied');
		expect(await project()).toMatchObject({ status: 'approved', approvedMinutes: 210, ship: 2 });
		expect(await balanceOf(db, maker.id)).toBe(await pawsFor(210));

		const subs = await db.select().from(yswsSubmissions).orderBy(yswsSubmissions.ship);
		expect(subs.map((s) => [s.ship, s.minutes, s.earlierMinutes])).toEqual([
			[1, 150, 0],
			[2, 60, 150]
		]);
		expect(subs[1]!.loggedSeconds).toBe(90 * 60);
		const posts = calls.filter((c) => c.url.hostname === 'api.airtable.com' && c.method === 'POST');
		const fields = (posts.at(-1)!.body as { fields: Record<string, unknown> }).fields;
		expect(fields['Optional - Override Hours Spent']).toBe(1);
		expect(fields['Optional - Override Hours Spent Justification']).toMatch(
			/^\[UPDATE SHIP - NOT A DUPLICATE\]\nUpdate ship 2 .* 2\.5h .*\nWhat's new: Added dog facts/
		);
		expect(fields['Optional - Override Duplicate Justification']).toMatch(/Update ship 2/);
	});

	it('keeps 50 paws for ten hours and adds only four for the next hour at the new rate', async () => {
		services();
		const maker = await approvedProject(10, 10);
		expect(await balanceOf(db, maker.id)).toBe(50);
		await updateEventConfig({ multiplier: 0.8 });
		await logNewWork(3600);
		await submitProject(maker, 'p1', updateInput());
		expect(await deliver('d2', decision('review.approved', 3600))).toBe('applied');
		expect(await balanceOf(db, maker.id)).toBe(54);
		const rows = await db.select().from(pawsLedger).orderBy(pawsLedger.createdAt);
		expect(rows.map((r) => r.delta)).toEqual([50, 4]);
		const notes = await db
			.select()
			.from(notifications)
			.where(eq(notifications.title, 'Update approved'));
		expect(notes[0]?.message).toContain('+4 paws');
		await updateEventConfig({ multiplier: 2 });
		expect(await deliver('d3', decision('review.approved', 1800))).toBe('applied');
		expect(await balanceOf(db, maker.id)).toBe(52);
		expect(await deliver('d4', { event: 'review.reverted', external_id: 'p1' })).toBe('reopened');
		expect(await balanceOf(db, maker.id)).toBe(50);
	});

	it('refuses updates while update ships are switched off', async () => {
		services();
		const maker = await approvedProject();
		await logNewWork(2 * 3600);
		await updateEventConfig({ features: { updateShips: false } });
		await expect(submitProject(maker, 'p1', updateInput())).rejects.toThrow(/paused/);
	});

	it('keeps the earlier approval when an update is rejected', async () => {
		services();
		const maker = await approvedProject();
		await updateEventConfig({ multiplier: 0.8 });
		await logNewWork(2 * 3600);
		await submitProject(maker, 'p1', updateInput());
		expect(await deliver('d2', decision('review.rejected', 0, 'Too small'))).toBe('applied');
		expect(await project()).toMatchObject({ status: 'approved', approvedMinutes: 150 });
		expect(await balanceOf(db, maker.id)).toBe(13);
		const subs = await db.select().from(yswsSubmissions);
		expect(subs).toHaveLength(1);
		expect(subs[0]).toMatchObject({ ship: 1, state: 'sent' });
	});

	it('rolls back only the update when Ari reverts it', async () => {
		services();
		const maker = await approvedProject();
		await logNewWork(2 * 3600);
		await submitProject(maker, 'p1', updateInput());
		await deliver('d2', decision('review.approved', 2 * 3600));
		expect(await deliver('d3', { event: 'review.reverted', external_id: 'p1' })).toBe('reopened');
		// A revert is final in Ari: the update goes back to the maker, earlier hours stay.
		expect(await project()).toMatchObject({
			status: 'changes_requested',
			approvedMinutes: 150,
			ship: 2
		});
		expect(await balanceOf(db, maker.id)).toBe(await pawsFor(150));
		await settleBackground();
		const state = async (ship: number) =>
			(
				await db
					.select()
					.from(yswsSubmissions)
					.where(and(eq(yswsSubmissions.projectId, 'p1'), eq(yswsSubmissions.ship, ship)))
			)[0]!.state;
		expect(await state(1)).toBe('sent');
		expect(await state(2)).toBe('revoked');
	});

	it('puts the approved project back as it was when an update is withdrawn', async () => {
		services();
		const maker = await approvedProject();
		await logNewWork(2 * 3600);
		await submitProject(maker, 'p1', updateInput());
		await withdrawProject(maker, 'p1');
		expect(await project()).toMatchObject({
			status: 'approved',
			ship: 1,
			title: 'Paw Bot',
			description: 'Cat facts bot',
			approvedMinutes: 150,
			ariShipId: null
		});
		expect(await balanceOf(db, maker.id)).toBe(await pawsFor(150));
	});
});
