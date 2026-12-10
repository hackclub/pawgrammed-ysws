// Short hostnames that should send visitors to the main site, keeping the path.
const ALIASES: Record<string, string> = {
	'paw.hackclub.com': 'https://pawgrammed.hackclub.com'
};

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
