<script lang="ts">
	import { applyAction, enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const c = $derived(data.config);

	let announcement = $state('');
	let seeded = false;
	$effect.pre(() => {
		if (!seeded) {
			seeded = true;
			announcement = c.announcement;
		}
	});

	let busy = $state(false);
	let message = $state<{ ok: boolean; text: string } | null>(null);
</script>

<form
	method="POST"
	action="?/save"
	use:enhance={() => {
		busy = true;
		message = null;
		return async ({ result }) => {
			busy = false;
			if (result.type === 'success') {
				await invalidateAll();
				message = { ok: true, text: 'Event settings saved.' };
			} else if (result.type === 'failure') {
				message = {
					ok: false,
					text: String((result.data?.message as string | undefined) ?? 'Could not save.')
				};
			} else {
				await applyAction(result);
			}
		};
	}}
	style="display: flex; flex-direction: column; gap: 14px; width: 100%; max-width: 760px;"
>
	<div
		style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;"
	>
		<div>
			<h2 class="pane-heading">Event Controls</h2>
			<p style="font-size: 13px; color: #6a5e56; margin: 2px 0 0;">
				Configure Pawgrammed dates, currency multipliers, submission gate, and announcement banners.
			</p>
		</div>
		<button class="btn btn-primary" type="submit" disabled={busy}>
			{busy ? 'Saving…' : 'Save Changes'}
		</button>
	</div>

	{#if message}
		<div role="status" class="form-message" class:bad={!message.ok}>{message.text}</div>
	{/if}

	<div
		style="background-color: #fffaf2; border: 2px dashed #cca98b; border-radius: 18px; padding: 18px; display: flex; flex-direction: column; gap: 14px;"
	>
		<div class="form-group">
			<label for="eventCtrlName">Event Name</label>
			<input
				type="text"
				id="eventCtrlName"
				name="eventName"
				class="form-control"
				placeholder="Pawgrammed Season 1"
				maxlength="100"
				required
				value={c.eventName}
			/>
		</div>

		<div class="two">
			<div class="form-group">
				<label for="eventCtrlStartDate">Start Date</label>
				<input
					type="date"
					id="eventCtrlStartDate"
					name="startDate"
					class="form-control"
					required
					value={c.startDate}
				/>
				<span class="hint">Hackatime time only counts from this date.</span>
			</div>
			<div class="form-group">
				<label for="eventCtrlEndDate">Submission Deadline</label>
				<input
					type="date"
					id="eventCtrlEndDate"
					name="endDate"
					class="form-control"
					required
					value={c.endDate}
				/>
			</div>
		</div>

		<div class="two">
			<div class="form-group">
				<label for="eventCtrlMultiplier">Paws Multiplier (e.g. 1.0, 1.5, 2.0)</label>
				<input
					type="number"
					id="eventCtrlMultiplier"
					name="multiplier"
					class="form-control"
					step="0.1"
					min="0.1"
					max="100"
					required
					value={c.multiplier}
				/>
				<span class="hint">Paws awarded = Verified Hours × Multiplier</span>
			</div>
			<div class="form-group">
				<label for="eventCtrlMaxPaws">Max Paws Cap Per Project</label>
				<input
					type="number"
					id="eventCtrlMaxPaws"
					name="maxPawsCap"
					class="form-control"
					min="1"
					step="1"
					required
					value={c.maxPawsCap}
				/>
			</div>
		</div>

		<div style="display: flex; gap: 24px; padding: 6px 0; flex-wrap: wrap;">
			<label class="check">
				<input
					type="checkbox"
					id="eventCtrlSubmissionsOpen"
					name="submissionsOpen"
					checked={c.submissionsOpen}
				/>
				Submissions Open
			</label>
			<label class="check">
				<input
					type="checkbox"
					id="eventCtrlResubmissionsOpen"
					name="resubmissionsOpen"
					checked={c.resubmissionsOpen}
				/>
				Resubmissions Open
			</label>
		</div>

		<div class="form-group">
			<label for="eventCtrlAnnouncement">Dashboard Announcement Banner (optional)</label>
			<textarea
				id="eventCtrlAnnouncement"
				name="announcement"
				class="form-control"
				rows="2"
				maxlength="500"
				placeholder="Announce multiplier weekends, deadline reminders, or con meetups!"
				bind:value={announcement}></textarea>
			<span class="hint">
				{announcement.length}/500 characters. Shown at the top of every dashboard page.
			</span>
		</div>
	</div>
</form>

<style>
	.two {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 12px;
	}
	.hint {
		font-size: 11px;
		color: #7a6e66;
	}
	.check {
		display: flex;
		align-items: center;
		gap: 8px;
		font-weight: 700;
		cursor: pointer;
	}
	.check input {
		width: 18px;
		height: 18px;
	}
	.form-message {
		font-size: 12.5px;
		font-weight: 600;
		color: #1e592f;
		background: #eaf8ee;
		border-radius: 10px;
		padding: 8px 10px;
	}
	.form-message.bad {
		color: #a33;
		background: #fff0f0;
	}
	@media (max-width: 600px) {
		.two {
			grid-template-columns: 1fr;
		}
	}
</style>
