import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '../db';
import { projects, yswsSubmissions } from '../db/schema';
import { makeUser, resetDatabase } from '../testing/db';
import { mockFetch } from '../testing/fetch';
import {
	createProject,
	deleteProject,
	projectInput,
	submitProject,
	updateProject
} from './projects';

const shippable = {
	description: 'Cat facts bot',
	repoUrl: 'https://github.com/kid/paw-bot',
	demoUrl: 'https://kid.dev',
	screenshotUrl: 'https://cdn.hackclub.com/x/shot.png',
	secondsLogged: 3 * 3600
};

describe('maker project rules', () => {
	beforeEach(resetDatabase);
	afterEach(() => vi.unstubAllGlobals());

	it('remembers which idea a project was started from, and keeps it through edits', async () => {
		const maker = await makeUser({});
		const input = projectInput.parse({ title: 'Pocket Otter', description: 'A virtual otter.' });
		const made = await createProject(maker, input, 'otter.virtual-pet.grumpy');
		expect(made.idea).toBe('otter.virtual-pet.grumpy');
		expect(made.status).toBe('draft');
		const edited = await updateProject(maker, made.id, { ...input, title: 'Otter Pal' });
		expect(edited.idea).toBe('otter.virtual-pet.grumpy');
		expect((await createProject(maker, input)).idea).toBeNull();
	});

	it("won't let a rejected project's Hackatime time be shipped twice", async () => {
		mockFetch((url) =>
			url.hostname === 'auth.hackclub.com'
				? Response.json({ result: 'verified_eligible' })
				: undefined
		);
		const maker = await makeUser({ birthday: '2010-05-05' });
		await db.insert(projects).values([
			{
				id: 'a',
				userId: maker.id,
				title: 'A',
				status: 'rejected',
				hackatimeProjects: ['foo'],
				...shippable
			},
			{
				id: 'b',
				userId: maker.id,
				title: 'B',
				status: 'submitted',
				hackatimeProjects: ['foo'],
				...shippable
			}
		]);
		// Closed twice over now: rejection is final, and the tag is claimed by B.
		await expect(submitProject(maker, 'a')).rejects.toThrow(/final|attached to another/);
		const [a] = await db.select().from(projects).where(eq(projects.id, 'a'));
		expect(a!.status).toBe('rejected');
	});

	it('needs an hour of tracked time to ship', async () => {
		mockFetch((url) =>
			url.hostname === 'auth.hackclub.com'
				? Response.json({ result: 'verified_eligible' })
				: undefined
		);
		const address = {
			name: 'Kid',
			line1: '1 Paw St',
			line2: '',
			city: 'Pune',
			state: 'MH',
			postalCode: '411001',
			country: 'IN'
		};
		const maker = await makeUser({ birthday: '2010-05-05', address });
		await db.insert(projects).values({
			id: 'short',
			userId: maker.id,
			title: 'Short',
			hackatimeProjects: ['short'],
			...shippable,
			secondsLogged: 59 * 60
		});
		await expect(submitProject(maker, 'short')).rejects.toThrow(
			/at least an hour .* 59 minutes so far/
		);
		const [p] = await db.select().from(projects).where(eq(projects.id, 'short'));
		expect(p!.status).toBe('draft');
	});

	it('keeps projects that already reached Airtable, and deletes ones that never did', async () => {
		const maker = await makeUser();
		await db.insert(projects).values([
			{ id: 'sent', userId: maker.id, title: 'Sent', status: 'rejected' },
			{ id: 'draft', userId: maker.id, title: 'Draft', status: 'draft' }
		]);
		await db
			.insert(yswsSubmissions)
			.values({ id: 'sub_sent', projectId: 'sent', state: 'revoked' });
		await expect(deleteProject(maker, 'sent')).rejects.toThrow(/kept for the record/);
		await deleteProject(maker, 'draft');
		const left = await db.select({ id: projects.id }).from(projects);
		expect(left.map((p) => p.id)).toEqual(['sent']);
	});

	it("won't delete someone else's project", async () => {
		const owner = await makeUser();
		const other = await makeUser();
		await db.insert(projects).values({ id: 'x', userId: owner.id, title: 'X', status: 'draft' });
		await expect(deleteProject(other, 'x')).rejects.toThrow(/not found/);
	});

	it('treats a rejection as final', async () => {
		const maker = await makeUser({ birthday: '2010-05-05' });
		await db.insert(projects).values({
			id: 'r',
			userId: maker.id,
			title: 'R',
			status: 'rejected',
			hackatimeProjects: ['bar'],
			...shippable
		});
		await expect(submitProject(maker, 'r')).rejects.toThrow(/final/);
		await expect(
			updateProject(maker, 'r', {
				title: 'R2',
				description: '',
				repoUrl: '',
				demoUrl: '',
				screenshotUrl: '',
				aiDeclaration: '',
				isPriorProject: false,
				track: 'software' as const,
				updateDescription: '',
				reviewerNote: '',
				hackatimeProjects: []
			})
		).rejects.toThrow(/final/);
	});
});
