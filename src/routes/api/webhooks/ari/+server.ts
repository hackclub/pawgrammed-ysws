import { json } from '@sveltejs/kit';
import { ariWebhookSecret, verifyDelivery } from '#lib/server/integrations/ari.ts';
import { handleAriDelivery } from '#lib/server/services/ari.ts';
import type { RequestHandler } from './$types';

// Ari posts review decisions here, signed with ARI_WEBHOOK_SECRET. Any 2xx tells Ari the delivery
// arrived; a 5xx makes it retry, so only answer 5xx for problems a retry could fix.
export const POST: RequestHandler = async ({ request }) => {
	const secret = ariWebhookSecret();
	if (!secret) {
		console.error('[ari] webhook received but ARI_WEBHOOK_SECRET is not set');
		return json({ error: 'not_configured' }, { status: 503 });
	}
	const raw = await request.text();
	const check = verifyDelivery(raw, request.headers, secret);
	if (!check.ok) {
		console.error(`[ari] rejected a delivery: ${check.reason}`);
		return json({ error: check.reason }, { status: 401 });
	}
	let body: unknown;
	try {
		body = JSON.parse(raw);
	} catch {
		return json({ error: 'unreadable' }, { status: 400 });
	}
	if (!body || typeof body !== 'object' || Array.isArray(body))
		return json({ error: 'unreadable' }, { status: 400 });
	const payload = body as Record<string, unknown>;
	const outcome = await handleAriDelivery(check.deliveryId, payload, payload);
	return json({ ok: true, outcome });
};
