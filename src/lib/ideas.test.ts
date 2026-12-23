import { describe, expect, it } from 'vitest';
import {
	ANIMALS,
	BUILDS,
	CATEGORIES,
	TWISTS,
	categoriesForLanguages,
	ideaCount,
	ideaDescription,
	ideaFromKey,
	grantFor,
	prizeFor,
	rollIdea,
	twistFits,
	withArticle
} from './ideas';

/** A repeatable stand-in for Math.random. */
function seeded(seed = 1) {
	let s = seed;
	return () => {
		s = (s * 1664525 + 1013904223) % 4294967296;
		return s / 4294967296;
	};
}

describe('idea machine', () => {
	it('fills in every animal, build and twist without leftovers', () => {
		let seen = 0;
		for (const a of ANIMALS)
			for (const b of BUILDS)
				for (const t of TWISTS.filter((x) => twistFits(x, b))) {
					const idea = ideaFromKey(`${a.id}.${b.id}.${t.id}`)!;
					const text = [idea.title, idea.pitch, idea.twist, idea.firstHour].join(' ');
					expect(text).not.toMatch(/[{}]|undefined/);
					expect(idea.title.length).toBeLessThanOrEqual(200);
					expect(idea.hours).toBeGreaterThanOrEqual(1);
					seen++;
				}
		expect(seen).toBe(ideaCount());
		expect(seen).toBeGreaterThan(10_000);
	});

	it('has ids that are unique and safe to use in a key', () => {
		for (const list of [ANIMALS, BUILDS, TWISTS]) {
			const ids = list.map((x) => x.id);
			expect(new Set(ids).size).toBe(ids.length);
			for (const id of ids) expect(id).toMatch(/^[a-z0-9-]+$/);
		}
	});

	it('gives every kind of project builds and twists', () => {
		for (const { id } of CATEGORIES) {
			expect(BUILDS.filter((b) => b.category === id).length).toBeGreaterThanOrEqual(6);
		}
		for (const b of BUILDS)
			expect(TWISTS.filter((t) => twistFits(t, b)).length, b.id).toBeGreaterThanOrEqual(4);
	});

	it('only names real builds in a twist, and only where they change something', () => {
		for (const t of TWISTS) {
			for (const id of t.skip ?? []) {
				const b = BUILDS.find((x) => x.id === id);
				expect(b && t.categories.includes(b.category), `${t.id} skips ${id}`).toBe(true);
			}
			for (const id of t.also ?? []) {
				const b = BUILDS.find((x) => x.id === id);
				expect(b && !t.categories.includes(b.category), `${t.id} adds ${id}`).toBe(true);
			}
		}
	});

	it('uses the right article and plural', () => {
		expect(ideaFromKey('axolotl.platformer.two-player')!.pitch).toContain('as an axolotl');
		expect(ideaFromKey('red-panda.classifier.puns')!.title).toBe('Is It a Red Panda?');
		expect(ideaFromKey('goose.clicker.puns')!.pitch).toContain('more geese');
	});

	it('refuses keys it could not have rolled', () => {
		expect(ideaFromKey('')).toBeNull();
		expect(ideaFromKey('dragon.platformer.two-player')).toBeNull();
		expect(ideaFromKey('cat.platformer.two-player.extra')).toBeNull();
		// A hardware-only twist on a game.
		expect(ideaFromKey('cat.platformer.battery')).toBeNull();
		// A twist that doesn't suit this one build.
		expect(ideaFromKey('cat.cookie-cutter.four-colours')).toBeNull();
		expect(ideaFromKey('cat.cookie-cutter.round')).not.toBeNull();
	});

	it('only rolls the kinds that were picked', () => {
		const random = seeded();
		for (let i = 0; i < 200; i++)
			expect(rollIdea({ categories: ['hardware'], random }).category).toBe('hardware');
	});

	it('keeps locked reels and changes the others', () => {
		const random = seeded(7);
		let idea = rollIdea({ random });
		for (let i = 0; i < 100; i++) {
			const next = rollIdea({ current: idea, locked: ['animal', 'twist'], random });
			expect(next.animalId).toBe(idea.animalId);
			expect(next.twistId).toBe(idea.twistId);
			expect(ideaFromKey(next.key)).not.toBeNull();
			idea = next;
		}
		const before = idea;
		const after = rollIdea({ current: before, random });
		expect(after.animalId).not.toBe(before.animalId);
		expect(after.buildId).not.toBe(before.buildId);
	});

	it('lets a locked twist win over the picked kinds', () => {
		const current = ideaFromKey('cat.feeder.battery')!;
		const random = seeded(3);
		for (let i = 0; i < 50; i++) {
			const next = rollIdea({ categories: ['web'], current, locked: ['twist'], random });
			expect(next.twistId).toBe('battery');
			expect(next.category).toBe('hardware');
		}
	});

	it('writes a description from the pitch and the twist', () => {
		const idea = ideaFromKey('otter.virtual-pet.grumpy')!;
		expect(idea.title).toBe('Pocket Otter');
		expect(ideaDescription(idea)).toBe(
			"A virtual otter you feed, play with and keep happy. The twist: It gets grumpy if you don't commit code for a day."
		);
	});

	it('suggests kinds from Hackatime languages', () => {
		expect(categoriesForLanguages([])).toEqual([]);
		expect(categoriesForLanguages([{ languages: ['Markdown'], totalSeconds: 9000 }])).toEqual([]);
		expect(
			categoriesForLanguages([
				{ languages: ['GDScript'], totalSeconds: 9000 },
				{ languages: ['HTML', 'CSS'], totalSeconds: 4000 },
				{ languages: ['Python'], totalSeconds: 100 }
			])
		).toEqual(['game', 'web']);
		expect(categoriesForLanguages([{ languages: ['lapse'], totalSeconds: 60 }])).toEqual(['art']);
	});

	it('names the best prize the paws would buy', () => {
		const prizes = [
			{ name: 'Grant', price: 5 },
			{ name: 'Plush', price: 15 },
			{ name: 'Tablet', price: 35 }
		];
		expect(prizeFor(20, prizes)?.name).toBe('Plush');
		expect(prizeFor(4, prizes)).toBeNull();
	});

	it('puts the right article in front of a prize', () => {
		expect(withArticle('Domain Grant')).toBe('a Domain Grant');
		expect(withArticle('iPad Air')).toBe('an iPad Air');
		expect(withArticle('Apple Developer Licence')).toBe('an Apple Developer Licence');
		expect(withArticle('USB Drive')).toBe('a USB Drive');
		expect(withArticle('cat ears')).toBe('cat ears');
		expect(withArticle('Chess Set')).toBe('a Chess Set');
	});

	it('says how many dollars of a round-amount grant the paws cover', () => {
		const shop = [
			{ name: 'Pet Food Grant', price: 5, kind: 'grant' },
			{ name: 'Fursuit Grant', price: 10, kind: 'grant' },
			{ name: 'Domain Grant', price: 11, kind: 'grant' },
			{ name: 'iPad Air', price: 5, kind: 'grant' },
			{ name: 'Sticker Grant', price: 5, kind: 'shipment' }
		];
		// Only "… Grant" items priced in fives count, and never the one already named.
		for (const seed of ['a', 'b', 'c', 'd', 'e', 'f'])
			expect(['Pet Food Grant', 'Fursuit Grant']).toContain(grantFor(15, shop, seed)!.name);
		expect(grantFor(15, shop, 'a', 'Fursuit Grant')).toEqual({
			name: 'Pet Food Grant',
			dollars: 15
		});
		expect(grantFor(17, shop, 'a', 'Pet Food Grant')).toEqual({
			name: 'Fursuit Grant',
			dollars: 10
		});
		// Ten of one thing is the most an order holds.
		expect(grantFor(80, [shop[0]!], 'a')!.dollars).toBe(50);
		expect(grantFor(4, shop, 'a')).toBeNull();
		expect(grantFor(15, shop, 'same')).toEqual(grantFor(15, shop, 'same'));
	});
});
