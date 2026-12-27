// Shapes sent from the server to pages. Never put tokens or other secrets in these.

export type Address = {
	name: string;
	line1: string;
	line2: string;
	city: string;
	state: string;
	postalCode: string;
	country: string;
};

export type ViewerHackatimeProject = { name: string; hours: number; seconds: number };

export type Viewer = {
	id: string;
	name: string;
	firstName: string;
	nickname: string;
	email: string;
	avatarUrl: string;
	slackHandle: string;
	isAdmin: boolean;
	paws: number;
	verificationStatus: string | null;
	yswsEligible: boolean;
	/** Why this person can't ship right now, or null. */
	eligibilityProblem: string | null;
	address: Address | null;
	shippingAddress: string;
	/** Details Hack Club Auth hasn't shared yet (needs a fresh login since the scopes were added). */
	missingHcaDetails: ('birthday' | 'address')[];
	hackatime: {
		connected: boolean;
		/** Was connected, but Hackatime no longer accepts the saved login. */
		expired: boolean;
		banned: boolean;
		hours: number;
		projects: ViewerHackatimeProject[];
	};
	unreadNotifications: number;
};

export type ProjectStatus = 'draft' | 'submitted' | 'changes_requested' | 'approved' | 'rejected';

export type ProjectView = {
	id: string;
	title: string;
	description: string;
	repoUrl: string;
	demoUrl: string;
	screenshotUrl: string;
	aiDeclaration: string;
	isPriorProject: boolean;
	track: 'software' | 'hardware';
	updateDescription: string;
	reviewerNote: string;
	hackatimeProjects: string[];
	hoursLogged: number;
	secondsLogged: number;
	status: ProjectStatus;
	hoursApproved: number;
	/** Which ship of the project is current: 1 is the first, more are updates. */
	ship: number;
	/** New Hackatime time since the last approval, for shipping an update. */
	newSeconds: number;
	paws: number;
	noteToMaker: string;
	createdAt: string;
	submittedAt: string | null;
	decidedAt: string | null;
	/** Decided ships, newest first: v1 is the first ship, every update is the next one. */
	versions: VersionView[];
};

/** One decided ship of a project, as its maker sees it. */
export type VersionView = {
	ship: number;
	outcome: 'approved' | 'rejected';
	/** The version everyone else sees right now. */
	live: boolean;
	title: string;
	description: string;
	repoUrl: string;
	demoUrl: string;
	screenshotUrl: string;
	aiDeclaration: string;
	updateDescription: string;
	reviewerNote: string;
	/** What the reviewers said about this version. */
	note: string;
	hours: number;
	decidedAt: string;
};

export type EventConfigView = {
	readOnly: boolean;
	features: import('#lib/features.ts').FeatureSet;
	eventName: string;
	submissionsOpen: boolean;
	resubmissionsOpen: boolean;
	startDate: string;
	endDate: string;
	multiplier: number;
	announcement: string;
};

export type ShopItemView = {
	id: string;
	number: string;
	name: string;
	description: string;
	image: string;
	price: number;
	kind: 'shipment' | 'grant';
	hours: number;
	variants: string[];
	/** Paws and hours for each variant, in the same order as `variants`. */
	variantPrices: number[];
	variantHours: number[];
	/** The picture for each variant, in the same order as `variants`. */
	variantImages: string[];
	inStock: boolean;
	stock: number | null;
};

export type OrderView = {
	id: string;
	itemId: string;
	itemName: string;
	itemImage: string;
	itemKind: 'shipment' | 'grant';
	variant: string;
	quantity: number;
	unitPrice: number;
	totalPaws: number;
	address: string;
	notes: string;
	status: 'pending' | 'shipped' | 'cancelled';
	trackingNumber: string;
	fulfilmentNote: string;
	createdAt: string;
	cancelledBy: 'maker' | 'admin' | null;
};

export type NotificationView = {
	id: string;
	type: string;
	title: string;
	message: string;
	createdAt: string;
	read: boolean;
};
