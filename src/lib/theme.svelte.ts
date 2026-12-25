// The theme in the browser: what was chosen, what is showing, and the switch between them.
// app.html has already set <html data-theme> before the first paint; this picks it up from there.
import {
	THEME_COLOR,
	THEME_KEY,
	nextSwitch,
	parseChoice,
	resolveTheme,
	type Theme,
	type ThemeChoice
} from './theme.ts';

function readChoice(): ThemeChoice {
	try {
		return parseChoice(localStorage.getItem(THEME_KEY));
	} catch {
		return 'auto';
	}
}

class ThemeState {
	choice = $state<ThemeChoice>('auto');
	current = $state<Theme>('light');
	#timer: ReturnType<typeof setTimeout> | undefined;
	#started = false;
	#systemDark: MediaQueryList | undefined;

	/** Called once from the root layout; safe to call again. */
	start() {
		if (this.#started || typeof window === 'undefined') return;
		this.#started = true;
		this.#systemDark = matchMedia('(prefers-color-scheme: dark)');
		this.choice = readChoice();
		this.current = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
		this.#apply(false);
		// Another tab changed it.
		window.addEventListener('storage', (e) => {
			if (e.key !== THEME_KEY) return;
			this.choice = parseChoice(e.newValue);
			this.#apply(true);
		});
		// The device switched between light and dark: only matters when following it.
		this.#systemDark.addEventListener('change', () => {
			if (this.choice === 'system') this.#apply(true);
		});
		// A laptop woken at night after the timer was due: check again when the page is seen.
		document.addEventListener('visibilitychange', () => {
			if (document.visibilityState === 'visible') this.#apply(true);
		});
	}

	/** Pick light, dark, the device's setting, or back to automatic. */
	set(choice: ThemeChoice) {
		this.choice = choice;
		try {
			if (choice === 'auto') localStorage.removeItem(THEME_KEY);
			else localStorage.setItem(THEME_KEY, choice);
		} catch {
			// Private mode or storage off: it still applies for this page.
		}
		this.#apply(true);
	}

	/** The quick toggle: whatever is showing now, switch to the other one and keep it. */
	toggle() {
		this.set(this.current === 'dark' ? 'light' : 'dark');
	}

	#apply(animate: boolean) {
		const next = resolveTheme(this.choice, new Date(), this.#systemDark?.matches ?? false);
		const root = document.documentElement;
		// State changes now (so a quick second toggle sees it); the page may cross-fade to it.
		this.current = next;
		const change = () => {
			root.dataset.theme = next;
			document
				.querySelector('meta[name="theme-color"]')
				?.setAttribute('content', THEME_COLOR[next]);
		};
		if (root.dataset.theme === next) change();
		else if (
			animate &&
			document.startViewTransition &&
			!matchMedia('(prefers-reduced-motion: reduce)').matches
		) {
			document.startViewTransition(change);
		} else change();

		clearTimeout(this.#timer);
		if (this.choice === 'auto') {
			const wait = nextSwitch(new Date()).getTime() - Date.now();
			// setTimeout can't wait longer than ~24.8 days; the switch is at most 14 hours away.
			this.#timer = setTimeout(() => this.#apply(true), Math.max(1000, wait + 1000));
		}
	}
}

export const theme = new ThemeState();
