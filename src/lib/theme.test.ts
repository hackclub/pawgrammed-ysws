import { describe, expect, it } from 'vitest';
import { isNight, nextSwitch, parseChoice, resolveTheme } from './theme.ts';

const at = (h: number, m = 0) => new Date(2026, 11, 24, h, m);

describe('theme', () => {
	it('treats anything but light or dark as automatic', () => {
		expect(parseChoice('light')).toBe('light');
		expect(parseChoice('dark')).toBe('dark');
		expect(parseChoice('system')).toBe('system');
		expect(parseChoice(null)).toBe('auto');
		expect(parseChoice('purple')).toBe('auto');
	});

	it('is night from 18:00 until 08:00', () => {
		expect(isNight(at(17, 59))).toBe(false);
		expect(isNight(at(18))).toBe(true);
		expect(isNight(at(23, 30))).toBe(true);
		expect(isNight(at(0))).toBe(true);
		expect(isNight(at(7, 59))).toBe(true);
		expect(isNight(at(8))).toBe(false);
		expect(isNight(at(12))).toBe(false);
	});

	it('follows the clock only when nothing was chosen', () => {
		expect(resolveTheme('auto', at(21), false)).toBe('dark');
		expect(resolveTheme('auto', at(10), true)).toBe('light');
		expect(resolveTheme('light', at(21), true)).toBe('light');
		expect(resolveTheme('dark', at(10), false)).toBe('dark');
	});

	it('follows the device when set to system, whatever the time', () => {
		expect(resolveTheme('system', at(10), true)).toBe('dark');
		expect(resolveTheme('system', at(21), false)).toBe('light');
	});

	it('finds the next automatic switch', () => {
		expect(nextSwitch(at(3, 15))).toEqual(at(8));
		expect(nextSwitch(at(8))).toEqual(at(18));
		expect(nextSwitch(at(12, 40))).toEqual(at(18));
		expect(nextSwitch(at(18))).toEqual(new Date(2026, 11, 25, 8));
		expect(nextSwitch(at(23, 59))).toEqual(new Date(2026, 11, 25, 8));
	});
});
