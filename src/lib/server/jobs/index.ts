import { eq } from 'drizzle-orm';
import { client, db } from '../db';
import { yswsSubmissions } from '../db/schema';
import { sweepHackatimeBans } from '../services/hackatime';
import { deleteExpiredSessions } from '../services/sessions';
import { deleteOrphanUploads } from '../services/uploads';
import { syncSlackAvatars } from '../services/slack-bot';
import { pushSubmission, syncSubmissionsFromAirtable } from '../services/submissions';

type Job = { name: string; everyMs: number; lock: number; run: () => Promise<unknown> };

const JOBS: Job[] = [
	{ name: 'hackatime-bans', everyMs: 5 * 60_000, lock: 734_221_911, run: sweepHackatimeBans },
	{
		name: 'airtable',
		everyMs: 5 * 60_000,
		lock: 734_221_912,
		run: async () => {
			// Retry approvals whose first send didn't happen (e.g. Airtable was down), then
			// read back what the Unified automation wrote.
			const queued = await db
				.select({ projectId: yswsSubmissions.projectId })
				.from(yswsSubmissions)
				.where(eq(yswsSubmissions.state, 'queued'));
			for (const q of queued) await pushSubmission(q.projectId);
			return { retried: queued.length, synced: await syncSubmissionsFromAirtable() };
		}
	},
	{ name: 'sessions', everyMs: 60 * 60_000, lock: 734_221_913, run: deleteExpiredSessions },
	{ name: 'uploads', everyMs: 60 * 60_000, lock: 734_221_914, run: deleteOrphanUploads },
	// Also runs 30s after each deploy, which fills in photos for people who signed up earlier.
	{
		name: 'slack-avatars',
		everyMs: 24 * 60 * 60_000,
		lock: 734_221_915,
		run: () => syncSlackAvatars()
	}
];

/** Runs a job only if no other instance is running it (Postgres advisory lock). */
async function runExclusive(job: Job) {
	const conn = await client.reserve();
	try {
		const [row] = await conn<{ ok: boolean }[]>`select pg_try_advisory_lock(${job.lock}) as ok`;
		if (!row?.ok) return;
		try {
			const result = await job.run();
			if (result && typeof result === 'object')
				console.log(`job ${job.name}:`, JSON.stringify(result));
		} finally {
			await conn`select pg_advisory_unlock(${job.lock})`;
		}
	} catch (err) {
		console.error(`job ${job.name} failed:`, (err as Error).message);
	} finally {
		conn.release();
	}
}

let started = false;
export function startJobs() {
	if (started) return;
	started = true;
	for (const job of JOBS) {
		setTimeout(() => void runExclusive(job), 30_000).unref();
		setInterval(() => void runExclusive(job), job.everyMs).unref();
	}
}
