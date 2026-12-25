// Light and dark mode. A choice someone makes is kept in localStorage; with no choice the site
// follows the clock: dark from 18:00 to 08:00 local time. 'system' follows the device's own
// light or dark setting instead. The inline script in app.html applies the same rules before
// the first paint, so keep the two in step.

export type Theme = 'light' | 'dark';
export type ThemeChoice = Theme | 'auto' | 'system';

export const THEME_KEY = 'tailon-theme';
export const NIGHT_START_HOUR = 18;
export const NIGHT_END_HOUR = 8;

/** Background colour of the page in each theme, for the browser UI (`theme-color`). */
export const THEME_COLOR: Record<Theme, string> = { light: '#faf3e7', dark: '#171311' };

export function parseChoice(value: string | null | undefined): ThemeChoice {
	return value === 'light' || value === 'dark' || value === 'system' ? value : 'auto';
}

export function isNight(now: Date): boolean {
	const h = now.getHours();
	return h >= NIGHT_START_HOUR || h < NIGHT_END_HOUR;
}

/** `systemDark`: whether the device prefers dark (`prefers-color-scheme: dark`). */
export function resolveTheme(choice: ThemeChoice, now: Date, systemDark: boolean): Theme {
	if (choice === 'auto') return isNight(now) ? 'dark' : 'light';
	if (choice === 'system') return systemDark ? 'dark' : 'light';
	return choice;
}

/** The next time the automatic theme changes (08:00 or 18:00 local), after `now`. */
export function nextSwitch(now: Date): Date {
	const next = new Date(now);
	next.setMinutes(0, 0, 0);
	const h = now.getHours();
	if (h < NIGHT_END_HOUR) next.setHours(NIGHT_END_HOUR);
	else if (h < NIGHT_START_HOUR) next.setHours(NIGHT_START_HOUR);
	else {
		next.setDate(next.getDate() + 1);
		next.setHours(NIGHT_END_HOUR);
	}
	return next;
}
