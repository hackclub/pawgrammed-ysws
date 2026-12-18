import { vi } from 'vitest';

type Route = (url: URL, init: RequestInit | undefined) => Response | Promise<Response> | undefined;

/** JSON bodies parse to objects, form bodies to plain key/value objects. */
function parseBody(raw: string): unknown {
	try {
		return JSON.parse(raw) as unknown;
	} catch {
		return Object.fromEntries(new URLSearchParams(raw));
	}
}

/** Replaces fetch with a router for the external services the app calls. Unrouted calls fail loudly. */
export function mockFetch(routes: Route) {
	const calls: { url: URL; method: string; body: unknown }[] = [];
	const fn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
		const url = new URL(
			typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
		);
		const raw = typeof init?.body === 'string' ? init.body : null;
		calls.push({
			url,
			method: init?.method ?? 'GET',
			body: raw ? parseBody(raw) : init?.body
		});
		const res = await routes(url, init);
		if (!res) throw new Error(`Unexpected fetch: ${init?.method ?? 'GET'} ${url.href}`);
		return res;
	});
	vi.stubGlobal('fetch', fn);
	return calls;
}
