// Usage counts kept in our own database, and the numbers for the admin Event info page.
import { sql } from 'drizzle-orm';
import { db } from '../db';
import { projects, siteEvents, users } from '../db/schema';
import { TRACKED_PAGES } from '../../tracking';

/** Records a page visit, or updates its time in view when the same visit reports again. */
export async function recordVisit(v: {
	visitId: string;
	route: string;
	seconds: number;
	userId: string | null;
}) {
	await db
		.insert(siteEvents)
		.values({ kind: 'visit', ...v })
		.onConflictDoUpdate({
			target: siteEvents.visitId,
			// Time in view only grows, and a report for someone else's visit id changes nothing.
			set: { seconds: sql`greatest(${siteEvents.seconds}, excluded.seconds)` },
			setWhere: sql`${siteEvents.kind} = 'visit' and ${siteEvents.route} = excluded.route`
		});
}

export async function recordIdeaRoll(key: string, userId: string) {
	await db.insert(siteEvents).values({ kind: 'idea_rolled', detail: key, userId });
}

const int = (expr: ReturnType<typeof sql>) => sql<number>`coalesce(${expr}, 0)::int`;
const hours = (seconds: number) => Math.round(seconds / 360) / 10;

// A project counts as shipped once it has been sent for review at least once, and as approved
// once any ship of it was approved (an update in review keeps its earlier approval).
const shipped = sql`(${projects.status} <> 'draft' or ${projects.ship} > 1)`;
const approved = sql`(${projects.status} = 'approved' or ${projects.bankedMinutes} > 0)`;
const approvedMinutes = sql`case when ${projects.status} = 'approved' then ${projects.approvedMinutes} else ${projects.bankedMinutes} end`;
const tracked = sql`${projects.secondsLogged} > 0`;
const fromIdea = sql`${projects.idea} is not null`;
const lastDay = (column: unknown) => sql`${column} > now() - interval '24 hours'`;

export async function eventInfo() {
	const [[people], [work], [events], pages] = await Promise.all([
		db
			.select({
				signedUp: int(sql`count(*)`),
				signedUpLastDay: int(sql`count(*) filter (where ${lastDay(users.createdAt)})`),
				hackatime: int(sql`count(*) filter (where ${users.hackatimeId} is not null)`)
			})
			.from(users),
		db
			.select({
				makers: int(sql`count(distinct ${projects.userId})`),
				makersShipped: int(sql`count(distinct ${projects.userId}) filter (where ${shipped})`),
				makersApproved: int(sql`count(distinct ${projects.userId}) filter (where ${approved})`),
				total: int(sql`count(*)`),
				linked: int(sql`count(*) filter (where cardinality(${projects.hackatimeProjects}) > 0)`),
				tracked: int(sql`count(*) filter (where ${tracked})`),
				seconds: int(sql`sum(${projects.secondsLogged})`),
				shipped: int(sql`count(*) filter (where ${shipped})`),
				inReview: int(sql`count(*) filter (where ${projects.status} = 'submitted')`),
				approved: int(sql`count(*) filter (where ${approved})`),
				shippedSeconds: int(sql`sum(${projects.secondsLogged}) filter (where ${shipped})`),
				approvedMinutes: int(sql`sum(${approvedMinutes}) filter (where ${approved})`),
				ideaProjects: int(sql`count(*) filter (where ${fromIdea})`),
				ideaTracked: int(sql`count(*) filter (where ${fromIdea} and ${tracked})`),
				ideaShipped: int(sql`count(*) filter (where ${fromIdea} and ${shipped})`),
				ideaApproved: int(sql`count(*) filter (where ${fromIdea} and ${approved})`)
			})
			.from(projects),
		db
			.select({
				visits: int(sql`count(*) filter (where ${siteEvents.kind} = 'visit')`),
				visitsLastDay: int(
					sql`count(*) filter (where ${siteEvents.kind} = 'visit' and ${lastDay(siteEvents.createdAt)})`
				),
				visitorsLastDay: int(
					sql`count(distinct ${siteEvents.userId}) filter (where ${siteEvents.kind} = 'visit' and ${lastDay(siteEvents.createdAt)})`
				),
				ideasRolled: int(sql`count(*) filter (where ${siteEvents.kind} = 'idea_rolled')`),
				ideaRollers: int(
					sql`count(distinct ${siteEvents.userId}) filter (where ${siteEvents.kind} = 'idea_rolled')`
				)
			})
			.from(siteEvents),
		db
			.select({
				route: siteEvents.route,
				visits: int(sql`count(*)`),
				visitsLastDay: int(sql`count(*) filter (where ${lastDay(siteEvents.createdAt)})`),
				seconds: int(sql`sum(${siteEvents.seconds})`)
			})
			.from(siteEvents)
			.where(sql`${siteEvents.kind} = 'visit'`)
			.groupBy(siteEvents.route)
	]);
	const p = people!;
	const w = work!;
	const e = events!;
	return {
		people: {
			signedUp: p.signedUp,
			signedUpLastDay: p.signedUpLastDay,
			hackatime: p.hackatime,
			madeProject: w.makers,
			shipped: w.makersShipped,
			approved: w.makersApproved
		},
		projects: {
			total: w.total,
			linked: w.linked,
			tracked: w.tracked,
			shipped: w.shipped,
			inReview: w.inReview,
			approved: w.approved
		},
		hours: {
			logged: hours(w.seconds),
			shipped: hours(w.shippedSeconds),
			approved: hours(w.approvedMinutes * 60)
		},
		ideas: {
			rolled: e.ideasRolled,
			rollers: e.ideaRollers,
			projects: w.ideaProjects,
			tracked: w.ideaTracked,
			shipped: w.ideaShipped,
			approved: w.ideaApproved
		},
		visits: { total: e.visits, lastDay: e.visitsLastDay, visitorsLastDay: e.visitorsLastDay },
		pages: pages
			.map((row) => ({
				name: TRACKED_PAGES[row.route] ?? row.route,
				visits: row.visits,
				visitsLastDay: row.visitsLastDay,
				seconds: row.seconds,
				averageSeconds: row.visits ? Math.round(row.seconds / row.visits) : 0
			}))
			.sort((a, b) => b.visits - a.visits || a.name.localeCompare(b.name))
	};
}

export type EventInfo = Awaited<ReturnType<typeof eventInfo>>;
