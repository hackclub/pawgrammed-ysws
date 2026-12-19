import standardEmoji from './slack-emoji.json';

/**
 * Turns a Slack message's mrkdwn into safe HTML for the dashboard. Everything from Slack is
 * escaped; the only tags written are the ones made here (b, i, s, code, pre, blockquote, br, a,
 * img for custom emoji, span for mentions), and links only ever point at http(s) or mailto.
 *
 * The emoji table (slack-emoji.json) is generated from iamcal/emoji-data (MIT), which is where
 * Slack's own emoji names come from.
 */

export type MrkdwnContext = {
	/** Slack user id → display name, for <@U…> mentions. */
	users?: Record<string, string>;
	/** Custom emoji name → https image URL (or "alias:other"), from emoji.list. */
	customEmoji?: Record<string, string>;
};

const STANDARD = standardEmoji as Record<string, string>;

const escapeHtml = (s: string) =>
	s
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');

/** Slack sends &, < and > as entities; undo that before escaping for HTML ourselves. */
const unslack = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

const safeUrl = (raw: string) => {
	const url = unslack(raw).trim();
	return /^(https?:\/\/|mailto:)/i.test(url) ? url : null;
};

function emojiHtml(name: string, ctx: MrkdwnContext, depth = 0): string | null {
	const custom = ctx.customEmoji?.[name];
	if (custom && depth < 3) {
		if (custom.startsWith('alias:')) return emojiHtml(custom.slice(6), ctx, depth + 1);
		if (/^https:\/\//.test(custom))
			return `<img class="emoji" src="${escapeHtml(custom)}" alt=":${escapeHtml(name)}:" title=":${escapeHtml(name)}:" />`;
	}
	return STANDARD[name] ?? null;
}

/** One <…> token: a link, a mention or a special. Returns HTML. */
function angleToken(body: string, ctx: MrkdwnContext): string {
	const [target = '', ...rest] = body.split('|');
	const label = rest.join('|');
	if (target.startsWith('@')) {
		const id = target.slice(1);
		const name = ctx.users?.[id] || label || 'someone';
		return `<span class="mention">@${escapeHtml(unslack(name))}</span>`;
	}
	if (target.startsWith('#')) {
		return `<span class="mention">#${escapeHtml(unslack(label || 'channel'))}</span>`;
	}
	if (target.startsWith('!')) {
		const special = target.slice(1);
		if (special === 'here' || special === 'channel' || special === 'everyone')
			return `<span class="mention">@${special}</span>`;
		// User groups (<!subteam^ID|@handle>) and dates (<!date^…|fallback>) carry their own text.
		return label ? `<span class="mention">${escapeHtml(unslack(label))}</span>` : '';
	}
	const url = safeUrl(target);
	const text = escapeHtml(unslack(label || target.replace(/^mailto:/i, '')));
	if (!url) return text;
	return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${text}</a>`;
}

// Formatting marks only count next to a word edge, like Slack: "*bold*" yes, "2*3*4" no.
const EDGE_BEFORE = String.raw`(^|[\s(\[{"'\u0001\u0002])`;
const EDGE_AFTER = String.raw`(?=$|[\s)\]}.,!?;:"'\u0001\u0002])`;
const mark = (ch: string, tag: string) => ({
	re: new RegExp(`${EDGE_BEFORE}\\${ch}(?=\\S)([^\\${ch}\\n]*?\\S)\\${ch}${EDGE_AFTER}`, 'g'),
	tag
});
const MARKS = [mark('*', 'b'), mark('_', 'i'), mark('~', 's')];

/** Inline formatting and emoji for text that is already HTML-escaped. */
function inline(escaped: string, ctx: MrkdwnContext) {
	let out = escaped.replace(
		/:([a-z0-9_+'-]+):(?::skin-tone-[2-6]:)?/gi,
		(whole, name: string) => emojiHtml(name.toLowerCase(), ctx) ?? whole
	);
	for (const { re, tag } of MARKS) {
		// Run twice so marks next to each other ("*a* *b*") both match.
		for (let i = 0; i < 2; i++)
			out = out.replace(re, (_m, pre, body) => `${pre}<${tag}>${body}</${tag}>`);
	}
	return out;
}

export function mrkdwnToHtml(input: string, ctx: MrkdwnContext = {}): string {
	// \u0001 and \u0002 mark placeholders below, so they can't come from Slack.
	// eslint-disable-next-line no-control-regex
	let text = input.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
	const held: string[] = [];
	const hold = (html: string) => `\u0001${held.push(html) - 1}\u0002`;

	text = text.replace(/```\n?([\s\S]*?)```/g, (_m, code: string) =>
		hold(`<pre>${escapeHtml(unslack(code.replace(/\n$/, '')))}</pre>`)
	);
	text = text.replace(/`([^`\n]+)`/g, (_m, code: string) =>
		hold(`<code>${escapeHtml(unslack(code))}</code>`)
	);
	text = text.replace(/<([^<>\n]+)>/g, (_m, body: string) => hold(angleToken(body, ctx)));

	// Lines starting with "> " (sent as "&gt; ") are quotes; neighbouring ones share a block.
	const blocks: { quote: boolean; lines: string[] }[] = [];
	for (const line of text.split('\n')) {
		const q = /^&gt;\s?/.exec(line);
		const quote = Boolean(q);
		const body = q ? line.slice(q[0].length) : line;
		const last = blocks.at(-1);
		if (last && last.quote === quote) last.lines.push(body);
		else blocks.push({ quote, lines: [body] });
	}

	let html = blocks
		.map(({ quote, lines }) => {
			const inner = lines.map((l) => inline(escapeHtml(unslack(l)), ctx)).join('<br />');
			return quote ? `<blockquote>${inner}</blockquote>` : inner;
		})
		.join('<br />')
		.replace(/<\/blockquote><br \/>/g, '</blockquote>')
		.replace(/<br \/><blockquote>/g, '<blockquote>');

	// Swap the held pieces back in. (Slack text can't fake a placeholder: those bytes were stripped.)
	// eslint-disable-next-line no-control-regex
	html = html.replace(/\u0001(\d+)\u0002/g, (_m, i: string) => held[Number(i)] ?? '');
	return html;
}
