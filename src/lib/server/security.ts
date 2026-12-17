import net from 'node:net';
import type { RequestEvent } from '@sveltejs/kit';

const CLOUDFLARE = new net.BlockList();
for (const cidr of [
	'173.245.48.0/20',
	'103.21.244.0/22',
	'103.22.200.0/22',
	'103.31.4.0/22',
	'141.101.64.0/18',
	'108.162.192.0/18',
	'190.93.240.0/20',
	'188.114.96.0/20',
	'197.234.240.0/22',
	'198.41.128.0/17',
	'162.158.0.0/15',
	'104.16.0.0/13',
	'104.24.0.0/14',
	'172.64.0.0/13',
	'131.0.72.0/22'
]) {
	const [addr, bits] = cidr.split('/');
	CLOUDFLARE.addSubnet(addr!, Number(bits), 'ipv4');
}
for (const cidr of [
	'2400:cb00::/32',
	'2606:4700::/32',
	'2803:f800::/32',
	'2405:b500::/32',
	'2405:8100::/32',
	'2a06:98c0::/29',
	'2c0f:f248::/32'
]) {
	const [addr, bits] = cidr.split('/');
	CLOUDFLARE.addSubnet(addr!, Number(bits), 'ipv6');
}

/**
 * The visitor's IP. Behind Cloudflare the direct peer is a Cloudflare edge shared by many
 * people, so CF-Connecting-IP is used, but only when the request really came from Cloudflare.
 */
export function clientIp(event: RequestEvent) {
	let ip: string;
	try {
		ip = event.getClientAddress().replace(/^::ffff:/, '');
	} catch {
		return 'unknown';
	}
	const cf = (event.request.headers.get('cf-connecting-ip') ?? '').trim();
	if (cf && net.isIP(cf) && net.isIP(ip) && CLOUDFLARE.check(ip, net.isIPv6(ip) ? 'ipv6' : 'ipv4'))
		return cf;
	return ip;
}

/**
 * What a visitor is rate limited by: the address itself for IPv4, the /64 for IPv6, since one
 * person usually gets a whole /64 and could otherwise rotate through it.
 */
export function rateLimitKey(ip: string) {
	if (!net.isIPv6(ip)) return ip;
	const [head = '', tail = ''] = ip.toLowerCase().split('%')[0]!.split('::');
	const left = head ? head.split(':') : [];
	const right = ip.includes('::') ? (tail ? tail.split(':') : []) : [];
	const groups = ip.includes('::')
		? [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right]
		: left;
	return `${groups
		.slice(0, 4)
		.map((g) => g.replace(/^0+(?=.)/, ''))
		.join(':')}::/64`;
}

const buckets = new Map<string, { count: number; reset: number }>();

/** Fixed-window limiter. Returns seconds to wait, or 0 if allowed. */
export function rateLimit(key: string, limit: number, windowMs: number) {
	const now = Date.now();
	let bucket = buckets.get(key);
	if (!bucket || now > bucket.reset) {
		bucket = { count: 0, reset: now + windowMs };
		buckets.set(key, bucket);
	}
	bucket.count++;
	return bucket.count > limit ? Math.ceil((bucket.reset - now) / 1000) : 0;
}

setInterval(() => {
	const now = Date.now();
	for (const [key, bucket] of buckets) if (now > bucket.reset) buckets.delete(key);
}, 60_000).unref();

/**
 * Every *.hackclub.com site counts as the same site, so SameSite cookies alone don't stop
 * a sibling site from posting here with a visitor's session. Only accept changes the
 * browser says came from this exact origin.
 */
export function isCrossSiteWrite(event: RequestEvent) {
	const method = event.request.method;
	if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return false;
	const fetchSite = event.request.headers.get('sec-fetch-site');
	if (fetchSite) return fetchSite !== 'same-origin' && fetchSite !== 'none';
	const origin = event.request.headers.get('origin');
	if (origin) return origin !== event.url.origin;
	// Every current browser sends one of these on a write. With neither, we can't tell where the
	// request came from, so refuse it rather than trust it. (Kit's own origin check would also
	// stop form posts in production, but this one shouldn't lean on it.)
	return true;
}

/** Where makers flagged on Hackatime are sent. */
export const FRAUD_URL = 'https://fraud.hackclub.com';

/**
 * What a flagged (banned) maker may still open: the public home page, logging out, the
 * login callback, public screenshots and machine endpoints. Everything else sends them to
 * FRAUD_URL. `path` is the matched route id (or the decoded path when nothing matched).
 */
export function bannedMayVisit(path: string) {
	const under = (p: string) => path === p || path.startsWith(`${p}/`);
	return (
		path === '/' ||
		path === '/healthz' ||
		under('/logout') ||
		under('/auth') ||
		under('/uploads') ||
		under('/api/webhooks')
	);
}
