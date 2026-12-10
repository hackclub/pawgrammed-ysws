import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db';
import { projects } from '../db/schema';
import { makeUser, resetDatabase } from '../testing/db';
import { balanceOf, pawsForMinutes, projectPaws, reconcileProjectPaws } from './paws';

describe('paws ledger', () => {
	beforeEach(resetDatabase);

	it('pays for approved time, rounded, with no cap', () => {
		expect(pawsForMinutes(150, 1)).toBe(13); // 2.5h × 5 = 12.5
		expect(pawsForMinutes(60 * 40, 1)).toBe(200);
		expect(pawsForMinutes(60, 1.5)).toBe(8); // 1h × 5 × 1.5 = 7.5
		expect(pawsForMinutes(60, 1)).toBe(5);
	});

	it('only writes the difference, so repeating a decision changes nothing', async () => {
		const admin = await makeUser();
		const maker = await makeUser();
		await db.insert(projects).values({ id: 'p1', userId: maker.id, title: 'Paws' });
		const run = (target: number) =>
			db.transaction((tx) =>
				reconcileProjectPaws(tx, {
					userId: maker.id,
					projectId: 'p1',
					projectTitle: 'Paws',
					target,
					actorId: admin.id
				})
			);
		expect(await run(10)).toBe(10);
		expect(await run(10)).toBe(0);
		expect(await run(6)).toBe(-4);
		expect(await run(0)).toBe(-6);
		expect(await projectPaws(db, 'p1')).toBe(0);
		expect(await balanceOf(db, maker.id)).toBe(0);
	});

	it('stays consistent under parallel reconciles', async () => {
		const admin = await makeUser();
		const maker = await makeUser();
		await db.insert(projects).values({ id: 'p2', userId: maker.id, title: 'Paws' });
		await Promise.all(
			Array.from({ length: 5 }, () =>
				db.transaction((tx) =>
					reconcileProjectPaws(tx, {
						userId: maker.id,
						projectId: 'p2',
						projectTitle: 'Paws',
						target: 7,
						actorId: admin.id
					})
				)
			)
		);
		expect(await balanceOf(db, maker.id)).toBe(7);
	});
});
