import type { RequestEvent } from '@sveltejs/kit';
import { describe, expect, it } from 'vitest';
import { bannedMayVisit, isCrossSiteWrite, rateLimitKey } from './security';
import { safeReturnTo } from './validation';

const site = 'https://tailon.hackclub.com';
function event(method: string, headers: Record<string, string> = {}) {
	return {
		request: new Request(`${site}/dashboard/shop`, { method, headers }),
		url: new URL(`${site}/dashboard/shop`)
	} as unknown as RequestEvent;
}

describe('rateLimitKey', () => {
	it('keeps IPv4 as is and groups IPv6 by /64', () => {
		expect(rateLimitKey('203.0.113.7')).toBe('203.0.113.7');
		expect(rateLimitKey('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2::/64');
		expect(rateLimitKey('2001:0DB8:0001:0002:ffff:1:2:3')).toBe('2001:db8:1:2::/64');
		expect(rateLimitKey('2001:db8::1')).toBe('2001:db8:0:0::/64');
		expect(rateLimitKey('::1')).toBe('0:0:0:0::/64');
	});
});

describe('safeReturnTo', () => {
	it('only allows plain paths on this site', () => {
		expect(safeReturnTo('/dashboard/shop?x=1')).toBe('/dashboard/shop?x=1');
		for (const bad of [
			'//evil.com',
			'/\\evil.com',
			'/\t/evil.com',
			'/\n/evil.com',
			'https://evil.com',
			'',
			null
		])
			expect(safeReturnTo(bad)).toBe('/dashboard');
	});
});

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

describe('bannedMayVisit', () => {
	it('leaves flagged makers only the home page, logout, login callback and public files', () => {
		for (const ok of [
			'/',
			'/healthz',
			'/logout',
			'/auth/callback',
			'/uploads/screenshots/[name]',
			'/api/webhooks/ari'
		])
			expect(bannedMayVisit(ok)).toBe(true);
		for (const no of [
			'/dashboard',
			'/dashboard/shop',
			'/dashboard/projects',
			'/login',
			'/authx',
			'/logoutx',
			'/nonexistent'
		])
			expect(bannedMayVisit(no)).toBe(false);
	});
});
