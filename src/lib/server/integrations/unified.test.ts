import { afterEach, describe, expect, it, vi } from 'vitest';
import { findUnifiedDuplicates, formulaString, normalizeLink, sameProject } from './unified';

describe('normalizeLink', () => {
	it.each([
		['https://GitHub.com/Rex/Paws.git/', 'github.com/rex/paws'],
		['http://www.github.com/rex/paws?tab=readme#top', 'github.com/rex/paws'],
		['github.com/rex/paws', 'github.com/rex/paws'],
		['  ', '']
	])('%s → %s', (input, expected) => {
		expect(normalizeLink(input)).toBe(expected);
	});
});

describe('sameProject', () => {
	it('matches sub-paths but not prefixes of other names', () => {
		expect(sameProject('github.com/rex/paws', 'github.com/rex/paws/tree/main')).toBe(true);
		expect(sameProject('github.com/rex/paws', 'github.com/rex/paws-two')).toBe(false);
		expect(sameProject('', 'github.com/rex/paws')).toBe(false);
	});
});

describe('formulaString', () => {
	it('escapes quotes, backslashes and control characters', () => {
		expect(formulaString('a"b\\c\nd')).toBe('a\\"b\\\\cd');
	});
});

describe('findUnifiedDuplicates', () => {
	afterEach(() => vi.unstubAllGlobals());

	it('reports matches from other programs and ignores Pawgrammed itself', async () => {
		const fetchMock = vi.fn(() =>
			Promise.resolve(
				Response.json({
					records: [
						{
							id: 'rec1',
							fields: {
								'Code URL': 'https://github.com/rex/paws',
								'Playable URL': 'https://rex.dev',
								'YSWS–Name': 'Arcade',
								'Override Hours Spent': '12'
							}
						},
						{
							id: 'rec2',
							fields: { 'Code URL': 'https://github.com/rex/paws', 'YSWS–Name': 'Pawgrammed' }
						},
						{
							id: 'rec3',
							fields: { 'Code URL': 'https://github.com/rex/paws-two', 'YSWS–Name': 'Other' }
						}
					]
				})
			)
		);
		vi.stubGlobal('fetch', fetchMock);
		const result = await findUnifiedDuplicates({
			codeUrl: 'https://github.com/Rex/Paws.git',
			playableUrl: ''
		});
		expect(result.status).toBe('found');
		expect(result.matches).toHaveLength(1);
		expect(result.matches[0]).toMatchObject({ program: 'Arcade', hours: 12, matchedOn: ['code'] });
		const url = new URL(String((fetchMock.mock.calls[0] as unknown[])[0]));
		expect(url.searchParams.get('filterByFormula')).toContain(
			'FIND("github.com/rex/paws", LOWER({Code URL}))'
		);
	});

	it('says inconclusive (not clear) when Airtable fails', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(() => Promise.resolve(new Response('nope', { status: 500 })))
		);
		const result = await findUnifiedDuplicates({
			codeUrl: 'https://github.com/rex/broken',
			playableUrl: ''
		});
		expect(result.status).toBe('inconclusive');
	});

	it('does not search for bare hosts', async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);
		const result = await findUnifiedDuplicates({ codeUrl: 'https://github.com', playableUrl: '' });
		expect(result.status).toBe('clear');
		expect(fetchMock).not.toHaveBeenCalled();
	});
});
