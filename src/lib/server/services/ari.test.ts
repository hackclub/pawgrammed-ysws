import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db } from '../db';
import { ariDeliveries, projectEvents, projects, users, yswsSubmissions } from '../db/schema';
import { makeUser, resetDatabase } from '../testing/db';
import { mockFetch } from '../testing/fetch';
import {
	approvedMinutesFrom,
	ingestHeaders,
	justificationFrom,
	signDelivery,
	verifyDelivery
} from '../integrations/ari';
import { applyHeldApproval, handleAriDelivery } from './ari';
import { balanceOf } from './paws';
import { ariShipFor, deleteProject, reviewProject, sendToAri, submitProject } from './projects';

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

const deliver = (id: string, body: Record<string, unknown>) => handleAriDelivery(id, body, body);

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
			calls.find((c) => c.url.hostname === 'api.airtable.com')!.body as {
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

	it('requests changes with a fallback note, and rolls back on a revert', async () => {
		const { maker } = await seed();
		services();
		await deliver('d1', approved());
		expect(await balanceOf(db, maker.id)).toBeGreaterThan(0);

		expect(await deliver('d2', { event: 'review.reverted', external_id: 'p1' })).toBe('reopened');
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
		await expect(applyHeldApproval(admin.id, 'p1')).rejects.toThrow(/still not eligible/);
		verdict = 'verified_eligible';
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
			evidence: ['commits', 'elapsed', 'devlog']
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
