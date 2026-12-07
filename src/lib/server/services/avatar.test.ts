import { describe, expect, it } from 'vitest';
import { avatarOrNull } from './users.ts';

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
