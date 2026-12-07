import { and, eq, gt, lt } from 'drizzle-orm';
import type { Cookies } from '@sveltejs/kit';
import { db } from '../db';
import { sessions, users } from '../db/schema';
import { randomToken, sha256 } from '../crypto';

export const SESSION_DAYS = 30;
const SESSION_MS = SESSION_DAYS * 24 * 60 * 60 * 1000;

/** On https the __Host- prefix pins cookies to this exact host, so sibling *.hackclub.com sites can't set them. */
export function cookieName(secure: boolean, base: string) {
	return secure ? `__Host-${base}` : base;
}

export function cookieOptions(secure: boolean, maxAgeSeconds: number) {
	return { path: '/', httpOnly: true, secure, sameSite: 'lax' as const, maxAge: maxAgeSeconds };
}

export async function createSession(userId: string) {
	const token = randomToken();
	await db.insert(sessions).values({
		tokenHash: sha256(token),
		userId,
		expiresAt: new Date(Date.now() + SESSION_MS)
	});
	return token;
}

export function setSessionCookie(cookies: Cookies, secure: boolean, token: string) {
	cookies.set(cookieName(secure, 'paw_session'), token, cookieOptions(secure, SESSION_MS / 1000));
}

export async function userForSession(token: string | undefined) {
	if (!token || token.length > 200) return null;
	const [row] = await db
		.select({ user: users })
		.from(sessions)
		.innerJoin(users, eq(users.id, sessions.userId))
		.where(and(eq(sessions.tokenHash, sha256(token)), gt(sessions.expiresAt, new Date())));
	return row?.user ?? null;
}

export async function deleteSession(token: string | undefined) {
	if (!token) return;
	await db.delete(sessions).where(eq(sessions.tokenHash, sha256(token)));
}

export async function deleteExpiredSessions() {
	await db.delete(sessions).where(lt(sessions.expiresAt, new Date()));
}
