import { eq } from 'drizzle-orm';
import { client, db } from '../db';
import { yswsSubmissions } from '../db/schema';
import { sweepHackatimeBans } from '../services/hackatime';
import { deleteExpiredSessions } from '../services/sessions';
import { deleteOrphanUploads } from '../services/uploads';
import { encryptStoredDetails, trimAriPayloads } from '../services/privacy';
import { syncSlackAvatars } from '../services/slack-bot';
import { channelSyncJob } from '../services/slack-channels';
import { syncBulletin } from '../services/bulletin';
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
				.select({ id: yswsSubmissions.id })
				.from(yswsSubmissions)
				.where(eq(yswsSubmissions.state, 'queued'));
			for (const q of queued) await pushSubmission(q.id);
			return { retried: queued.length, synced: await syncSubmissionsFromAirtable() };
		}
	},
	{ name: 'sessions', everyMs: 60 * 60_000, lock: 734_221_913, run: deleteExpiredSessions },
	{ name: 'uploads', everyMs: 60 * 60_000, lock: 734_221_914, run: deleteOrphanUploads },
	// Seals anything an older release wrote in plain text mid-deploy, and empties old webhooks.
	{
		name: 'privacy',
		everyMs: 60 * 60_000,
		lock: 734_221_917,
		run: async () => ({ ...(await encryptStoredDetails()), ...(await trimAriPayloads()) })
	},
	// Hourly, and 30s after each deploy, so Slack photo changes show up within the hour.
	{
		name: 'slack-avatars',
		everyMs: 60 * 60_000,
		lock: 734_221_915,
		run: () => syncSlackAvatars()
	},
	// Anyone who joins one linked channel is added to the others within a minute.
	{ name: 'slack-channels', everyMs: 60_000, lock: 734_221_916, run: channelSyncJob },
	// New, edited and deleted messages in the announcements channel show up within a minute.
	{ name: 'bulletin', everyMs: 60_000, lock: 734_221_918, run: syncBulletin }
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
