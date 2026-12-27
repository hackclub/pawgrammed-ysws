import { createHmac, timingSafeEqual } from 'node:crypto';
import {
	ARI_BASE_URL,
	ARI_INGEST_SECRET,
	ARI_PROGRAM_ID,
	ARI_WEBHOOK_SECRET
} from '$app/env/private';
import { fetchWithTimeout, readJson } from '../http';

// Ari (https://github.com/hackclub/ari) is Hack Club's shared YSWS review queue. Shipped projects
// are sent to it, reviewers decide there, and Ari posts each decision back to /api/webhooks/ari.

export type AriConfig = { baseUrl: string; programId: string; ingestSecret: string };

/** Set when shipped projects should go to Ari. Without it, admins review in Tailon. */
export function ariConfig(): AriConfig | null {
	return ARI_PROGRAM_ID && ARI_INGEST_SECRET
		? { baseUrl: ARI_BASE_URL, programId: ARI_PROGRAM_ID, ingestSecret: ARI_INGEST_SECRET }
		: null;
}

export const ariWebhookSecret = () => ARI_WEBHOOK_SECRET ?? null;

const hmac = (secret: string, data: string) =>
	createHmac('sha256', secret).update(data).digest('hex');

export function signaturesMatch(given: string, expected: string) {
	const a = Buffer.from(given.trim().toLowerCase(), 'utf8');
	const b = Buffer.from(expected, 'utf8');
	return a.length === b.length && timingSafeEqual(a, b);
}

/** Headers for a request to Ari: HMAC of "<timestamp>.<raw body>" with the ingest secret. */
export function ingestHeaders(secret: string, body: string, now = Date.now()) {
	const timestamp = String(Math.floor(now / 1000));
	return {
		'Content-Type': 'application/json',
		'X-Ari-Timestamp': timestamp,
		'X-Ari-Signature': hmac(secret, `${timestamp}.${body}`)
	};
}

export type AriShip = {
	external_id: string;
	title: string;
	description: string;
	maker: { email: string; name: string; slack_id: string; hackatime_id?: string };
	repo_url: string;
	demo_url: string;
	thumbnail_url: string;
	hackatime_projects: string[];
	track: 'software' | 'hardware';
	evidence: string[];
	meta?: Record<string, string>;
	is_update?: boolean;
	update_message?: string;
};

export type IngestResult =
	| { status: 'queued'; id: string | null }
	| { status: 'already_queued' }
	| { status: 'rejected'; field: string | null; message: string }
	| { status: 'unavailable'; message: string };

const UNAVAILABLE = 'We could not reach the reviewers just now. Try again in a minute.';

async function post(cfg: AriConfig, path: string, body: string) {
	return fetchWithTimeout(
		`${cfg.baseUrl}/api/ingest/${encodeURIComponent(cfg.programId)}${path}`,
		{ method: 'POST', headers: ingestHeaders(cfg.ingestSecret, body), body },
		10_000
	);
}

export async function sendShip(cfg: AriConfig, ship: AriShip): Promise<IngestResult> {
	let res: Response;
	try {
		res = await post(cfg, '', JSON.stringify(ship));
	} catch (err) {
		console.error('[ari] ingest request failed:', err);
		return { status: 'unavailable', message: UNAVAILABLE };
	}
	const body = await readJson<{ id?: string; status?: string; error?: string; field?: string }>(
		res
	);
	// 202 is a new ship; 200 is the same bytes sent again within the hour.
	if (res.status === 202 || res.status === 200) {
		return body?.status === 'duplicate'
			? { status: 'already_queued' }
			: { status: 'queued', id: body?.id ?? null };
	}
	if (res.status === 409) return { status: 'already_queued' };
	if (res.status === 422) {
		console.error(`[ari] ingest rejected ${ship.external_id}: field=${body?.field ?? '?'}`);
		return {
			status: 'rejected',
			field: body?.field ?? null,
			message: `The review queue could not accept this ship (${body?.field ?? 'unknown field'}).`
		};
	}
	console.error(`[ari] ingest returned HTTP ${res.status} for ${ship.external_id}`);
	return { status: 'unavailable', message: UNAVAILABLE };
}

export type WithdrawResult = 'withdrawn' | 'not_queued' | 'unavailable';

/** Takes an open ship off Ari's queue. "not_queued" means it was already decided or never sent. */
export async function withdrawShip(cfg: AriConfig, externalId: string): Promise<WithdrawResult> {
	try {
		const res = await post(cfg, '/withdraw', JSON.stringify({ external_id: externalId }));
		if (res.ok) return 'withdrawn';
		if (res.status === 404) return 'not_queued';
		console.error(`[ari] withdraw returned HTTP ${res.status} for ${externalId}`);
	} catch (err) {
		console.error('[ari] withdraw request failed:', err);
	}
	return 'unavailable';
}

export type AriStatus = { phase: string | null; decision: string | null };

/** Where Ari has the latest ship for a project. Null when Ari can't be asked right now. */
export async function fetchShipStatus(
	cfg: AriConfig,
	externalId: string
): Promise<AriStatus | null> {
	try {
		const url = new URL(`${cfg.baseUrl}/api/ingest/${encodeURIComponent(cfg.programId)}/status`);
		url.searchParams.set('external_id', externalId);
		const res = await fetchWithTimeout(
			url,
			{ headers: { Authorization: `Bearer ${cfg.ingestSecret}` } },
			5_000
		);
		if (!res.ok) return null;
		const body = await readJson<{ phase?: unknown; decision?: unknown }>(res);
		if (!body) return null;
		return {
			phase: typeof body.phase === 'string' ? body.phase : null,
			decision: typeof body.decision === 'string' ? body.decision : null
		};
	} catch {
		return null;
	}
}

export const DELIVERY_TOLERANCE_SECONDS = 300;

export type DeliveryCheck =
	| { ok: true; deliveryId: string }
	| { ok: false; reason: 'missing_headers' | 'bad_timestamp' | 'stale' | 'bad_signature' };

/** Checks an Ari webhook: HMAC of "<timestamp>.<delivery id>.<raw body>", at most 5 minutes old. */
export function verifyDelivery(
	raw: string,
	headers: Headers,
	secret: string,
	nowSeconds = Math.floor(Date.now() / 1000)
): DeliveryCheck {
	const signature = headers.get('x-ari-signature');
	const timestamp = headers.get('x-ari-timestamp');
	const deliveryId = headers.get('x-ari-delivery-id');
	if (!signature || !timestamp || !deliveryId) return { ok: false, reason: 'missing_headers' };
	if (!/^\d+$/.test(timestamp)) return { ok: false, reason: 'bad_timestamp' };
	if (Math.abs(nowSeconds - Number(timestamp)) > DELIVERY_TOLERANCE_SECONDS)
		return { ok: false, reason: 'stale' };
	if (!signaturesMatch(signature, hmac(secret, `${timestamp}.${deliveryId}.${raw}`)))
		return { ok: false, reason: 'bad_signature' };
	return { ok: true, deliveryId };
}

/** Only for tests and local tools: signs a delivery the way Ari does. */
export function signDelivery(secret: string, timestamp: string, deliveryId: string, raw: string) {
	return hmac(secret, `${timestamp}.${deliveryId}.${raw}`);
}

type Text = string | number | null | undefined | Record<string, unknown>;

export type AriDelivery = {
	event?: string;
	decision?: 'approved' | 'changes' | 'rejected' | null;
	id?: string;
	external_id?: string;
	maker?: { email?: string; slack_id?: string | null };
	review?: {
		approved_seconds?: number;
		approved_minutes?: number;
		approved_hours?: number;
		note_to_maker?: string | null;
		audit_note?: string | null;
		justification?: {
			hackatime_projects?: Text | Text[];
			hackatime_user_id?: Text;
			lapse_links?: Text | Text[];
			technical_features?: Text | Text[];
			deflation_reason?: Text | Text[];
		} | null;
		reviewer?: { email?: string | null; slack_id?: string | null } | null;
	};
	/** The ship as it is now in Ari (sent on ship.updated and every review). */
	ship?: Record<string, unknown> | null;
	/** Only on ship.updated: one entry per field a reviewer corrected. */
	changes?: unknown;
	edited_by?: { email?: string | null; slack_id?: string | null } | null;
	/** Only on review.fraud: the after-approval fraud check's result. */
	fraud?: {
		verdict?: string | null;
		checks?: {
			email?: string | null;
			slack_id?: string | null;
			trust_score?: number | null;
			justification?: string | null;
			deflate_seconds?: number | null;
		}[];
	} | null;
};

/** The reviewer's write-up behind the approved hours, kept for the Airtable record. */
export type ReviewJustification = {
	source: 'ari' | 'pawgrammed';
	hackatimeProjects?: string;
	hackatimeUserId?: string;
	lapseLinks?: string;
	technicalFeatures?: string;
	deflationReason?: string;
};

function asText(value: Text | Text[]): string {
	const parts = (Array.isArray(value) ? value : [value]).map((v) => {
		if (typeof v === 'string') return v.trim();
		if (typeof v === 'number' && Number.isFinite(v)) return String(v);
		return '';
	});
	return parts.filter(Boolean).join(', ');
}

export function justificationFrom(delivery: AriDelivery): ReviewJustification | null {
	const raw = delivery.review?.justification;
	if (!raw || typeof raw !== 'object') return null;
	const out: ReviewJustification = { source: 'ari' };
	const put = (key: Exclude<keyof ReviewJustification, 'source'>, value: Text | Text[]) => {
		const text = asText(value).slice(0, 10_000);
		if (text) out[key] = text;
	};
	put('hackatimeProjects', raw.hackatime_projects);
	put('hackatimeUserId', raw.hackatime_user_id);
	put('lapseLinks', raw.lapse_links);
	put('technicalFeatures', raw.technical_features);
	put('deflationReason', raw.deflation_reason);
	return Object.keys(out).length > 1 ? out : null;
}

/** Same ceiling as an admin review: anything above this is a mistake, not a real approval. */
export const MAX_APPROVED_MINUTES = 1000 * 60;

/**
 * When Ari created a delivery, in ms. Ari's delivery ids are Prisma cuids ("c" + base36 creation
 * time + counter and random parts) and stay the same across retries, so they order deliveries by
 * when the decision was made, not when it got here. Null for anything that isn't a cuid.
 */
export function deliveryCreatedAt(deliveryId: string, now = Date.now()): number | null {
	if (!/^c[0-9a-z]{24}$/.test(deliveryId)) return null;
	const ms = parseInt(deliveryId.slice(1, 9), 36);
	// Outside 2024 to a day from now means it isn't the format we think it is.
	return ms >= Date.UTC(2024, 0, 1) && ms <= now + 86_400_000 ? ms : null;
}

/** Approved time in whole minutes. Ari settles in seconds; minutes/hours are older fallbacks. */
export function approvedMinutesFrom(delivery: AriDelivery): number {
	const r = delivery.review;
	const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, v) : null);
	const seconds = n(r?.approved_seconds);
	if (seconds !== null) return Math.round(seconds / 60);
	const minutes = n(r?.approved_minutes);
	if (minutes !== null) return Math.round(minutes);
	const hours = n(r?.approved_hours);
	return hours !== null ? Math.round(hours * 60) : 0;
}
