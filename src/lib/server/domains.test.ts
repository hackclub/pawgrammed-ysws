import { describe, expect, it } from 'vitest';
import { aliasRedirect } from './domains.ts';

describe('aliasRedirect', () => {
	it('sends paw.hackclub.com to the main site, keeping path and query', () => {
		expect(aliasRedirect('paw.hackclub.com', '/dashboard/projects?x=1')).toBe(
			'https://pawgrammed.hackclub.com/dashboard/projects?x=1'
		);
		expect(aliasRedirect('PAW.hackclub.com:443', '/')).toBe('https://pawgrammed.hackclub.com/');
	});

	it('serves the main site and anything else normally', () => {
		expect(aliasRedirect('pawgrammed.hackclub.com', '/')).toBeNull();
		expect(
			aliasRedirect('pawgrammed-ysws.ysws-pawgrammed-586367.svc.cluster.local:3000', '/healthz')
		).toBeNull();
		expect(aliasRedirect(null, '/')).toBeNull();
	});
});
