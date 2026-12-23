// Usage counts we keep ourselves (see /api/track): page visits with the time in view, and idea
// rolls. Nothing here may ever break or slow the page, so every failure is swallowed.
import { TRACKED_PAGES } from './tracking.ts';

type Report =
	| { kind: 'visit'; id: string; route: string; seconds: number }
	| { kind: 'idea_rolled'; detail: string };

function send(report: Report) {
	try {
		const body = JSON.stringify(report);
		// A beacon still goes out while the page is closing; fetch is the fallback.
		if (navigator.sendBeacon?.('/api/track', body)) return;
		void fetch('/api/track', { method: 'POST', body, keepalive: true }).catch(() => {});
	} catch {
		// ignore
	}
}

export function trackIdeaRolled(key: string) {
	if (typeof window === 'undefined') return;
	send({ kind: 'idea_rolled', detail: key });
}

type Visit = { id: string; path: string; route: string; ms: number; since: number | null };
let visit: Visit | null = null;

const newId = () =>
	typeof crypto.randomUUID === 'function'
		? crypto.randomUUID()
		: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

function report() {
	if (!visit) return;
	const ms = visit.ms + (visit.since === null ? 0 : performance.now() - visit.since);
	send({ kind: 'visit', id: visit.id, route: visit.route, seconds: Math.round(ms / 1000) });
}

/** Call after every navigation: closes the visit to the last page and opens one for this page. */
export function pageShown(route: string | null, path: string) {
	if (typeof window === 'undefined') return;
	if (visit?.path === path) return; // only the query string changed
	const hadTime = visit !== null;
	if (hadTime) report();
	visit = null;
	if (!route || !(route in TRACKED_PAGES)) return;
	const visible = document.visibilityState === 'visible';
	visit = { id: newId(), path, route, ms: 0, since: visible ? performance.now() : null };
	report();
}

/** Call when the tab is hidden or shown: only time in view counts, and hiding saves it. */
export function visibilityChanged() {
	if (!visit) return;
	if (document.visibilityState === 'visible') {
		visit.since ??= performance.now();
		return;
	}
	if (visit.since !== null) {
		visit.ms += performance.now() - visit.since;
		visit.since = null;
	}
	report();
}
