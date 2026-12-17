import { and, desc, eq, isNull, ne } from 'drizzle-orm';
import { db, type Executor } from '../db';
import { notifications } from '../db/schema';
import type { NotificationView } from '#lib/types.ts';

export async function notify(
	exec: Executor,
	userId: string,
	n: { type: string; title: string; message: string }
) {
	await exec.insert(notifications).values({ userId, ...n });
}

export async function listNotifications(userId: string, limit = 30): Promise<NotificationView[]> {
	const rows = await db
		.select()
		.from(notifications)
		// Old admin alerts about Hackatime bans, from before those were dropped.
		.where(and(eq(notifications.userId, userId), ne(notifications.type, 'hackatime_ban')))
		.orderBy(desc(notifications.createdAt))
		.limit(limit);
	return rows.map((n) => ({
		id: n.id,
		type: n.type,
		title: n.title,
		message: n.message,
		createdAt: n.createdAt.toISOString(),
		read: Boolean(n.readAt)
	}));
}

export async function markAllRead(userId: string) {
	await db
		.update(notifications)
		.set({ readAt: new Date() })
		.where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
}
