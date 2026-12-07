/** A form action's message for display, or the fallback when it isn't a non-empty string. */
export const textOr = (value: unknown, fallback: string) =>
	typeof value === 'string' && value ? value : fallback;
