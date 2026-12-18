import { describe, expect, it } from 'vitest';
import { dmBlocks } from './slack';

describe('dmBlocks', () => {
	it('puts the text, an empty line, then a link button', () => {
		const blocks = dmBlocks('Hello', {
			label: 'Your Orders',
			url: 'https://t.test/dashboard/orders'
		});
		expect(blocks).toEqual([
			{ type: 'section', text: { type: 'mrkdwn', text: 'Hello\n​' } },
			{
				type: 'actions',
				elements: [
					{
						type: 'button',
						text: { type: 'plain_text', text: 'Your Orders', emoji: true },
						url: 'https://t.test/dashboard/orders'
					}
				]
			}
		]);
	});
});
