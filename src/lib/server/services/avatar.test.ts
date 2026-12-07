import { describe, expect, it } from 'vitest';
import { avatarOrNull, publicName } from './users.ts';

describe('avatars', () => {
	it('keeps full https links and drops everything else', () => {
		expect(avatarOrNull('https://avatars.slack-edge.com/a.png')).toBe(
			'https://avatars.slack-edge.com/a.png'
		);
		expect(avatarOrNull('images/rex_main_front.png')).toBeNull();
		expect(avatarOrNull('javascript:alert(1)')).toBeNull();
		expect(avatarOrNull('http://example.com/a.png')).toBeNull();
		expect(avatarOrNull(null)).toBeNull();
	});
});

describe('public names', () => {
	it('uses a chosen name, else first name and last initial', () => {
		const base = { nickname: '', slackHandle: '', firstName: 'Mira', lastName: 'Fox' };
		expect(publicName({ ...base, nickname: 'mirafox' })).toBe('mirafox');
		expect(publicName({ ...base, slackHandle: 'mira' })).toBe('mira');
		expect(publicName(base)).toBe('Mira F.');
		expect(publicName({ ...base, firstName: '', lastName: '' })).toBe('Maker');
	});
});
