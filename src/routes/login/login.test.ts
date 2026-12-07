import { isRedirect } from '@sveltejs/kit';
import { describe, expect, it } from 'vitest';
import { GET } from './+server.ts';

function fakeEvent(path: string) {
	const jar = new Map<string, string>();
	return {
		url: new URL(`http://localhost${path}`),
		locals: { user: null, isAdmin: false },
		cookies: {
			get: (name: string) => jar.get(name),
			set: (name: string, value: string) => void jar.set(name, value)
		},
		jar
	};
}

describe('login', () => {
	it('sends visitors to Hack Club Auth with a state cookie', async () => {
		const event = fakeEvent('/login?return_to=/dashboard/shop');
		let location = '';
		try {
			// eslint-disable-next-line @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-explicit-any
			await GET(event as any);
		} catch (err) {
			if (!isRedirect(err)) throw err;
			location = err.location;
		}
		const url = new URL(location);
		expect(url.origin).toBe('https://auth.hackclub.com');
		expect(url.searchParams.get('state')).toBe(event.jar.get('hca_state'));
		expect(event.jar.get('return_to')).toBe('/dashboard/shop');
	});
});
