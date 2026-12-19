/** The site's home. Old and short hostnames redirect here, keeping the path. */
export const CANONICAL_ORIGIN = 'https://tailon.hackclub.com';

// Hostnames the site used to live on (or short links), and where they now go.
const ALIASES: Record<string, string> = {
	'pawgrammed.hackclub.com': CANONICAL_ORIGIN,
	'paw.hackclub.com': CANONICAL_ORIGIN,
	// Orchard's built-in hostname, which skips Cloudflare. Nothing should be served from it.
	'4c1b17d32a-f3a7bd.k.hackclub.dev': CANONICAL_ORIGIN
};

/** Our own former origins: links saved while the site lived there still count as ours. */
export const LEGACY_ORIGINS = Object.keys(ALIASES).map((host) => `https://${host}`);

/**
 * Where to redirect a request that arrived on an alias host, or null to serve it.
 * `host` must be the raw Host header: event.url is built from ORIGIN, so it never
 * shows the alias.
 */
export function aliasRedirect(host: string | null, pathAndQuery: string): string | null {
	if (!host) return null;
	const target = ALIASES[host.toLowerCase().replace(/:\d+$/, '')];
	return target ? `${target}${pathAndQuery}` : null;
}
