import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '../db';
import { projects, users, yswsSubmissions } from '../db/schema';
import { encrypt } from '../crypto';
import { makeUser, resetDatabase } from '../testing/db';
import { mockFetch } from '../testing/fetch';
import { balanceOf } from './paws';
import { ProjectError, reviewProject } from './projects';
import { buildPayload } from './submissions';

const address = {
	name: 'Kid',
	line1: '1 Paw St',
	line2: '',
	city: 'Pune',
	state: 'MH',
	postalCode: '411001',
	country: 'IN'
};

async function seed(makerOverrides: Partial<typeof users.$inferInsert> = {}) {
	const admin = await makeUser({ email: 'admin@example.test', role: 'admin' });
	const maker = await makeUser({
		birthday: '2010-05-05',
		address,
		hackatimeId: '42',
		hackatimeToken: encrypt('ht-token'),
		...makerOverrides
	});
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
		status: 'submitted',
		submittedAt: new Date()
	});
	return { admin, maker };
}

function externalServices(
	opts: { eligibility?: string; unified?: { id: string; fields: Record<string, unknown> }[] } = {}
) {
	return mockFetch((url, init) => {
		// The Unified YSWS duplicate search (a read; every other Airtable call here writes).
		if (opts.unified && url.hostname === 'api.airtable.com' && !init?.method)
			return Response.json({ records: opts.unified });
		if (url.hostname === 'auth.hackclub.com' && url.pathname === '/api/external/check') {
			return Response.json({ result: opts.eligibility ?? 'verified_eligible' });
		}
		if (url.hostname === 'api.airtable.com' && init?.method === 'POST')
			return Response.json({ id: 'recAAAAAAAAAAAAAA' });
		if (url.hostname === 'api.airtable.com' && init?.method === 'DELETE')
			return Response.json({ deleted: true });
		return undefined;
	});
}

describe('reviewing projects', () => {
	beforeEach(resetDatabase);
	afterEach(() => vi.unstubAllGlobals());

	it('approval pays paws once, queues and sends the Airtable record', async () => {
		const { admin, maker } = await seed();
		const calls = externalServices();
		await reviewProject(admin, 'p1', {
			decision: 'approved',
			approvedHours: 3,
			noteToMaker: '',
			internalNote: 'looks good',
			duplicateJustification: ''
		});
		expect(await balanceOf(db, maker.id)).toBe(15);
		const [sub] = await db
			.select()
			.from(yswsSubmissions)
			.where(eq(yswsSubmissions.projectId, 'p1'));
		expect(sub).toMatchObject({ state: 'sent', recordId: 'recAAAAAAAAAAAAAA', pushedMinutes: 180 });
		const sent = calls.find((c) => c.url.hostname === 'api.airtable.com' && c.method === 'POST')!
			.body as {
			fields: Record<string, unknown>;
		};
		expect(sent.fields['Optional - Override Hours Spent']).toBe(3);
		expect(sent.fields['Email']).toBe(maker.email);
		expect(sent.fields).not.toHaveProperty('Optional - Override Age Justification');
	});

	it('re-approving with fewer hours claws back only the difference', async () => {
		const { admin, maker } = await seed();
		externalServices();
		await reviewProject(admin, 'p1', {
			decision: 'approved',
			approvedHours: 3,
			noteToMaker: '',
			internalNote: '',
			duplicateJustification: ''
		});
		const cut = {
			decision: 'approved' as const,
			approvedHours: 2,
			noteToMaker: '',
			internalNote: '',
			duplicateJustification: ''
		};
		await expect(reviewProject(admin, 'p1', cut)).rejects.toThrow(/deflation reason/);
		await reviewProject(admin, 'p1', { ...cut, deflationReason: 'An hour was a tutorial.' });
		expect(await balanceOf(db, maker.id)).toBe(10);
		const [cutRow] = await db.select().from(projects).where(eq(projects.id, 'p1'));
		expect(cutRow!.reviewJustification).toEqual({
			source: 'pawgrammed',
			deflationReason: 'An hour was a tutorial.'
		});
		await reviewProject(admin, 'p1', {
			decision: 'rejected',
			noteToMaker: 'Copied',
			internalNote: '',
			duplicateJustification: ''
		});
		expect(await balanceOf(db, maker.id)).toBe(0);
		const [sub] = await db
			.select()
			.from(yswsSubmissions)
			.where(eq(yswsSubmissions.projectId, 'p1'));
		expect(sub!.state).toBe('revoked');
	});

	it('refuses to approve someone HCA says is over 18', async () => {
		const { admin, maker } = await seed();
		externalServices({ eligibility: 'verified_but_over_18' });
		await expect(
			reviewProject(admin, 'p1', {
				decision: 'approved',
				approvedHours: 3,
				noteToMaker: '',
				internalNote: '',
				duplicateJustification: ''
			})
		).rejects.toThrow(/Can not approve yet.*18 or under/);
		expect(await balanceOf(db, maker.id)).toBe(0);
		const [after] = await db.select().from(users).where(eq(users.id, maker.id));
		expect(after!.yswsEligible).toBe(false);
	});

	it("won't let admins review their own project", async () => {
		const { admin } = await seed();
		await db.update(projects).set({ userId: admin.id }).where(eq(projects.id, 'p1'));
		await expect(
			reviewProject(admin, 'p1', {
				decision: 'approved',
				approvedHours: 1,
				noteToMaker: '',
				internalNote: '',
				duplicateJustification: ''
			})
		).rejects.toBeInstanceOf(ProjectError);
	});

	it('sends a ship back to the maker instead of approving what Unified would turn away', async () => {
		const { admin, maker } = await seed({ address: null, birthday: null });
		const calls = externalServices();
		const updated = await reviewProject(admin, 'p1', {
			decision: 'approved',
			approvedHours: 3,
			noteToMaker: 'Lovely bot!',
			internalNote: '',
			duplicateJustification: ''
		});
		expect(updated.status).toBe('changes_requested');
		expect(updated.noteToMaker).toMatch(/can't be approved until[\s\S]*Missing birthday/);
		expect(await balanceOf(db, maker.id)).toBe(0);
		const subs = await db.select().from(yswsSubmissions).where(eq(yswsSubmissions.projectId, 'p1'));
		expect(subs).toHaveLength(0);
		expect(calls.some((c) => c.url.hostname === 'api.airtable.com' && c.method !== 'GET')).toBe(
			false
		);
	});

	it('refuses an approval only the reviewer can fix', async () => {
		const { admin } = await seed();
		const other = await makeUser({ email: 'twin@example.test' });
		await db.insert(projects).values({
			id: 'p2',
			userId: other.id,
			title: 'Paw Bot too',
			description: 'Same repo',
			repoUrl: 'https://github.com/Kid/paw-bot.git',
			demoUrl: 'https://kid.dev',
			screenshotUrl: 'https://cdn.hackclub.com/x/shot.png',
			hackatimeProjects: ['other'],
			secondsLogged: 3600,
			status: 'approved'
		});
		externalServices();
		await expect(
			reviewProject(admin, 'p1', {
				decision: 'approved',
				approvedHours: 3,
				noteToMaker: '',
				internalNote: '',
				duplicateJustification: ''
			})
		).rejects.toThrow(/Can't approve yet: .*no duplicate justification/);
	});

	it('needs a duplicate justification when another program already paid for the links', async () => {
		const { admin } = await seed();
		const repoUrl = 'https://github.com/kid/paid-elsewhere';
		await db.update(projects).set({ repoUrl }).where(eq(projects.id, 'p1'));
		externalServices({
			unified: [
				{ id: 'recU', fields: { 'Code URL': repoUrl, 'YSWS–Name': 'Arcade', 'Hours Spent': '4' } }
			]
		});
		const review = {
			decision: 'approved' as const,
			approvedHours: 3,
			noteToMaker: '',
			internalNote: ''
		};
		await expect(
			reviewProject(admin, 'p1', { ...review, duplicateJustification: '' })
		).rejects.toThrow(
			/Can't approve yet: Its links are already in Unified YSWS from Arcade and there is no duplicate justification/
		);
		const [held] = await db.select().from(projects).where(eq(projects.id, 'p1'));
		expect(held!.status).toBe('submitted');

		await reviewProject(admin, 'p1', {
			...review,
			duplicateJustification: 'Arcade paid for v1; these 3h are the new multiplayer mode.'
		});
		const [approved] = await db.select().from(projects).where(eq(projects.id, 'p1'));
		expect(approved!.status).toBe('approved');
	});
});

describe('buildPayload', () => {
	const project = {
		id: 'p1',
		userId: 'u1',
		title: 'Paw Bot',
		description: 'Cat facts bot',
		repoUrl: 'https://github.com/kid/paw-bot',
		demoUrl: 'https://kid.dev',
		screenshotUrl: 'https://cdn.hackclub.com/x/shot.png',
		aiDeclaration: '',
		isPriorProject: false,
		track: 'software' as const,
		updateDescription: '',
		reviewerNote: '',
		idea: null,
		hackatimeProjects: ['paw-bot'],
		secondsLogged: 3 * 3600,
		status: 'approved' as const,
		approvedMinutes: 150,
		noteToMaker: '',
		duplicateJustification: '',
		reviewJustification: null,
		ariShipId: null,
		ship: 1,
		bankedMinutes: 0,
		creditedSeconds: 3 * 3600,
		creditedAt: new Date('2026-12-22T00:00:00Z'),
		reviewerId: null,
		createdAt: new Date(),
		updatedAt: new Date(),
		submittedAt: new Date('2026-12-20T00:00:00Z'),
		decidedAt: new Date('2026-12-22T00:00:00Z')
	};
	const maker = {
		email: 'kid@example.test',
		firstName: 'Kid',
		lastName: 'A',
		nameNote: '',
		birthday: '2010-05-05',
		address,
		yswsEligible: true,
		verificationStatus: 'verified',
		hackatimeBannedAt: null,
		hackatimeId: '42',
		hackatimeGithub: null
	} as unknown as Parameters<typeof buildPayload>[1];

	it('is valid for a complete, eligible maker, with the date range', () => {
		const payload = buildPayload(project, maker, { startDate: '2026-12-15', otherProjects: [] });
		// "A" could be a real surname, but Unified flags initials: it needs an organizer's note.
		expect(payload.validation.errors).toEqual([expect.stringMatching(/initials.*name note/)]);
		const noted = buildPayload(
			project,
			{ ...maker!, nameNote: 'Checked on Slack: A is it.' },
			{
				startDate: '2026-12-15',
				otherProjects: []
			}
		);
		expect(noted.validation).toMatchObject({ valid: true, errors: [] });
		const why = String(noted.fields['Optional - Override Hours Spent Justification']);
		// The override replaces the combined justification, so it carries all of it.
		expect(why).toMatch(/\[NAME\]\nChecked on Slack: A is it\./);
		expect(why).toMatch(/Hackatime ID: 42/);
		expect(payload.fields['GitHub Username']).toBe('kid');
		expect(payload.fields['Justification - Hackatime Project Name(s) + Date Range(s)']).toBe(
			'paw-bot (2026-12-15 to 2026-12-22)'
		);
		expect(payload.fields['Optional - Override Hours Spent']).toBe(2.5);
		// HQ decides what goes to Unified; this app must never tick it.
		expect(Object.keys(payload.fields).join()).not.toMatch(/unified/i);
	});

	it('flags shared repos without a written justification, and never invents one', () => {
		const payload = buildPayload(project, maker, {
			startDate: '2026-12-15',
			otherProjects: [{ id: 'p2', repoUrl: 'https://github.com/Kid/paw-bot.git' }]
		});
		expect(payload.validation.valid).toBe(false);
		expect(payload.validation.errors.join()).toMatch(/duplicate justification/);
		expect(payload.fields).not.toHaveProperty('Optional - Override Duplicate Justification');
	});

	it('flags ineligible and flagged makers', () => {
		const adult = {
			...maker,
			yswsEligible: false,
			verificationStatus: 'verified_but_over_18'
		} as typeof maker;
		expect(
			buildPayload(project, adult, {
				startDate: '2026-12-15',
				otherProjects: []
			}).validation.errors.join()
		).toMatch(/over 18/);
		const banned = { ...maker, hackatimeBannedAt: new Date() } as typeof maker;
		expect(
			buildPayload(project, banned, {
				startDate: '2026-12-15',
				otherProjects: []
			}).validation.errors.join()
		).toMatch(/Hackatime/);
	});
	it('explains a cut in the Deflation Justification, with the reviewer reason', () => {
		const plain = buildPayload(project, maker, { startDate: '2026-12-15', otherProjects: [] });
		expect(plain.fields['Justification - Deflation Justification']).toBe(
			'Deflated from 3 hours to 2.5 hours.'
		);
		const reasoned = buildPayload(
			{
				...project,
				reviewJustification: { source: 'pawgrammed', deflationReason: 'Half an hour was setup.' }
			},
			maker,
			{ startDate: '2026-12-15', otherProjects: [] }
		);
		expect(reasoned.fields['Justification - Deflation Justification']).toBe(
			'Deflated from 3 hours to 2.5 hours. Half an hour was setup.'
		);
		const full = buildPayload({ ...project, approvedMinutes: 180 }, maker, {
			startDate: '2026-12-15',
			otherProjects: []
		});
		expect(full.fields).not.toHaveProperty('Justification - Deflation Justification');
		// Ari counts over its own window, so a gap with no reviewer reason is not called a cut.
		const ariNoCut = buildPayload(
			{ ...project, reviewJustification: { source: 'ari', technicalFeatures: 'Bot' } },
			maker,
			{ startDate: '2026-12-15', otherProjects: [] }
		);
		expect(ariNoCut.fields).not.toHaveProperty('Justification - Deflation Justification');
	});

	it("uses Ari's justification for the hours fields", () => {
		const payload = buildPayload(
			{
				...project,
				reviewJustification: {
					source: 'ari',
					hackatimeProjects: 'paw-bot 12/15/2026-12/22/2026',
					lapseLinks: 'https://lapse.hackclub.com/t/1',
					technicalFeatures: 'Slack bot with a cat-facts cache',
					deflationReason: 'Cut from 3h to 2.5h: idle time.'
				}
			},
			{ ...maker!, nameNote: 'Checked with them.' },
			{ startDate: '2026-12-15', otherProjects: [] }
		);
		expect(payload.validation.valid).toBe(true);
		expect(payload.fields).toMatchObject({
			'Justification - Hackatime Project Name(s) + Date Range(s)': 'paw-bot 12/15/2026-12/22/2026',
			'Justification - Lapse Links, comma-separated': 'https://lapse.hackclub.com/t/1',
			'Justification - Specific Technical Features': 'Slack bot with a cat-facts cache',
			'Justification - Deflation Justification': 'Cut from 3h to 2.5h: idle time.',
			'Justification - Additional Justification': 'Approved in Ari for 2.5h.'
		});
	});
});
