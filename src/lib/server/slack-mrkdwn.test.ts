import { describe, expect, it } from 'vitest';
import { mrkdwnToHtml } from './slack-mrkdwn';

describe('mrkdwnToHtml', () => {
	it('escapes everything Slack sends', () => {
		expect(mrkdwnToHtml('&lt;script&gt;alert(1)&lt;/script&gt; &amp; "q"')).toBe(
			'&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;q&quot;'
		);
	});

	it('formats bold, italic, strike and code', () => {
		expect(mrkdwnToHtml('*big* _soft_ ~gone~ `x < y`')).toBe(
			'<b>big</b> <i>soft</i> <s>gone</s> <code>x &lt; y</code>'
		);
		expect(mrkdwnToHtml('2*3*4 and snake_case_name')).toBe('2*3*4 and snake_case_name');
	});

	it('keeps line breaks, quotes and code blocks', () => {
		expect(mrkdwnToHtml('one\ntwo')).toBe('one<br />two');
		expect(mrkdwnToHtml('&gt; said\n&gt; this\nok')).toBe(
			'<blockquote>said<br />this</blockquote>ok'
		);
		expect(mrkdwnToHtml('```\n*a* &lt;b&gt;\n```')).toBe('<pre>*a* &lt;b&gt;</pre>');
	});

	it('links only to web and mail addresses', () => {
		expect(mrkdwnToHtml('<https://hackclub.com|Hack Club>')).toBe(
			'<a href="https://hackclub.com" target="_blank" rel="noopener noreferrer">Hack Club</a>'
		);
		expect(mrkdwnToHtml('<https://a.com/?x=1&amp;y=2>')).toContain(
			'href="https://a.com/?x=1&amp;y=2"'
		);
		expect(mrkdwnToHtml('<javascript:alert(1)|click>')).toBe('click');
		expect(mrkdwnToHtml('<https://x.com" onclick="evil|hi>')).toContain(
			'href="https://x.com&quot; onclick=&quot;evil"'
		);
	});

	it('names mentions and specials', () => {
		const users = { U1: 'agm' };
		expect(mrkdwnToHtml('hi <@U1> and <@U2>', { users })).toBe(
			'hi <span class="mention">@agm</span> and <span class="mention">@someone</span>'
		);
		expect(mrkdwnToHtml('<!channel> see <#C1|tailon-help>')).toBe(
			'<span class="mention">@channel</span> see <span class="mention">#tailon-help</span>'
		);
		expect(mrkdwnToHtml('<!subteam^S1|@mods> <!date^1|Dec 20>')).toBe(
			'<span class="mention">@mods</span> <span class="mention">Dec 20</span>'
		);
	});

	it('turns emoji names into emoji, custom ones into images', () => {
		const customEmoji = {
			'hcb-icon': 'https://emoji.slack-edge.com/T/hcb-icon/1.png',
			hcb: 'alias:hcb-icon',
			bad: 'javascript:alert(1)'
		};
		expect(mrkdwnToHtml(':tada: :thumbsup::skin-tone-3:')).toBe('🎉 👍');
		expect(mrkdwnToHtml(':hcb:', { customEmoji })).toBe(
			'<img class="emoji" src="https://emoji.slack-edge.com/T/hcb-icon/1.png" alt=":hcb-icon:" title=":hcb-icon:" />'
		);
		expect(mrkdwnToHtml(':bad: :nope:', { customEmoji })).toBe(':bad: :nope:');
	});
});
