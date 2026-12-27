import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockFetch } from '../testing/fetch';
import {
	githubRepoCheck,
	isMovingImage,
	isVideoLink,
	lastNameProblem,
	lastNameWarning,
	shipProblems
} from './ship-checks';

afterEach(() => vi.unstubAllGlobals());

const fullAddress = {
	line1: '1 St',
	city: 'Pune',
	state: 'MH',
	postalCode: '411001',
	country: 'IN'
};

describe('ship checks', () => {
	it('blocks placeholder last names and lets real ones through', () => {
		for (const bad of ['', 'x', 'N/A', 'none', '123', 'Smith2', '-'])
			expect(lastNameProblem(bad)).not.toBeNull();
		for (const ok of ['Singh', 'Ng', "O'Brien", 'de la Cruz', 'Lee'])
			expect(lastNameProblem(ok)).toBeNull();
	});

	it('only warns about names that could still be real', () => {
		expect(lastNameWarning('Aditya', 'S.')).toMatch(/initials/);
		expect(lastNameWarning('Lee', 'Lee')).toMatch(/repeats/);
		expect(lastNameWarning('Aditya', 'Singh')).toBeNull();
		expect(lastNameWarning('Aditya', 'Ng')).toBeNull();
	});

	it('spots video playable links and moving screenshots', () => {
		expect(isVideoLink('https://www.youtube.com/watch?v=x')).toBe(true);
		expect(isVideoLink('https://youtu.be/x')).toBe(true);
		expect(isVideoLink('https://example.com/demo.mp4')).toBe(true);
		expect(isVideoLink('https://maker.github.io/game')).toBe(false);
		expect(isMovingImage('https://cdn.hackclub.com/a.gif')).toBe(true);
		expect(isMovingImage('https://cdn.hackclub.com/a.png')).toBe(false);
	});

	it('checks the GitHub repo exists and has a README, and never blocks when GitHub is down', async () => {
		mockFetch((url) => {
			if (url.pathname === '/repos/me/gone') return new Response('', { status: 404 });
			if (url.pathname === '/repos/me/bare') return Response.json({});
			if (url.pathname === '/repos/me/bare/readme') return new Response('', { status: 404 });
			if (url.pathname.startsWith('/repos/me/good')) return Response.json({});
			return new Response('', { status: 503 });
		});
		expect(await githubRepoCheck('https://github.com/me/gone')).toEqual({
			exists: false,
			hasReadme: false
		});
		expect(await githubRepoCheck('https://github.com/me/bare.git')).toEqual({
			exists: true,
			hasReadme: false
		});
		expect(await githubRepoCheck('https://github.com/me/good')).toEqual({
			exists: true,
			hasReadme: true
		});
		expect(await githubRepoCheck('https://github.com/me/flaky')).toBeNull();
		expect(await githubRepoCheck('https://gitlab.com/me/good')).toBeNull();

		const problems = await shipProblems(
			{
				repoUrl: 'https://github.com/me/bare',
				demoUrl: 'https://youtu.be/x',
				screenshotUrl: 'https://cdn.hackclub.com/a.gif'
			},
			{ firstName: 'Ana', lastName: 'x', birthday: '2010-01-01', address: fullAddress }
		);
		expect(problems).toHaveLength(4);
	});

	it('asks for a real name, birthday and address before shipping', async () => {
		mockFetch(() => new Response('', { status: 503 }));
		const links = { repoUrl: '', demoUrl: 'https://a.dev', screenshotUrl: 'https://a.dev/a.png' };
		const ok = {
			firstName: 'Ana',
			lastName: 'Silva',
			birthday: '2010-01-01',
			address: fullAddress
		};
		expect(await shipProblems(links, ok)).toEqual([]);
		expect(await shipProblems(links, { ...ok, firstName: 'A.' })).toEqual([
			expect.stringMatching(/only an initial/)
		]);
		// An initial surname needs an organizer's note; with one it ships.
		expect(await shipProblems(links, { ...ok, lastName: 'S' })).toEqual([
			expect.stringMatching(/initials.*#tailon-help/)
		]);
		expect(await shipProblems(links, { ...ok, lastName: 'S', nameNote: 'Checked.' })).toEqual([]);
		expect(await shipProblems(links, { ...ok, lastName: '' })).toEqual([
			expect.stringMatching(/no last name/)
		]);
		expect(
			await shipProblems(links, { ...ok, birthday: null, address: { ...fullAddress, city: '' } })
		).toEqual([expect.stringMatching(/birthday/), expect.stringMatching(/address/)]);
	});

	it('takes a video as the demo of a hardware project, and only of one', async () => {
		mockFetch(() => new Response('', { status: 503 }));
		const video = {
			repoUrl: '',
			demoUrl: 'https://youtu.be/x',
			screenshotUrl: 'https://a.dev/a.png'
		};
		const ok = {
			firstName: 'Ana',
			lastName: 'Silva',
			birthday: '2010-01-01',
			address: fullAddress
		};
		expect(await shipProblems({ ...video, track: 'hardware' }, ok)).toEqual([]);
		expect(await shipProblems({ ...video, track: 'software' }, ok)).toEqual([
			expect.stringMatching(/playable link is a video/)
		]);
		expect(await shipProblems(video, ok)).toHaveLength(1);
	});
});
