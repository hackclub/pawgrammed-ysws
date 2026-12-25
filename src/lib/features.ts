/** Switches admins can flip on the event page without a deploy. */
export const FEATURES = {
	shop: {
		label: 'Shop orders',
		hint: 'Makers can order prizes with their paws.',
		default: true
	},
	explore: {
		label: 'Explore page',
		hint: 'Approved projects are shown to every maker.',
		default: true
	},
	updateShips: {
		label: 'Update ships',
		hint: 'Approved projects can be shipped again after an hour of new work.',
		default: true
	},
	reviewPosts: {
		label: 'Post new ships to the review channel',
		hint: 'Each ship (and update) is posted to the review channel below.',
		default: false
	},
	inviteMakers: {
		label: 'Add makers to the makers channel',
		hint: 'Add makers once on login. Leaving the channel stops future invites.',
		default: false
	},
	linkChannels: {
		label: 'Onboard people to linked channels',
		hint: 'Check every minute and add newcomers once per channel. People who leave stay out.',
		default: false
	}
} as const;

export type Feature = keyof typeof FEATURES;

/** Features that read-only mode switches off, like airplane mode turning off Wi-Fi. While it's on
 *  they can't be turned on; their saved setting is kept and comes back when it's turned off. */
export const READ_ONLY_PAUSES = ['shop', 'updateShips'] as const satisfies readonly Feature[];
export type FeatureSet = Record<Feature, boolean>;

/** Every feature's current state, filling in defaults for any that were never set. */
export function featureSet(
	stored: Partial<Record<string, boolean>> | null | undefined
): FeatureSet {
	return Object.fromEntries(
		(Object.keys(FEATURES) as Feature[]).map((f) => [f, stored?.[f] ?? FEATURES[f].default])
	) as FeatureSet;
}
