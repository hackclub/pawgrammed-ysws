import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db } from '../db';
import {
	ariDeliveries,
	notifications,
	projectEvents,
	projects,
	users,
	yswsSubmissions
} from '../db/schema';
import { makeUser, resetDatabase } from '../testing/db';
import { mockFetch } from '../testing/fetch';
import {
	approvedMinutesFrom,
	deliveryCreatedAt,
	ingestHeaders,
	justificationFrom,
	signDelivery,
	verifyDelivery
} from '../integrations/ari';
import { applyHeldApproval, handleAriDelivery } from './ari';
import { balanceOf } from './paws';
import {
	ariShipFor,
	deleteProject,
	reviewProject,
	sendToAri,
	settleBackground,
	submitProject
} from './projects';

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

async function seed(status: 'draft' | 'submitted' = 'submitted') {
	const admin = await makeUser({ email: 'reviewer@example.test', role: 'admin' });
	const maker = await makeUser({ birthday: '2010-05-05', address, slackId: 'U123KID' });
	await db.insert(projects).values({
		id: 'p1',
		userId: maker.id,
		title: 'Paw Bot',
		description: 'Cat facts bot',
		repoUrl: 'https://github.com/kid/paw-bot',
		demoUrl: 'https://kid.dev',
		screenshotUrl: 'https://cdn.hackclub.com/x/shot.png',
		hackatimeProjects: ['paw-bot'],
		secondsLogged: 3 * 3600,
		status,
		submittedAt: status === 'submitted' ? new Date() : null,
		ariShipId: status === 'submitted' ? 'ship_1' : null
	});
	return { admin, maker };
}

function services(ari: (path: string, body: unknown) => Response = () => new Response(null)) {
	return mockFetch((url, init) => {
		if (url.hostname === 'auth.hackclub.com') return Response.json({ result: 'verified_eligible' });
		if (url.hostname === 'api.airtable.com' && init?.method === 'POST')
			return Response.json({ id: 'recAAAAAAAAAAAAAA' });
		if (url.hostname === 'api.airtable.com' && init?.method === 'DELETE')
			return Response.json({ deleted: true });
		if (url.hostname === 'api.airtable.com' && init?.method === 'PATCH')
			return Response.json({ id: 'recAAAAAAAAAAAAAA' });
		if (url.hostname === 'ari.test')
			return ari(url.pathname, JSON.parse(typeof init?.body === 'string' ? init.body : 'null'));
		return undefined;
	});
}

const approved = (overrides: Record<string, unknown> = {}) => ({
	event: 'review.approved',
	decision: 'approved',
	id: 'ship_1',
	external_id: 'p1',
	review: {
		approved_seconds: 2.5 * 3600,
		note_to_maker: 'Nice bot!',
		audit_note: 'Checked commits.',
		justification: {
			hackatime_projects: 'paw-bot 12/15/2026-12/22/2026',
			technical_features: 'Slack bot with caching',
			deflation_reason: 'Cut from 3h to 2.5h: idle time.'
		},
		reviewer: { email: 'Reviewer@example.test' }
	},
	...overrides
});

const deliver = async (id: string, body: Record<string, unknown>) => {
	const outcome = await handleAriDelivery(id, body, body);
	await settleBackground();
	return outcome;
};

describe('Ari signatures', () => {
	it('signs ingest requests over "<timestamp>.<body>"', () => {
		const h = ingestHeaders('s3cret', '{"a":1}', 1_700_000_000_000);
		expect(h['X-Ari-Timestamp']).toBe('1700000000');
		expect(h['X-Ari-Signature']).toBe(
			createHmac('sha256', 's3cret').update('1700000000.{"a":1}').digest('hex')
		);
	});

	it('accepts only fresh, correctly signed deliveries', () => {
		const raw = '{"event":"review.approved"}';
		const now = 1_700_000_000;
		const headers = (sig: string, ts = String(now)) =>
			new Headers({ 'x-ari-signature': sig, 'x-ari-timestamp': ts, 'x-ari-delivery-id': 'd1' });
		const good = signDelivery('hook', String(now), 'd1', raw);
		expect(verifyDelivery(raw, headers(good), 'hook', now)).toEqual({ ok: true, deliveryId: 'd1' });
		expect(verifyDelivery(`${raw} `, headers(good), 'hook', now)).toMatchObject({
			reason: 'bad_signature'
		});
		expect(verifyDelivery(raw, headers(good), 'other', now)).toMatchObject({
			reason: 'bad_signature'
		});
		expect(verifyDelivery(raw, headers(good), 'hook', now + 301)).toMatchObject({
			reason: 'stale'
		});
		expect(verifyDelivery(raw, new Headers(), 'hook', now)).toMatchObject({
			reason: 'missing_headers'
		});
	});

	it('reads approved time from seconds first and keeps the justification as text', () => {
		expect(approvedMinutesFrom({ review: { approved_seconds: 5430, approved_minutes: 1 } })).toBe(
			91
		);
		expect(approvedMinutesFrom({ review: { approved_hours: 2 } })).toBe(120);
		expect(approvedMinutesFrom({})).toBe(0);
		expect(justificationFrom({ review: { justification: {} } })).toBeNull();
		expect(
			justificationFrom({
				review: { justification: { lapse_links: ['https://a', 'https://b'], hackatime_user_id: 7 } }
			})
		).toEqual({ source: 'ari', lapseLinks: 'https://a, https://b', hackatimeUserId: '7' });
	});
});

describe('Ari reviews', () => {
	beforeEach(resetDatabase);
	afterEach(() => vi.unstubAllGlobals());

	it('ships to Ari with a signed request and remembers the ship', async () => {
		const { maker } = await seed('draft');
		const calls = services(() => Response.json({ id: 'ship_9' }, { status: 202 }));
		const [me] = await db.select().from(users).where(eq(users.id, maker.id));
		const shipped = await submitProject(me!, 'p1');
		expect(shipped).toMatchObject({ status: 'submitted', ariShipId: 'ship_9' });
		const sent = calls.find((c) => c.url.hostname === 'ari.test')!;
		expect(sent.url.pathname).toBe('/api/ingest/paw');
		expect(sent.body).toMatchObject({
			external_id: 'p1',
			maker: { email: maker.email, slack_id: 'U123KID' },
			repo_url: 'https://github.com/kid/paw-bot',
			demo_url: 'https://kid.dev',
			thumbnail_url: 'https://cdn.hackclub.com/x/shot.png',
			hackatime_projects: ['paw-bot'],
			track: 'software'
		});
	});

	it("puts the project back when Ari won't take the ship", async () => {
		const { maker } = await seed('draft');
		services(() => Response.json({ error: 'invalid_payload', field: 'demo_url' }, { status: 422 }));
		await expect(submitProject(maker, 'p1')).rejects.toThrow(/demo_url/);
		const [row] = await db.select().from(projects).where(eq(projects.id, 'p1'));
		expect(row).toMatchObject({ status: 'draft', ariShipId: null });
	});

	it('needs a linked Slack account to ship', async () => {
		const { maker } = await seed('draft');
		await db.update(users).set({ slackId: null }).where(eq(users.id, maker.id));
		services();
		const [me] = await db.select().from(users).where(eq(users.id, maker.id));
		await expect(submitProject(me!, 'p1')).rejects.toThrow(/Slack/);
	});

	it('applies an approval once, with paws, the reviewer and the Airtable deflation', async () => {
		const { admin, maker } = await seed();
		const calls = services();
		expect(await deliver('d1', approved())).toBe('applied');
		expect(await deliver('d1', approved())).toBe('duplicate');

		const [row] = await db.select().from(projects).where(eq(projects.id, 'p1'));
		expect(row).toMatchObject({
			status: 'approved',
			approvedMinutes: 150,
			noteToMaker: 'Nice bot!',
			reviewerId: admin.id,
			ariShipId: null
		});
		expect(await balanceOf(db, maker.id)).toBeGreaterThan(0);
		const fields = (
			calls.find((c) => c.url.hostname === 'api.airtable.com' && c.method === 'POST')!.body as {
				fields: Record<string, unknown>;
			}
		).fields;
		expect(fields['Justification - Deflation Justification']).toBe(
			'Cut from 3h to 2.5h: idle time.'
		);
		expect(fields['Justification - Specific Technical Features']).toBe('Slack bot with caching');
		const notes = await db.select().from(projectEvents).where(eq(projectEvents.type, 'note'));
		expect(notes[0]).toMatchObject({
			internal: true,
			message: 'Ari reviewer note: Checked commits.'
		});
	});

	it('sends a reverted decision back to the maker: a revert is final in Ari', async () => {
		const { maker } = await seed();
		services();
		await deliver('d1', approved());
		expect(await balanceOf(db, maker.id)).toBeGreaterThan(0);
		const reverted = {
			event: 'review.reverted',
			external_id: 'p1',
			review: { note_to_maker: 'The demo link is broken.' }
		};
		expect(await deliver('d2', reverted)).toBe('reopened');
		await settleBackground();
		const [back] = await db.select().from(projects).where(eq(projects.id, 'p1'));
		expect(back).toMatchObject({
			status: 'changes_requested',
			approvedMinutes: 0,
			noteToMaker: 'The demo link is broken.',
			ariShipId: null
		});
		expect(await balanceOf(db, maker.id)).toBe(0);
		const [sub] = await db
			.select()
			.from(yswsSubmissions)
			.where(eq(yswsSubmissions.projectId, 'p1'));
		expect(sub!.state).toBe('revoked');
	});

	it('requests changes with a fallback note, and rolls back on a requeue', async () => {
		const { maker } = await seed();
		services();
		await deliver('d1', approved());
		expect(await balanceOf(db, maker.id)).toBeGreaterThan(0);

		expect(await deliver('d2', { event: 'review.requeued', external_id: 'p1' })).toBe('reopened');
		await settleBackground();
		const [reopened] = await db.select().from(projects).where(eq(projects.id, 'p1'));
		expect(reopened).toMatchObject({ status: 'submitted', approvedMinutes: 0 });
		expect(await balanceOf(db, maker.id)).toBe(0);
		const [sub] = await db
			.select()
			.from(yswsSubmissions)
			.where(eq(yswsSubmissions.projectId, 'p1'));
		expect(sub!.state).toBe('revoked');

		const changes = approved({
			event: 'review.changes',
			decision: 'changes',
			review: { approved_seconds: 3600, note_to_maker: null }
		});
		expect(await deliver('d3', changes)).toBe('applied');
		const [after] = await db.select().from(projects).where(eq(projects.id, 'p1'));
		expect(after!.status).toBe('changes_requested');
		expect(after!.noteToMaker).toMatch(/asked for some changes/);
		expect(await balanceOf(db, maker.id)).toBe(0);
	});

	it('holds an approval for an ineligible maker instead of paying out', async () => {
		const { maker } = await seed();
		mockFetch((url) =>
			url.hostname === 'auth.hackclub.com'
				? Response.json({ result: 'verified_but_over_18' })
				: undefined
		);
		expect(await deliver('d1', approved())).toBe('held_ineligible');
		const [row] = await db.select().from(projects).where(eq(projects.id, 'p1'));
		expect(row!.status).toBe('submitted');
		expect(await balanceOf(db, maker.id)).toBe(0);
	});

	it('records deliveries for unknown projects without failing', async () => {
		services();
		expect(await deliver('d1', approved({ external_id: 'nope' }))).toBe('unknown_project');
		const [row] = await db.select().from(ariDeliveries);
		expect(row).toMatchObject({ deliveryId: 'd1', projectId: null, outcome: 'unknown_project' });
	});

	it("refuses admin decisions while Ari reviews, and withdraws a deleted maker's ship", async () => {
		const { admin, maker } = await seed();
		const calls = services((path) =>
			path.endsWith('/withdraw') ? Response.json({ status: 'withdrawn' }) : new Response(null)
		);
		await expect(
			reviewProject(admin, 'p1', {
				decision: 'approved',
				approvedHours: 3,
				noteToMaker: '',
				internalNote: '',
				duplicateJustification: ''
			})
		).rejects.toThrow(/reviewed in Ari/);
		const [row] = await db.select().from(projects).where(eq(projects.id, 'p1'));
		expect(row!.status).toBe('submitted');

		await deleteProject(maker, 'p1');
		expect(calls.filter((c) => c.url.pathname === '/api/ingest/paw/withdraw')).toHaveLength(1);
	});

	it('skips a retried delivery that Ari has since replaced', async () => {
		const { maker } = await seed();
		services((path) =>
			path.endsWith('/status')
				? Response.json({
						id: 'ship_1',
						external_id: 'p1',
						phase: 'reviewed',
						decision: 'rejected'
					})
				: new Response(null)
		);
		expect(await deliver('d1', approved())).toBe('stale');
		expect(await deliver('d2', { event: 'review.requeued', external_id: 'p1' })).toBe('stale');
		const [row] = await db.select().from(projects).where(eq(projects.id, 'p1'));
		expect(row!.status).toBe('submitted');
		expect(await balanceOf(db, maker.id)).toBe(0);
	});

	// Ari's delivery ids are cuids: "c", the creation time in base36, then counter/random parts.
	const cuidAt = (ms: number, tail = 'k0000000000000000') =>
		`c${ms.toString(36).padStart(8, '0')}${tail}`.slice(0, 25);
	const t0 = Date.UTC(2026, 10, 20, 12);
	const minutesOf = async () => (await db.select().from(projects).where(eq(projects.id, 'p1')))[0]!;
	const hours = (h: number) =>
		approved({ review: { ...approved().review, approved_seconds: h * 3600 } });
	const rejected = {
		event: 'review.rejected',
		decision: 'rejected',
		id: 'ship_1',
		external_id: 'p1'
	};

	it('reads when Ari created a delivery from its id, and nothing from other ids', () => {
		expect(deliveryCreatedAt(cuidAt(t0))).toBe(t0);
		expect(deliveryCreatedAt('d1')).toBeNull();
		expect(deliveryCreatedAt(cuidAt(Date.UTC(2020, 0, 1)))).toBeNull();
	});

	it('applies every newer re-review, whichever way the hours or decision go', async () => {
		const { maker } = await seed();
		services();
		expect(await deliver(cuidAt(t0), hours(4))).toBe('applied');
		expect((await minutesOf()).approvedMinutes).toBe(240);
		// More hours, then fewer.
		expect(await deliver(cuidAt(t0 + 1000), hours(6))).toBe('applied');
		expect((await minutesOf()).approvedMinutes).toBe(360);
		expect(await deliver(cuidAt(t0 + 2000), hours(2))).toBe('applied');
		expect((await minutesOf()).approvedMinutes).toBe(120);
		// Approved, then rejected, then approved again.
		expect(await deliver(cuidAt(t0 + 3000), rejected)).toBe('applied');
		expect(await minutesOf()).toMatchObject({ status: 'rejected', approvedMinutes: 0 });
		expect(await balanceOf(db, maker.id)).toBe(0);
		expect(await deliver(cuidAt(t0 + 4000), hours(3))).toBe('applied');
		expect(await minutesOf()).toMatchObject({ status: 'approved', approvedMinutes: 180 });
	});

	it('skips an old retry that arrives after a newer decision, even if Ari cannot be asked', async () => {
		const { maker } = await seed();
		services();
		expect(await deliver(cuidAt(t0 + 5000), hours(2))).toBe('applied');
		const paws = await balanceOf(db, maker.id);
		// The 10h approval Ari made first, retried late.
		expect(await deliver(cuidAt(t0), hours(10))).toBe('stale');
		expect(await deliver(cuidAt(t0 + 1000), rejected)).toBe('stale');
		expect(await deliver(cuidAt(t0 + 2000), { event: 'review.reverted', external_id: 'p1' })).toBe(
			'stale'
		);
		expect((await minutesOf()).approvedMinutes).toBe(120);
		expect(await balanceOf(db, maker.id)).toBe(paws);
	});

	it("doesn't apply approvals with no hours or impossible hours", async () => {
		const { maker } = await seed();
		services();
		expect(await deliver(cuidAt(t0), hours(0))).toBe('bad_hours');
		expect(await deliver(cuidAt(t0 + 1000), hours(5000))).toBe('bad_hours');
		expect(await minutesOf()).toMatchObject({ status: 'submitted', approvedMinutes: 0 });
		expect(await balanceOf(db, maker.id)).toBe(0);
		// A corrected approval still goes through.
		expect(await deliver(cuidAt(t0 + 2000), hours(3))).toBe('applied');
	});

	it("won't bring back a rejected project whose Hackatime project now counts elsewhere", async () => {
		const { maker } = await seed();
		services();
		expect(await deliver(cuidAt(t0), rejected)).toBe('applied');
		await db.insert(projects).values({
			id: 'p2',
			userId: maker.id,
			title: 'Paw Bot 2',
			hackatimeProjects: ['paw-bot'],
			status: 'approved',
			approvedMinutes: 60
		});
		expect(await deliver(cuidAt(t0 + 1000), { event: 'review.reverted', external_id: 'p1' })).toBe(
			'tag_conflict'
		);
		expect(await deliver(cuidAt(t0 + 2000), hours(3))).toBe('tag_conflict');
		expect((await minutesOf()).status).toBe('rejected');
	});

	it('lets Ari retry a delivery that failed halfway', async () => {
		await seed();
		services();
		await db.execute(`alter table project_events add constraint boom check (type <> 'approved')`);
		await expect(deliver('d1', approved())).rejects.toThrow();
		await db.execute(`alter table project_events drop constraint boom`);
		expect(await deliver('d1', approved())).toBe('applied');
	});

	it('applies a held approval once the maker is eligible', async () => {
		const { admin, maker } = await seed();
		let verdict = 'verified_but_over_18';
		mockFetch((url, init) => {
			if (url.hostname === 'auth.hackclub.com') return Response.json({ result: verdict });
			if (url.hostname === 'api.airtable.com' && init?.method === 'POST')
				return Response.json({ id: 'recAAAAAAAAAAAAAA' });
			if (url.hostname === 'ari.test') return new Response(null);
			return undefined;
		});
		expect(await deliver('d1', approved())).toBe('held_ineligible');
		await expect(applyHeldApproval(admin.id, 'p1')).rejects.toThrow(/still can't be approved/);
		verdict = 'verified_eligible';
		await expect(applyHeldApproval(maker.id, 'p1')).rejects.toThrow(/your own project/);
		expect(await applyHeldApproval(admin.id, 'p1')).toBe('applied');
		const [row] = await db.select().from(projects).where(eq(projects.id, 'p1'));
		expect(row).toMatchObject({ status: 'approved', approvedMinutes: 150 });
		expect(await balanceOf(db, maker.id)).toBeGreaterThan(0);
		await expect(applyHeldApproval(admin.id, 'p1')).rejects.toThrow(/no held/);
	});

	it('lets an admin resend a ship that never reached Ari', async () => {
		const { admin, maker } = await seed();
		await db.update(projects).set({ ariShipId: null }).where(eq(projects.id, 'p1'));
		const calls = services(() => Response.json({ id: 'ship_5' }, { status: 202 }));
		const [project] = await db.select().from(projects).where(eq(projects.id, 'p1'));
		const [me] = await db.select().from(users).where(eq(users.id, maker.id));
		const sent = await sendToAri(project!, me!, 'draft', admin.id);
		expect(sent).toMatchObject({ ok: true, project: { ariShipId: 'ship_5' } });
		expect(calls.find((c) => c.url.hostname === 'ari.test')!.body).toMatchObject({
			external_id: 'p1',
			evidence: ['commits', 'elapsed']
		});
	});
});

describe('Ari ship notes', () => {
	beforeEach(resetDatabase);

	it('passes the maker’s note to reviewers only when there is one', async () => {
		const { maker } = await seed('draft');
		const [project] = await db.select().from(projects).where(eq(projects.id, 'p1'));
		expect(ariShipFor(project!, maker, 'draft', '2026-01-01').meta).not.toHaveProperty(
			'Note from maker'
		);
		const noted = { ...project!, reviewerNote: 'Log in with demo / demo.' };
		expect(ariShipFor(noted, maker, 'draft', '2026-01-01').meta).toMatchObject({
			'Note from maker': 'Log in with demo / demo.'
		});
	});
});

describe('Ari corrections and fraud checks', () => {
	beforeEach(resetDatabase);
	afterEach(() => vi.unstubAllGlobals());

	const edit = (changes: string[], ship: Record<string, unknown>) => ({
		event: 'ship.updated',
		id: 'ship_1',
		external_id: 'p1',
		edited_by: { email: 'reviewer@example.test' },
		ship,
		changes: changes.map((field) => ({ field, old_value: null, new_value: ship[field] ?? null }))
	});
	const events = (type: string) =>
		db.select().from(projectEvents).where(eq(projectEvents.type, type));

	it("takes over a reviewer's corrections and updates the Airtable record", async () => {
		const { admin } = await seed();
		const calls = services();
		await deliver('d1', approved());
		const outcome = await deliver(
			'd2',
			edit(['title', 'repo_url', 'thumbnail_url', 'hackatime_projects'], {
				title: 'Paw Bot Pro',
				repo_url: 'https://github.com/kid/paw-bot-pro',
				thumbnail_url: 'https://evil.example/shot.png',
				hackatime_projects: ['other']
			})
		);
		expect(outcome).toBe('applied');
		const [row] = await db.select().from(projects).where(eq(projects.id, 'p1'));
		expect(row).toMatchObject({
			title: 'Paw Bot Pro',
			repoUrl: 'https://github.com/kid/paw-bot-pro',
			screenshotUrl: 'https://cdn.hackclub.com/x/shot.png',
			hackatimeProjects: ['paw-bot']
		});
		const [shown] = await events('ari_updated');
		expect(shown).toMatchObject({
			internal: false,
			actorId: admin.id,
			message: 'A reviewer corrected the title and code link in Ari.'
		});
		const notes = await events('note');
		expect(notes.at(-1)!.message).toMatch(/screenshot and Hackatime projects in Ari/);
		const patch = calls.find((c) => c.url.hostname === 'api.airtable.com' && c.method === 'PATCH');
		expect((patch!.body as { fields: Record<string, unknown> }).fields['Code URL']).toBe(
			'https://github.com/kid/paw-bot-pro'
		);
	});

	it('leaves a withdrawn draft to the maker, and notes when Unified already has the record', async () => {
		await seed('draft');
		services();
		expect(await deliver('d1', edit(['title'], { title: 'Nope' }))).toBe('ignored');

		await db.update(projects).set({ status: 'submitted' }).where(eq(projects.id, 'p1'));
		await deliver('d2', approved());
		await db.update(yswsSubmissions).set({ yswsRecordId: 'recUNIFIED00000000' });
		await deliver('d3', edit(['demo_url'], { demo_url: 'https://kid.dev/v2' }));
		const notes = await events('note');
		expect(notes.at(-1)!.message).toMatch(/didn't reach Unified YSWS.*recUNIFIED00000000/);
	});

	it('records a failed fraud check for admins without touching paws', async () => {
		const { maker } = await seed();
		services();
		await deliver('d1', approved());
		const paws = await balanceOf(db, maker.id);
		const outcome = await deliver('d2', {
			event: 'review.fraud',
			decision: null,
			external_id: 'p1',
			fraud: {
				verdict: 'failed',
				checks: [
					{
						email: 'kid@example.test',
						trust_score: 2,
						justification: 'Code pasted in bulk',
						deflate_seconds: 1800
					}
				]
			}
		});
		expect(outcome).toBe('logged');
		const [check] = await events('ari_fraud');
		expect(check).toMatchObject({
			internal: true,
			data: { verdict: 'failed', removedSeconds: 1800 }
		});
		expect(check!.message).toMatch(/^Ari's after-approval fraud check failed\./);
		expect(check!.message).toContain(
			'kid@example.test: trust 2/10, 0.5h removed. Code pasted in bulk'
		);
		expect(await balanceOf(db, maker.id)).toBe(paws);
		const [row] = await db.select().from(projects).where(eq(projects.id, 'p1'));
		expect(row!.status).toBe('approved');
	});
});

describe('Ari decisions Tailon handles with care', () => {
	beforeEach(resetDatabase);
	afterEach(() => vi.unstubAllGlobals());

	it('holds an Ari approval that Unified would turn away and tells the maker what to fix', async () => {
		const { maker } = await seed();
		await db.update(users).set({ lastName: 'S' }).where(eq(users.id, maker.id));
		const calls = services();
		expect(await deliver('d1', approved())).toBe('held_ineligible');
		const [row] = await db.select().from(projects).where(eq(projects.id, 'p1'));
		expect(row!.status).toBe('submitted');
		expect(await balanceOf(db, maker.id)).toBe(0);
		const [note] = await db.select().from(notifications).where(eq(notifications.userId, maker.id));
		expect(note!.message).toMatch(/looks like initials[\s\S]*#tailon-help/);
		expect(note!.message).not.toMatch(/maker's legal/);
		expect(calls.some((c) => c.url.hostname === 'api.airtable.com' && c.method !== 'GET')).toBe(
			false
		);
	});

	it('turns an automatic Ari rejection into changes the maker can fix', async () => {
		const { maker } = await seed();
		services();
		const auto = approved({
			event: 'review.rejected',
			decision: 'rejected',
			review: { note_to_maker: 'Repo unreachable.', reviewer: { email: 'system@ari' } }
		});
		expect(await deliver('d1', auto)).toBe('applied');
		const [row] = await db.select().from(projects).where(eq(projects.id, 'p1'));
		expect(row).toMatchObject({ status: 'changes_requested', noteToMaker: 'Repo unreachable.' });
		expect(await balanceOf(db, maker.id)).toBe(0);
	});

	it('skips a resent delivery that changes nothing, so the maker hears once', async () => {
		const { maker } = await seed();
		services();
		expect(await deliver('d1', approved())).toBe('applied');
		expect(await deliver('d9', approved())).toBe('unchanged');
		const notes = await db.select().from(notifications).where(eq(notifications.userId, maker.id));
		expect(notes.filter((n) => n.type === 'project_approved')).toHaveLength(1);
	});

	it('tells Ari where earlier approvals end, so update hours are never counted twice', async () => {
		const { maker } = await seed();
		const creditedAt = new Date('2026-12-21T10:00:00Z');
		const [row] = await db
			.update(projects)
			.set({ ship: 2, creditedAt, bankedMinutes: 150, updateDescription: 'Added a cache' })
			.where(eq(projects.id, 'p1'))
			.returning();
		const ship = ariShipFor(row!, maker, 'approved', '2026-12-20');
		expect(ship.meta).toMatchObject({ _prior_credited_at: creditedAt.toISOString() });
		// Reviewers see a first name only, never the full legal name.
		expect(ship.maker.name).toBe(maker.firstName);
	});
});
