import { beforeEach, describe, expect, it } from 'vitest';
import { resetDatabase } from '#lib/server/testing/db.ts';
import { getEventConfig, updateEventConfig } from '#lib/server/services/config.ts';
import { featureSet } from '#lib/features.ts';
import { actions } from './+page.server';

/** Posts the Event controls form the way the browser does: unticked (or greyed-out) boxes are
 *  left out entirely. */
async function save(ticked: string[]) {
	const form = new FormData();
	form.set('eventName', 'Tailon');
	form.set('startDate', '2026-12-01');
	form.set('endDate', '2099-12-31');
	form.set('multiplier', '1');
	for (const name of ticked) form.set(name, 'on');
	const request = new Request('http://localhost/dashboard/admin/event?/save', {
		method: 'POST',
		body: form
	});
	const saveAction = actions.save!;
	type SaveEvent = Parameters<typeof saveAction>[0];
	return saveAction({ request, locals: { isAdmin: true } } as unknown as SaveEvent);
}

describe('Event controls: read-only mode', () => {
	beforeEach(resetDatabase);

	it('keeps the paused settings while read-only is on, so turning it off restores them', async () => {
		await updateEventConfig({
			submissionsOpen: true,
			resubmissionsOpen: true,
			features: featureSet({ shop: true, updateShips: true, explore: true })
		});

		// Read-only on: the greyed-out boxes aren't sent, but their settings must survive.
		await save(['readOnly', 'feature_explore']);
		let c = await getEventConfig();
		expect(c.readOnly).toBe(true);
		expect(c.submissionsOpen).toBe(true);
		expect(c.resubmissionsOpen).toBe(true);
		expect(featureSet(c.features)).toMatchObject({ shop: true, updateShips: true, explore: true });

		// A feature read-only doesn't pause can still be changed meanwhile.
		await save(['readOnly']);
		expect(featureSet((await getEventConfig()).features).explore).toBe(false);

		// Read-only off: the form shows the kept settings again and saves them as sent.
		await save(['submissionsOpen', 'feature_shop']);
		c = await getEventConfig();
		expect(c.readOnly).toBe(false);
		expect(c.submissionsOpen).toBe(true);
		expect(c.resubmissionsOpen).toBe(false);
		expect(featureSet(c.features)).toMatchObject({ shop: true, updateShips: false });
	});
});
