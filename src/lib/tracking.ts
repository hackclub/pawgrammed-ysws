/** The pages whose visits we count ourselves, by route id, with the name admins see. */
export const TRACKED_PAGES: Record<string, string> = {
	'/': 'Landing page',
	'/dashboard': 'Home',
	'/dashboard/projects': 'Projects',
	'/dashboard/explore': 'Explore',
	'/dashboard/shop': 'Shop',
	'/dashboard/orders': 'Orders',
	'/dashboard/notifications': 'Notifications',
	'/dashboard/hackatime': 'Hackatime',
	'/dashboard/settings': 'Settings'
};

/** Time in view counted for one visit stops here, so a tab left open doesn't skew the averages. */
export const MAX_VISIT_SECONDS = 30 * 60;
