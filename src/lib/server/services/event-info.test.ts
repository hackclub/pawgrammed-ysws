import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db';
import { projects, siteEvents } from '../db/schema';
import { makeUser, resetDatabase } from '../testing/db';
import { eventInfo, recordIdeaRoll, recordVisit } from './event-info';

describe('event info', () => {
	beforeEach(resetDatabase);

	it('counts people, projects and hours', async () => {
		const a = await makeUser({ hackatimeId: 'h1' });
		const b = await makeUser();
		await makeUser();
		await db.insert(projects).values([
			{ id: 'draft', userId: a.id, title: 'Draft' },
			{
				id: 'linked',
				userId: a.id,
				title: 'Linked',
				hackatimeProjects: ['x'],
				secondsLogged: 3600,
				idea: 'cat.virtual-pet.puns'
			},
			{
				id: 'review',
				userId: a.id,
				title: 'In review',
				hackatimeProjects: ['y'],
				secondsLogged: 7200,
				status: 'submitted'
			},
			{
				id: 'done',
				userId: b.id,
				title: 'Approved',
				hackatimeProjects: ['z'],
				secondsLogged: 10800,
				status: 'approved',
				approvedMinutes: 150,
				idea: 'owl.grid-puzzle.puns'
			},
			// An approved project with an update waiting: the earlier approval still counts.
			{
				id: 'update',
				userId: b.id,
				title: 'Update',
				secondsLogged: 18000,
				status: 'submitted',
				ship: 2,
				approvedMinutes: 120,
				bankedMinutes: 120
			}
		]);
		const info = await eventInfo();
		expect(info.people).toEqual({
			signedUp: 3,
			signedUpLastDay: 3,
			hackatime: 1,
			madeProject: 2,
			shipped: 2,
			approved: 1
		});
		expect(info.projects).toEqual({
			total: 5,
			linked: 3,
			tracked: 4,
			shipped: 3,
			inReview: 2,
			approved: 2
		});
		expect(info.hours).toEqual({ logged: 11, shipped: 10, approved: 4.5 });
		expect(info.ideas).toMatchObject({ projects: 2, tracked: 2, shipped: 1, approved: 1 });
	});

	it('keeps one row per visit and only lets its time grow', async () => {
		const maker = await makeUser();
		const visit = { visitId: 'visit-0001', route: '/dashboard/shop', userId: maker.id };
		await recordVisit({ ...visit, seconds: 0 });
		await recordVisit({ ...visit, seconds: 40 });
		await recordVisit({ ...visit, seconds: 25 });
		// Another page's report can't touch this visit.
		await recordVisit({ ...visit, route: '/dashboard', seconds: 900 });
		await recordVisit({ visitId: 'visit-0002', route: '/', seconds: 10, userId: null });
		await recordIdeaRoll('cat.virtual-pet.puns', maker.id);
		await recordIdeaRoll('owl.grid-puzzle.puns', maker.id);

		expect(await db.$count(siteEvents)).toBe(4);
		const info = await eventInfo();
		expect(info.visits).toEqual({ total: 2, lastDay: 2, visitorsLastDay: 1 });
		expect(info.ideas).toMatchObject({ rolled: 2, rollers: 1 });
		expect(info.pages).toEqual([
			{ name: 'Landing page', visits: 1, visitsLastDay: 1, seconds: 10, averageSeconds: 10 },
			{ name: 'Shop', visits: 1, visitsLastDay: 1, seconds: 40, averageSeconds: 40 }
		]);
	});
});
