import { error } from '@sveltejs/kit';

/**
 * The signed-in user, or a 401. Form actions don't run layout loads, so every maker
 * action and load asks for the user this way instead of assuming the layout checked.
 */
export function requireUser(locals: App.Locals) {
	if (!locals.user) error(401, 'Log in again.');
	return locals.user;
}
