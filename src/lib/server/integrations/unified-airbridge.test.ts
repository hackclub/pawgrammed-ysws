import { afterEach, describe, expect, it, vi } from 'vitest';
import { exactVariants, findUnifiedDuplicates, unifiedSource } from './unified';

// No Unified token: the check goes through Hack Club's public Airbridge instead.
vi.mock('$app/env/private', async (importOriginal) => ({
	...(await importOriginal<Record<string, unknown>>()),
	UNIFIED_AIRTABLE_TOKEN: undefined
}));

describe('exactVariants', () => {
	it('writes a link the ways people usually store it', () => {
		expect(exactVariants('github.com/rex/paws')).toEqual(
			expect.arrayContaining([
				'https://github.com/rex/paws',
				'https://github.com/rex/paws/',
				'https://github.com/rex/paws.git',
				'https://www.github.com/rex/paws',
				'http://github.com/rex/paws'
			])
		);
	});
});

describe('findUnifiedDuplicates without a token', () => {
	afterEach(() => vi.unstubAllGlobals());

	it('asks Airbridge for whole-link matches and ignores Tailon itself', async () => {
		expect(unifiedSource()).toBe('airbridge');
		const fetchMock = vi.fn(() =>
			Promise.resolve(
				Response.json([
					{
						id: 'rec1',
						fields: {
							'Code URL': 'https://github.com/Rex/Bridge',
							'YSWS–Name': ['Arcade'],
							'Hours Spent': 7.5,
							'Approved At': '2026-11-02'
						}
					},
					{
						id: 'rec2',
						fields: { 'Code URL': 'https://github.com/rex/bridge', 'YSWS–Name': ['Tailon'] }
					}
				])
			)
		);
		vi.stubGlobal('fetch', fetchMock);
		const result = await findUnifiedDuplicates({
			codeUrl: 'https://github.com/Rex/Bridge.git',
			playableUrl: 'https://rex.dev'
		});
		expect(result).toMatchObject({ status: 'found', exactOnly: true });
		expect(result.matches).toHaveLength(1);
		expect(result.matches[0]).toMatchObject({
			program: 'Arcade',
			hours: 7.5,
			approvedAt: '2026-11-02',
			matchedOn: ['code']
		});

		const url = new URL(String((fetchMock.mock.calls[0] as unknown[])[0]));
		expect(url.hostname).toBe('airbridge.hackclub.com');
		expect(url.pathname).toBe('/v0.1/Unified%20YSWS%20Projects%20DB/Approved%20Projects');
		const select = JSON.parse(url.searchParams.get('select')!) as { filterByFormula: string };
		expect(select.filterByFormula).toContain('LOWER({Code URL})="https://github.com/rex/bridge"');
		expect(select.filterByFormula).toContain(
			'LOWER({Playable URL})="https://github.com/rex/bridge/"'
		);
		// Airbridge only allows a few functions and turns away long formulas.
		expect(select.filterByFormula).not.toContain('FIND(');
		expect(select.filterByFormula.length).toBeLessThan(4000);
	});

	it('says clear when Airbridge finds nothing', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(() => Promise.resolve(Response.json([])))
		);
		const result = await findUnifiedDuplicates({
			codeUrl: 'https://github.com/rex/brand-new',
			playableUrl: ''
		});
		expect(result).toMatchObject({ status: 'clear', exactOnly: true, matches: [] });
	});

	it('says inconclusive (not clear) when Airbridge fails', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(() => Promise.resolve(Response.json({ error: { statusCode: 400 } }, { status: 400 })))
		);
		const result = await findUnifiedDuplicates({
			codeUrl: 'https://github.com/rex/airbridge-down',
			playableUrl: ''
		});
		expect(result.status).toBe('inconclusive');
	});

	it('says inconclusive for links too long to look up, without calling Airbridge', async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);
		const result = await findUnifiedDuplicates({
			codeUrl: `https://example.com/${'a'.repeat(150)}`,
			playableUrl: ''
		});
		expect(result.status).toBe('inconclusive');
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('keeps the formula within the limit for two long links', async () => {
		const fetchMock = vi.fn(() => Promise.resolve(Response.json([])));
		vi.stubGlobal('fetch', fetchMock);
		await findUnifiedDuplicates({
			codeUrl: `https://github.com/rex/${'c'.repeat(81)}`,
			playableUrl: `https://rex.dev/${'p'.repeat(92)}`
		});
		const url = new URL(String((fetchMock.mock.calls[0] as unknown[])[0]));
		const select = JSON.parse(url.searchParams.get('select')!) as { filterByFormula: string };
		expect(select.filterByFormula.length).toBeLessThan(4000);
	});
});
