import { fetchWithTimeout } from '../http';

/**
 * Checks on what a project sends to HQ, run when a maker ships (so they can fix it) and again
 * before the Airtable record is sent. Based on the checks 3AM runs before sending to Unified.
 */

const PLACEHOLDER_NAMES = new Set([
	'na',
	'n/a',
	'n.a',
	'none',
	'null',
	'nil',
	'no',
	'nope',
	'nothing',
	'lastname',
	'last name',
	'surname',
	'unknown',
	'x',
	'xx',
	'xxx',
	'test',
	'idk',
	'-',
	'.'
]);
const LETTER = /\p{L}/u;
const VOWEL = /[aeiouy]/i;

/**
 * A last name that can't be a real one: missing, a placeholder, or with digits in it. HQ needs
 * the legal name, so these block the Airtable record.
 */
export function lastNameProblem(lastName: string | null | undefined): string | null {
	const last = lastName?.trim() ?? '';
	if (!last) return 'There is no last name on the Hack Club account.';
	if (!LETTER.test(last) || PLACEHOLDER_NAMES.has(last.toLowerCase().replace(/\.$/, '')))
		return `The last name "${last}" on the Hack Club account is a placeholder, not a legal name.`;
	if (/\d/.test(last)) return `The last name "${last}" on the Hack Club account has numbers in it.`;
	return null;
}

/**
 * A last name that is probably not the full legal one, but could be (some real surnames are
 * short or match a first name). Shown to reviewers, never blocking.
 */
export function lastNameWarning(
	firstName: string | null | undefined,
	lastName: string | null | undefined
): string | null {
	const last = lastName?.trim() ?? '';
	const first = firstName?.trim() ?? '';
	if (!last || lastNameProblem(last)) return null;
	const words = last.split(/[\s.]+/).filter(Boolean);
	const initials = words.every((w) => [...w].length === 1);
	const shouted = [...last].length <= 3 && /^\p{Lu}+$/u.test(last) && !VOWEL.test(last);
	if (initials || shouted)
		return `The last name "${last}" looks like initials. Check it's the maker's legal last name.`;
	if (first && first.toLowerCase() === last.toLowerCase())
		return `The last name repeats the first name "${first}". Check it's the maker's legal name.`;
	return null;
}

const VIDEO_HOSTS = [
	'youtube.com',
	'youtube-nocookie.com',
	'youtu.be',
	'vimeo.com',
	'loom.com',
	'streamable.com',
	'twitch.tv',
	'tiktok.com'
];
const VIDEO_FILES = ['.mp4', '.webm', '.mov', '.m4v', '.mkv', '.avi'];
const MOVING_IMAGES = ['.gif', '.apng', ...VIDEO_FILES];

const pathOf = (url: string) => {
	try {
		return new URL(url).pathname.toLowerCase();
	} catch {
		return '';
	}
};

/** A playable link that is only a video of the project, so nobody can try it. */
export function isVideoLink(url: string): boolean {
	try {
		const host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
		if (VIDEO_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return true;
	} catch {
		return false;
	}
	return VIDEO_FILES.some((ext) => pathOf(url).endsWith(ext));
}

/** HQ wants a still screenshot, not a GIF or a video. */
export function isMovingImage(url: string): boolean {
	return MOVING_IMAGES.some((ext) => pathOf(url).endsWith(ext));
}

/** owner/repo for a GitHub link, or null for anything else. */
export function githubSlug(url: string): string | null {
	try {
		const u = new URL(url);
		if (u.hostname.toLowerCase().replace(/^www\./, '') !== 'github.com') return null;
		const [owner, repo] = u.pathname.split('/').filter(Boolean);
		if (!owner || !repo) return null;
		return `${owner}/${repo.replace(/\.git$/i, '')}`;
	} catch {
		return null;
	}
}

/**
 * Whether a GitHub repo is public and has a README. Null when GitHub can't say right now
 * (down, rate limited, or not a GitHub link): that never blocks a ship.
 */
export async function githubRepoCheck(
	url: string
): Promise<{ exists: boolean; hasReadme: boolean } | null> {
	const slug = githubSlug(url);
	if (!slug) return null;
	const get = (path: string) =>
		fetchWithTimeout(
			`https://api.github.com/repos/${slug}${path}`,
			{ headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Tailon' } },
			6_000
		);
	try {
		const repo = await get('');
		if (repo.status === 404) return { exists: false, hasReadme: false };
		if (!repo.ok) return null;
		const readme = await get('/readme');
		if (readme.status === 404) return { exists: true, hasReadme: false };
		if (!readme.ok) return null;
		return { exists: true, hasReadme: true };
	} catch {
		return null;
	}
}

/** Problems a maker can fix before shipping. Empty when the project is good to go. */
export async function shipProblems(
	project: { repoUrl: string; demoUrl: string; screenshotUrl: string },
	maker: { lastName: string | null }
): Promise<string[]> {
	const problems: string[] = [];
	const name = lastNameProblem(maker.lastName);
	if (name)
		problems.push(
			`${name} Put your legal last name in Hack Club Auth (auth.hackclub.com), then log in here again.`
		);
	if (isMovingImage(project.screenshotUrl))
		problems.push('Use a still screenshot (PNG, JPG or WebP), not a GIF or a video.');
	if (isVideoLink(project.demoUrl))
		problems.push(
			'The playable link is a video. Link to something people can try themselves, like a hosted site or a release download.'
		);
	const repo = await githubRepoCheck(project.repoUrl);
	if (repo && !repo.exists)
		problems.push("The code link doesn't open: make sure the GitHub repo exists and is public.");
	else if (repo && !repo.hasReadme)
		problems.push('Add a README to your repo saying what the project is and how to run it.');
	return problems;
}
