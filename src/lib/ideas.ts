/**
 * The idea machine on the Projects page: three reels (an animal, a thing to build, a twist)
 * that always land on a project that fits Tailon. Everything a maker can roll is written
 * here, so to add, change or remove an idea, edit the lists below.
 *
 * In the text of a build or twist:
 *   {animal}  red panda        {animals}  red pandas        {an}  a red panda
 *   {Animal}  Red Panda        {An}       a Red Panda (titles only)
 */

export const CATEGORIES = [
	{ id: 'web', label: 'Web' },
	{ id: 'game', label: 'Game' },
	{ id: 'bot', label: 'Bot / CLI' },
	{ id: 'hardware', label: 'Hardware' },
	{ id: 'art', label: 'Art / CAD' }
] as const;
export type CategoryId = (typeof CATEGORIES)[number]['id'];

/** Work in these isn't typed into a code editor, so Hackatime's editor plugins miss it. */
export const LAPSE_CATEGORIES: readonly CategoryId[] = ['hardware', 'art'];

type Animal = { id: string; name: string; plural: string };
type Build = {
	id: string;
	category: CategoryId;
	/** What the reel shows. */
	name: string;
	title: string;
	pitch: string;
	/** A first step small enough to finish in the first hour. */
	firstHour: string;
	/** Roughly how long a first shippable version takes. */
	hours: number;
};
type Twist = {
	id: string;
	categories: readonly CategoryId[];
	/** Builds of those categories it doesn't suit. */
	skip?: readonly string[];
	/** Builds of other categories it does suit. */
	also?: readonly string[];
	text: string;
};

const animal = (name: string, plural = `${name}s`): Animal => ({
	id: name.replace(/ /g, '-'),
	name,
	plural
});

export const ANIMALS: readonly Animal[] = [
	animal('axolotl'),
	animal('capybara'),
	animal('red panda'),
	animal('otter'),
	animal('raccoon'),
	animal('fox', 'foxes'),
	animal('cat'),
	animal('dog'),
	animal('frog'),
	animal('penguin'),
	animal('owl'),
	animal('hedgehog'),
	animal('octopus', 'octopuses'),
	animal('shark'),
	animal('bat'),
	animal('gecko'),
	animal('sloth'),
	animal('bee'),
	animal('crow'),
	animal('goose', 'geese'),
	animal('duck'),
	animal('bunny', 'bunnies'),
	animal('hamster'),
	animal('turtle'),
	animal('snail'),
	animal('wolf', 'wolves'),
	animal('deer', 'deer'),
	animal('seal'),
	animal('moth'),
	animal('possum')
];

export const BUILDS: readonly Build[] = [
	// ---------- web ----------
	{
		id: 'fact-machine',
		category: 'web',
		name: 'fact machine',
		title: '{Animal} Fact Machine',
		pitch: 'A one-page site that serves up a fresh {animal} fact every time you press the button.',
		firstHour: 'Put ten {animal} facts in a list and show a random one when a button is pressed.',
		hours: 2
	},
	{
		id: 'personality-quiz',
		category: 'web',
		name: 'personality quiz',
		title: 'Which {Animal} Are You?',
		pitch: 'A personality quiz that sorts people into different kinds of {animals}.',
		firstHour: 'Write three questions and two results, and show the right result at the end.',
		hours: 3
	},
	{
		id: 'adoption-site',
		category: 'web',
		name: 'adoption site',
		title: '{Animal} Adoption Centre',
		pitch:
			'A pretend adoption site where every {animal} has a profile, a personality and a backstory.',
		firstHour: 'Build the profile card for one {animal}, then show three of them from a list.',
		hours: 4
	},
	{
		id: 'name-generator',
		category: 'web',
		name: 'name generator',
		title: '{Animal} Name Generator',
		pitch: 'A generator that comes up with the perfect name for any {animal}.',
		firstHour: 'Make two word lists and join a random pick from each when a button is pressed.',
		hours: 2
	},
	{
		id: 'sightings-map',
		category: 'web',
		name: 'sightings map',
		title: '{Animal} Spotter',
		pitch: 'A map where people pin the places they have spotted {an}.',
		firstHour: 'Put a map on a page and drop a pin wherever you click.',
		hours: 5
	},
	{
		id: 'care-log',
		category: 'web',
		name: 'care tracker',
		title: '{Animal} Care Log',
		pitch: 'A tracker for the meals, naps and check-ups of {an}, real or imaginary.',
		firstHour: 'Make a "fed them" button that saves the time and still shows it after a reload.',
		hours: 4
	},
	{
		id: 'new-tab',
		category: 'web',
		name: 'browser extension',
		title: '{Animal} New Tab',
		pitch: 'A browser extension that greets you with {an} on every new tab.',
		firstHour: 'Write the manifest and a new-tab page that shows one picture.',
		hours: 3
	},
	{
		id: 'soundboard',
		category: 'web',
		name: 'soundboard',
		title: '{Animal} Soundboard',
		pitch: 'A soundboard of {animal} noises, from the realistic to the deeply unserious.',
		firstHour: 'Make one button that plays one sound, then add three more.',
		hours: 2
	},

	// ---------- game ----------
	{
		id: 'virtual-pet',
		category: 'game',
		name: 'virtual pet',
		title: 'Pocket {Animal}',
		pitch: 'A virtual {animal} you feed, play with and keep happy.',
		firstHour: 'Draw one {animal} sprite and make a Feed button fill its hunger bar.',
		hours: 5
	},
	{
		id: 'platformer',
		category: 'game',
		name: 'platformer',
		title: '{Animal} Dash',
		pitch: 'A platformer where you play as {an} trying to get home.',
		firstHour: 'Get a rectangle running and jumping on one platform, then swap in your {animal}.',
		hours: 6
	},
	{
		id: 'endless-runner',
		category: 'game',
		name: 'endless runner',
		title: 'Run, {Animal}, Run',
		pitch: 'An endless runner where {an} dodges whatever the world throws at it.',
		firstHour: 'Make the ground scroll and the {animal} jump over one obstacle.',
		hours: 4
	},
	{
		id: 'clicker',
		category: 'game',
		name: 'clicker game',
		title: '{Animal} Clicker',
		pitch: 'A clicker where every click earns you more {animals}, and upgrades earn them faster.',
		firstHour: 'Make a button that counts clicks, then add one upgrade you can buy.',
		hours: 3
	},
	{
		id: 'memory-game',
		category: 'game',
		name: 'memory game',
		title: '{Animal} Match',
		pitch: 'A card-matching memory game with {animal} art on every card.',
		firstHour: 'Lay out four face-down cards and make a matching pair stay flipped.',
		hours: 3
	},
	{
		id: 'cafe-sim',
		category: 'game',
		name: 'café sim',
		title: 'The {Animal} Café',
		pitch: 'A cosy café sim where the customers are {animals}, and they are picky.',
		firstHour: 'Make one {animal} walk in, order one thing and leave happy when you serve it.',
		hours: 8
	},
	{
		id: 'grid-puzzle',
		category: 'game',
		name: 'puzzle game',
		title: '{Animal} Escape',
		pitch: 'A grid puzzle where you slide blocks out of the way to get {an} to the exit.',
		firstHour: 'Draw a five by five grid and move the {animal} one square with the arrow keys.',
		hours: 5
	},
	{
		id: 'text-adventure',
		category: 'game',
		name: 'text adventure',
		title: '{Animal} Quest',
		pitch: 'A text adventure about one day in the life of {an}.',
		firstHour: 'Write the opening scene with two choices that lead to different text.',
		hours: 3
	},

	// ---------- bot / CLI ----------
	{
		id: 'slack-bot',
		category: 'bot',
		name: 'Slack bot',
		title: '{Animal} Bot',
		pitch: 'A Slack bot that answers as {an}, with facts and attitude.',
		firstHour: 'Create the Slack app and make it reply to one slash command.',
		hours: 4
	},
	{
		id: 'discord-bot',
		category: 'bot',
		name: 'Discord bot',
		title: '{Animal} of the Day',
		pitch: 'A Discord bot that posts {an} of the day and keeps score of the reactions.',
		firstHour: 'Get the bot online and make it reply to one command.',
		hours: 4
	},
	{
		id: 'terminal-pet',
		category: 'bot',
		name: 'terminal pet',
		title: 'Terminal {Animal}',
		pitch: 'A terminal pet: {an} that lives in your shell and reacts to the commands you run.',
		firstHour: 'Print an ASCII {animal} and change its face depending on one argument.',
		hours: 4
	},
	{
		id: 'say-tool',
		category: 'bot',
		name: 'ASCII art tool',
		title: '{Animal} Say',
		pitch: 'A command-line tool that makes {an} say whatever you type, like cowsay.',
		firstHour: 'Draw the ASCII {animal} and print a speech bubble around the first argument.',
		hours: 2
	},
	{
		id: 'facts-api',
		category: 'bot',
		name: 'public API',
		title: '{Animal} API',
		pitch: 'A small public API that hands out {animal} facts as JSON.',
		firstHour: 'Serve one endpoint that returns a random fact as JSON.',
		hours: 4
	},
	{
		id: 'editor-extension',
		category: 'bot',
		name: 'editor extension',
		title: 'Status Bar {Animal}',
		pitch: 'A code editor extension that keeps {an} in your status bar while you work.',
		firstHour: 'Scaffold the extension and show one emoji in the status bar.',
		hours: 5
	},
	{
		id: 'classifier',
		category: 'bot',
		name: 'image classifier',
		title: 'Is It {An}?',
		pitch: 'A small model that looks at a photo and says whether it shows {an}.',
		firstHour: 'Sort 40 photos into two folders and train a first tiny model on them.',
		hours: 8
	},
	{
		id: 'readme-widget',
		category: 'bot',
		name: 'README widget',
		title: 'README {Animal}',
		pitch: 'A README widget showing {an} that changes with your GitHub activity.',
		firstHour: 'Serve an SVG from one URL and embed it in a README.',
		hours: 5
	},

	// ---------- hardware ----------
	{
		id: 'feeder',
		category: 'hardware',
		name: 'automatic feeder',
		title: '{Animal} Feeder',
		pitch:
			'An automatic feeder for {an}, or for the pet you actually have, run by a microcontroller.',
		firstHour: 'Wire a servo to your board and make it turn when a button is pressed.',
		hours: 8
	},
	{
		id: 'pcb-badge',
		category: 'hardware',
		name: 'PCB badge',
		title: '{Animal} Badge',
		pitch: 'A wearable PCB badge shaped like {an}, with LEDs for eyes.',
		firstHour:
			'Draw the {animal} outline as the board edge and place two LEDs and a battery holder.',
		hours: 6
	},
	{
		id: 'keychain',
		category: 'hardware',
		name: 'PCB keychain',
		title: '{Animal} Keychain',
		pitch: 'A tiny PCB keychain of {an} that lights up when you press it.',
		firstHour: 'Draw the schematic: one button, one LED, one resistor and a coin cell.',
		hours: 4
	},
	{
		id: 'macropad',
		category: 'hardware',
		name: 'macropad',
		title: '{Animal} Pad',
		pitch: 'A small macropad with {an} on the silkscreen and a shortcut on every key.',
		firstHour: 'Pick your switches and controller, then draw the schematic for one key.',
		hours: 8
	},
	{
		id: 'desk-buddy',
		category: 'hardware',
		name: 'desk buddy',
		title: 'Desk {Animal}',
		pitch: 'A tiny screen for your desk where {an} keeps you company.',
		firstHour: 'Get a small OLED screen showing one {animal} picture.',
		hours: 6
	},
	{
		id: 'wildlife-cam',
		category: 'hardware',
		name: 'wildlife camera',
		title: '{Animal} Cam',
		pitch: 'A motion-triggered camera for catching {animals}, or your own pets, on film.',
		firstHour: 'Wire up a motion sensor and print a line every time it triggers.',
		hours: 8
	},
	{
		id: 'night-light',
		category: 'hardware',
		name: 'night light',
		title: '{Animal} Night Light',
		pitch: 'A night light shaped like {an} that glows when the room gets dark.',
		firstHour: 'Read a light sensor and switch one LED on when it gets dark.',
		hours: 5
	},
	{
		id: 'walking-robot',
		category: 'hardware',
		name: 'walking robot',
		title: 'Robot {Animal}',
		pitch: 'A small robot {animal} that gets around on servos.',
		firstHour: 'Make one servo sweep back and forth, then bring a second one in step.',
		hours: 10
	},

	// ---------- art / CAD ----------
	{
		id: 'low-poly',
		category: 'art',
		name: '3D model',
		title: 'Low-Poly {Animal}',
		pitch: 'A low-poly 3D model of {an} that could be dropped straight into a game.',
		firstHour: 'Block out the body from a cube and a sphere before adding any detail.',
		hours: 4
	},
	{
		id: 'printable-figure',
		category: 'art',
		name: 'printable figure',
		title: 'Print-in-Place {Animal}',
		pitch: 'A 3D-printable {animal} figure with at least one moving part.',
		firstHour: 'Model the body as one solid and check it would print without supports.',
		hours: 5
	},
	{
		id: 'sticker-pack',
		category: 'art',
		name: 'sticker pack',
		title: '{Animal} Sticker Pack',
		pitch: 'A pack of six {animal} stickers, each in a different mood.',
		firstHour: 'Sketch all six moods as thumbnails before drawing any of them properly.',
		hours: 4
	},
	{
		id: 'sprite-sheet',
		category: 'art',
		name: 'sprite sheet',
		title: '{Animal} Sprite Sheet',
		pitch: 'A pixel-art sprite sheet of {an}: idle, moving, happy and asleep.',
		firstHour: 'Draw the idle pose at 32 by 32 pixels with a small palette.',
		hours: 4
	},
	{
		id: 'animation-loop',
		category: 'art',
		name: 'animation loop',
		title: '{Animal} Loop',
		pitch: 'A short looping animation of {an} doing something it definitely should not.',
		firstHour: 'Draw the first frame and the last frame, then one in the middle.',
		hours: 6
	},
	{
		id: 'cookie-cutter',
		category: 'art',
		name: 'cookie cutter',
		title: '{Animal} Cookie Cutter',
		pitch: 'A 3D-printable cookie cutter in the shape of {an}.',
		firstHour: 'Trace the {animal} outline as one closed sketch and extrude it.',
		hours: 2
	},
	{
		id: 'emoji-pack',
		category: 'art',
		name: 'emoji pack',
		title: '{Animal} Emoji Pack',
		pitch: 'A set of twelve custom {animal} emoji, ready to upload to Slack.',
		firstHour: 'Draw the base face once, then copy it for the first three expressions.',
		hours: 3
	},
	{
		id: 'phone-stand',
		category: 'art',
		name: 'phone stand',
		title: '{Animal} Phone Stand',
		pitch: 'A 3D-printable phone stand where {an} holds your phone up.',
		firstHour: 'Measure your phone and sketch the side profile of the stand.',
		hours: 4
	}
];

/**
 * A twist goes with every build of its `categories` except the ones in `skip`, plus the builds
 * named in `also`. Keep these honest: a twist only belongs where it makes sense for that build.
 */
export const TWISTS: readonly Twist[] = [
	{
		id: 'grumpy',
		categories: [],
		also: [
			'virtual-pet',
			'new-tab',
			'terminal-pet',
			'editor-extension',
			'readme-widget',
			'slack-bot',
			'discord-bot',
			'desk-buddy'
		],
		text: "It gets grumpy if you don't commit code for a day."
	},
	{
		id: 'ignored',
		categories: [],
		also: [
			'virtual-pet',
			'clicker',
			'fact-machine',
			'care-log',
			'new-tab',
			'soundboard',
			'terminal-pet',
			'editor-extension',
			'slack-bot',
			'discord-bot',
			'desk-buddy',
			'night-light',
			'walking-robot'
		],
		text: 'It sulks when you have ignored it for too long.'
	},
	{
		id: 'point-of-view',
		categories: ['web', 'game', 'bot'],
		skip: ['memory-game', 'grid-puzzle'],
		text: "Everything is written from the {animal}'s point of view."
	},
	{
		id: 'time-of-day',
		categories: ['web', 'game', 'bot'],
		skip: ['personality-quiz', 'classifier'],
		also: ['desk-buddy', 'feeder'],
		text: 'It follows the real time of day, and the {animal} is asleep at night.'
	},
	{
		id: 'rare',
		categories: ['web', 'game', 'bot'],
		skip: ['care-log', 'classifier'],
		text: 'A secret rare {animal} has a 1 in 100 chance of showing up.'
	},
	{
		id: 'streak',
		categories: [],
		also: [
			'fact-machine',
			'care-log',
			'new-tab',
			'virtual-pet',
			'endless-runner',
			'clicker',
			'memory-game',
			'cafe-sim',
			'grid-puzzle',
			'slack-bot',
			'discord-bot',
			'terminal-pet',
			'editor-extension',
			'readme-widget',
			'desk-buddy',
			'feeder'
		],
		text: 'It keeps a streak, and the {animal} celebrates when you keep it going.'
	},
	{
		id: 'four-colours',
		categories: ['web', 'game', 'art'],
		skip: ['printable-figure', 'cookie-cutter', 'phone-stand'],
		text: 'It only uses four colours.'
	},
	{
		id: 'keyboard-only',
		categories: ['web', 'game'],
		skip: ['sightings-map'],
		text: 'It works entirely from the keyboard, no mouse needed.'
	},
	{
		id: 'two-player',
		categories: ['game'],
		skip: ['virtual-pet', 'text-adventure'],
		text: 'It has a two-player mode.'
	},
	{
		id: 'harder',
		categories: [],
		also: ['platformer', 'memory-game', 'cafe-sim', 'grid-puzzle'],
		text: 'It gets a little harder each round.'
	},
	{
		id: 'weather',
		categories: [],
		also: [
			'sightings-map',
			'care-log',
			'new-tab',
			'virtual-pet',
			'platformer',
			'endless-runner',
			'cafe-sim',
			'text-adventure',
			'slack-bot',
			'discord-bot',
			'terminal-pet',
			'editor-extension',
			'readme-widget',
			'desk-buddy',
			'night-light'
		],
		text: 'It reacts to the real weather where you are.'
	},
	{
		id: 'soundtrack',
		categories: ['web', 'game'],
		skip: ['soundboard'],
		text: 'It has a tiny soundtrack you made yourself.'
	},
	{
		id: 'puns',
		categories: ['web', 'game', 'bot'],
		skip: ['memory-game', 'grid-puzzle'],
		text: 'It speaks only in {animal} puns.'
	},
	{
		id: 'visitors',
		categories: [],
		also: [
			'adoption-site',
			'care-log',
			'new-tab',
			'virtual-pet',
			'clicker',
			'cafe-sim',
			'slack-bot',
			'discord-bot',
			'terminal-pet',
			'desk-buddy'
		],
		text: 'Your friends can send their own {animals} over to visit.'
	},
	{
		id: 'hall-of-fame',
		categories: ['web', 'game', 'bot'],
		skip: ['care-log', 'new-tab', 'terminal-pet', 'say-tool', 'editor-extension'],
		text: 'It keeps a hall of fame of everyone who has used it.'
	},
	{
		id: 'narrator',
		categories: ['web', 'game', 'bot'],
		also: ['animation-loop'],
		text: 'It comes with a dramatic nature-documentary narrator.'
	},
	{
		id: 'battery',
		categories: ['hardware'],
		skip: ['macropad', 'walking-robot'],
		text: 'It runs for a week on one battery.'
	},
	{
		id: 'clap',
		categories: ['hardware'],
		skip: ['keychain', 'macropad', 'wildlife-cam'],
		text: 'It reacts when you clap or tap the desk.'
	},
	{
		id: 'companion-page',
		categories: ['hardware'],
		skip: ['pcb-badge', 'keychain'],
		text: 'It has a companion web page that shows what it is doing.'
	},
	{
		id: 'printed-case',
		categories: ['hardware'],
		skip: ['pcb-badge', 'keychain', 'night-light'],
		text: 'Its case is 3D printed and shaped like the {animal}.'
	},
	{
		id: 'fewest-parts',
		categories: ['hardware'],
		text: 'It uses the fewest parts you can get away with.'
	},
	{
		id: 'happy-sound',
		categories: ['hardware'],
		skip: ['wildlife-cam'],
		text: 'It makes a little sound when it is happy.'
	},
	{ id: 'basic-shapes', categories: ['art'], text: 'It is built from basic shapes only.' },
	{
		id: 'day-and-night',
		categories: ['web', 'art'],
		skip: ['low-poly', 'printable-figure', 'cookie-cutter', 'phone-stand'],
		text: 'It comes in a day version and a night version.'
	},
	{ id: 'outfit', categories: ['game', 'art'], text: 'The {animal} is wearing a tiny outfit.' },
	{ id: 'round', categories: ['art'], text: 'The {animal} is as round as you can make it.' },
	{
		id: 'timelapse',
		categories: ['hardware', 'art'],
		text: 'You record a timelapse of the whole build.'
	},
	{
		id: 'set-of-three',
		categories: ['art'],
		skip: ['sticker-pack', 'sprite-sheet', 'emoji-pack'],
		also: ['pcb-badge', 'keychain', 'night-light'],
		text: 'It is one of a matching set of three.'
	}
];

/** Whether this twist makes sense on this build. */
export function twistFits(t: Twist, b: Build) {
	if (t.also?.includes(b.id)) return true;
	return t.categories.includes(b.category) && !t.skip?.includes(b.id);
}

export type Idea = {
	/** `animal.build.twist`: what is stored on a project started from this idea. */
	key: string;
	animalId: string;
	buildId: string;
	twistId: string;
	category: CategoryId;
	/** Reel faces. */
	animal: string;
	build: string;
	title: string;
	pitch: string;
	twist: string;
	firstHour: string;
	hours: number;
};

const titleCase = (s: string) => s.replace(/\b[a-z]/g, (c) => c.toUpperCase());
const article = (name: string) => (/^[aeiou]/i.test(name) ? 'an' : 'a');

function fill(text: string, a: Animal) {
	const words: Record<string, string> = {
		animal: a.name,
		animals: a.plural,
		an: `${article(a.name)} ${a.name}`,
		Animal: titleCase(a.name),
		An: `${article(a.name)} ${titleCase(a.name)}`
	};
	return text.replace(/\{(\w+)\}/g, (whole, word: string) => words[word] ?? whole);
}

function makeIdea(a: Animal, b: Build, t: Twist): Idea {
	return {
		key: `${a.id}.${b.id}.${t.id}`,
		animalId: a.id,
		buildId: b.id,
		twistId: t.id,
		category: b.category,
		animal: a.name,
		build: b.name,
		title: fill(b.title, a),
		pitch: fill(b.pitch, a),
		twist: fill(t.text, a),
		firstHour: fill(b.firstHour, a),
		hours: b.hours
	};
}

/** The idea a key stands for, or null when it isn't one the machine can roll. */
export function ideaFromKey(key: string): Idea | null {
	const [animalId, buildId, twistId, ...rest] = key.split('.');
	if (rest.length) return null;
	const a = ANIMALS.find((x) => x.id === animalId);
	const b = BUILDS.find((x) => x.id === buildId);
	const t = TWISTS.find((x) => x.id === twistId);
	if (!a || !b || !t || !twistFits(t, b)) return null;
	return makeIdea(a, b, t);
}

/** What a project started from an idea begins with. The maker can change all of it. */
export function ideaDescription(idea: Idea) {
	return `${idea.pitch} The twist: ${idea.twist}`;
}

export type Reel = 'animal' | 'build' | 'twist';

/** One of the options, and a different one from `not` whenever there is a choice. */
function pick<T extends { id: string }>(options: readonly T[], random: () => number, not?: string) {
	const fresh = options.length > 1 ? options.filter((o) => o.id !== not) : options;
	return fresh[Math.floor(random() * fresh.length)]!;
}

/**
 * Spins the reels that aren't locked. `categories` are the kinds of project the maker picked
 * (none picked means any). A locked reel always stays as it is, so a locked build or twist
 * outside the picked kinds wins over them.
 */
export function rollIdea(
	options: {
		categories?: readonly CategoryId[];
		current?: Idea | null;
		locked?: readonly Reel[];
		random?: () => number;
	} = {}
): Idea {
	const { current = null, locked = [], random = Math.random } = options;
	const wanted = options.categories?.length ? options.categories : CATEGORIES.map((c) => c.id);
	const kept = (reel: Reel) => (current && locked.includes(reel) ? current : null);

	const a = kept('animal')
		? ANIMALS.find((x) => x.id === current!.animalId)!
		: pick(ANIMALS, random, current?.animalId);

	const lockedTwist = kept('twist') ? TWISTS.find((x) => x.id === current!.twistId)! : null;
	let b: Build;
	if (kept('build')) {
		b = BUILDS.find((x) => x.id === current!.buildId)!;
	} else {
		// A locked twist only goes with some kinds of build.
		const fits = (x: Build) => !lockedTwist || twistFits(lockedTwist, x);
		const inWanted = BUILDS.filter((x) => wanted.includes(x.category) && fits(x));
		b = pick(inWanted.length ? inWanted : BUILDS.filter(fits), random, current?.buildId);
	}

	const t =
		lockedTwist && twistFits(lockedTwist, b)
			? lockedTwist
			: pick(
					TWISTS.filter((x) => twistFits(x, b)),
					random,
					current?.twistId
				);
	return makeIdea(a, b, t);
}

/** Every reel face, for the spin animation. */
export const REEL_FACES: Record<Reel, readonly string[]> = {
	animal: ANIMALS.map((a) => a.name),
	build: BUILDS.map((b) => b.name),
	twist: TWISTS.map((t) => fill(t.text, { id: '', name: 'animal', plural: 'animals' }))
};

/** How many different ideas the machine can land on. */
export function ideaCount() {
	return (
		ANIMALS.length * BUILDS.reduce((n, b) => n + TWISTS.filter((t) => twistFits(t, b)).length, 0)
	);
}

// Which kind of project a language in Hackatime points to. Lapse is how non-code work is tracked.
const LANGUAGE_CATEGORY: Record<string, CategoryId> = {
	html: 'web',
	css: 'web',
	scss: 'web',
	javascript: 'web',
	typescript: 'web',
	jsx: 'web',
	tsx: 'web',
	svelte: 'web',
	vue: 'web',
	astro: 'web',
	php: 'web',
	gdscript: 'game',
	gdscript3: 'game',
	'godot resource': 'game',
	'c#': 'game',
	lua: 'game',
	shaderlab: 'game',
	glsl: 'game',
	python: 'bot',
	go: 'bot',
	rust: 'bot',
	ruby: 'bot',
	bash: 'bot',
	shell: 'bot',
	java: 'bot',
	kotlin: 'bot',
	'c++': 'hardware',
	c: 'hardware',
	arduino: 'hardware',
	kicad: 'hardware',
	'kicad schematic': 'hardware',
	'kicad layout': 'hardware',
	verilog: 'hardware',
	lapse: 'art',
	blender: 'art',
	openscad: 'art',
	aseprite: 'art'
};

/**
 * The kinds of project a maker's tracked time points to: up to two, each with at least a
 * quarter of their time in languages we recognise. Empty when there is nothing to go on.
 */
export function categoriesForLanguages(
	projects: readonly { languages: readonly string[]; totalSeconds: number }[]
): CategoryId[] {
	const seconds = new Map<CategoryId, number>();
	for (const p of projects) {
		const kinds = new Set(
			p.languages.map((l) => LANGUAGE_CATEGORY[l.trim().toLowerCase()]).filter((c) => c)
		);
		for (const kind of kinds)
			seconds.set(kind!, (seconds.get(kind!) ?? 0) + Math.max(0, p.totalSeconds));
	}
	const total = [...seconds.values()].reduce((a, b) => a + b, 0);
	if (total <= 0) return [];
	return [...seconds]
		.filter(([, s]) => s / total >= 0.25)
		.sort((x, y) => y[1] - x[1])
		.slice(0, 2)
		.map(([kind]) => kind);
}

/** The priciest thing in the shop that this many paws would buy, or null. */
export function prizeFor<T extends { name: string; price: number }>(
	paws: number,
	prizes: readonly T[]
): T | null {
	let best: T | null = null;
	for (const p of prizes) if (p.price <= paws && (!best || p.price > best.price)) best = p;
	return best;
}

/** "a Chess Set", "an iPad Air", and no article for plurals like "cat ears". */
export function withArticle(name: string) {
	const n = name.trim();
	if (/[^s]s$/i.test(n) || /^(the|a|an) /i.test(n)) return n;
	// Vowel letters that sound like consonants: "a USB Drive", "a Unicorn", "a One-off".
	const an = /^[aeiou]/i.test(n) && !/^(u[A-Z]|U[SK]|uni|one)/.test(n);
	return `${an ? 'an' : 'a'} ${n}`;
}

/**
 * A money grant these paws could go towards, and how many dollars of it (a paw is a dollar).
 * Only the grants sold in round amounts count: named "… Grant" and priced in fives. `seed`
 * picks which one, so the same idea always names the same grant; `not` is one to leave out.
 */
export function grantFor<T extends { name: string; price: number; kind: string }>(
	paws: number,
	prizes: readonly T[],
	seed: string,
	not?: string
): { name: string; dollars: number } | null {
	const grants = prizes.filter(
		(p) =>
			p.kind === 'grant' &&
			/ grant$/i.test(p.name.trim()) &&
			p.price % 5 === 0 &&
			p.price <= paws &&
			p.name !== not
	);
	if (!grants.length) return null;
	let hash = 0;
	for (const ch of seed) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
	const grant = grants[hash % grants.length]!;
	// An order holds at most ten of one thing.
	return { name: grant.name, dollars: Math.min(10, Math.floor(paws / grant.price)) * grant.price };
}
