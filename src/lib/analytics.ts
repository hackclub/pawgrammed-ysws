type Plausible = (event: string, options?: { props?: Record<string, string> }) => void;

/** Counts something a maker did in Plausible. Does nothing if the script is blocked. */
export function track(event: string, props?: Record<string, string>) {
	if (typeof window === 'undefined') return;
	const plausible = (window as { plausible?: Plausible }).plausible;
	try {
		plausible?.(event, props ? { props } : undefined);
	} catch {
		// Analytics must never break the page.
	}
}
