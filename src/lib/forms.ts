/** A form action's message for display, or the fallback when it isn't a non-empty string. */
export const textOr = (value: unknown, fallback: string) =>
	typeof value === 'string' && value ? value : fallback;

/** Hours for people: "6.5h", "2h", "25m", or "0h" when nothing is logged. */
export const fmtHours = (hours: number) => {
	if (!(hours > 0)) return '0h';
	if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}m`;
	return `${Number(hours.toFixed(1))}h`;
};
