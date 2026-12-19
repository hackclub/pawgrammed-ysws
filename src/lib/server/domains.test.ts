import { describe, expect, it } from 'vitest';
import { aliasRedirect } from './domains.ts';

describe('aliasRedirect', () => {
	it('sends the old and short hostnames to tailon.hackclub.com, keeping path and query', () => {
		expect(aliasRedirect('pawgrammed.hackclub.com', '/dashboard/projects?x=1')).toBe(
			'https://tailon.hackclub.com/dashboard/projects?x=1'
		);
		expect(aliasRedirect('paw.hackclub.com', '/uploads/screenshots/a.png')).toBe(
			'https://tailon.hackclub.com/uploads/screenshots/a.png'
		);
		expect(aliasRedirect('PAW.hackclub.com:443', '/')).toBe('https://tailon.hackclub.com/');
		// Orchard's own address for the deployment is not a second way in.
		expect(aliasRedirect('4c1b17d32a-f3a7bd.k.hackclub.dev', '/dashboard')).toBe(
			'https://tailon.hackclub.com/dashboard'
		);
	});

	it('serves the main site and anything else normally', () => {
		expect(aliasRedirect('tailon.hackclub.com', '/')).toBeNull();
		expect(
			aliasRedirect('pawgrammed-ysws.ysws-pawgrammed-586367.svc.cluster.local:3000', '/healthz')
		).toBeNull();
		expect(aliasRedirect(null, '/')).toBeNull();
	});
});
