import type { RequestEvent } from '@sveltejs/kit';
import { describe, expect, it } from 'vitest';
import { isCrossSiteWrite } from './security';

const site = 'https://pawgrammed.hackclub.com';
function event(method: string, headers: Record<string, string> = {}) {
	return {
		request: new Request(`${site}/dashboard/shop`, { method, headers }),
		url: new URL(`${site}/dashboard/shop`)
	} as unknown as RequestEvent;
}

describe('isCrossSiteWrite', () => {
	it('allows writes from this exact site', () => {
		expect(isCrossSiteWrite(event('POST', { 'sec-fetch-site': 'same-origin' }))).toBe(false);
		expect(isCrossSiteWrite(event('POST', { origin: site }))).toBe(false);
	});
	it('refuses writes from other sites, including sibling *.hackclub.com ones', () => {
		expect(isCrossSiteWrite(event('POST', { 'sec-fetch-site': 'same-site' }))).toBe(true);
		expect(isCrossSiteWrite(event('POST', { 'sec-fetch-site': 'cross-site' }))).toBe(true);
		expect(isCrossSiteWrite(event('POST', { origin: 'https://evil.hackclub.com' }))).toBe(true);
	});
	it('refuses writes that carry neither header', () => {
		expect(isCrossSiteWrite(event('POST'))).toBe(true);
	});
	it('leaves reads alone', () => {
		expect(isCrossSiteWrite(event('GET'))).toBe(false);
	});
});
