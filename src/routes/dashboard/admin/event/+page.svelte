<script lang="ts">
	import { applyAction, enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { FEATURES, type Feature } from '#lib/features.ts';
	import type { PageProps } from './$types';

	const featureKeys = Object.keys(FEATURES) as Feature[];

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

	// ---------- Slack reminders ----------
	const slack = $derived(data.slack);
	type AudienceKey = keyof typeof data.slack.audiences;
	let audience = $state<AudienceKey>('all');
	let who = $state('');
	let reminder = $state('');
	let sending = $state(false);
	let remindMsg = $state<{ ok: boolean; text: string } | null>(null);
	const reach = $derived(audience === 'one' ? null : slack.counts[audience]);
	const fmt = (iso: string) =>
		new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
	const audienceLabel = (a: string) =>
		a.startsWith('one:') ? `One maker (${a.slice(4)})` : (slack.audiences[a as AudienceKey] ?? a);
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
				Configure Tailon dates, currency multipliers, submission gate, and announcement banners.
			</p>
		</div>
		<button class="btn btn-primary" type="submit" disabled={busy}>
			{busy ? 'Saving…' : 'Save Changes'}
		</button>
	</div>

	{#if message}
		<div role="status" class="form-message" class:bad={!message.ok}>{message.text}</div>
	{/if}

	<div style="padding: 4px 0; display: flex; flex-direction: column; gap: 14px;">
		<div class="form-group">
			<label for="eventCtrlName">Event Name</label>
			<input
				type="text"
				id="eventCtrlName"
				name="eventName"
				class="form-control"
				placeholder="Tailon Season 1"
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
				<span class="hint">
					Paws awarded = Verified Hours × 5 × Multiplier (1 = the normal 5 paws an hour)
				</span>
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

		<div class="toggle-group">
			<label class="check">
				<input type="checkbox" id="eventCtrlReadOnly" name="readOnly" checked={c.readOnly} />
				Read-only mode
			</label>
			<span class="hint">
				Pauses every maker change: projects, shipping, the shop and orders. Admins, Ari decisions
				and Airtable keep working. Use it once the event is over, or while something is being fixed.
			</span>
		</div>

		<fieldset class="toggle-group">
			<legend>Features</legend>
			{#each featureKeys as key (key)}
				<label class="check feature">
					<input type="checkbox" name="feature_{key}" checked={c.features[key]} />
					<span>
						{FEATURES[key].label}
						<span class="hint">{FEATURES[key].hint}</span>
					</span>
				</label>
			{/each}
		</fieldset>

		<div class="two">
			<div class="form-group">
				<label for="eventCtrlReviewChannel">Review channel ID</label>
				<input
					id="eventCtrlReviewChannel"
					name="slackReviewChannel"
					class="form-control"
					placeholder="C0123ABCDEF"
					value={c.slackReviewChannel}
				/>
				<span class="hint">The Tailon bot has to be in the channel to post there.</span>
			</div>
			<div class="form-group">
				<label for="eventCtrlMakersChannel">Makers channel ID</label>
				<input
					id="eventCtrlMakersChannel"
					name="slackMakersChannel"
					class="form-control"
					placeholder="C0123ABCDEF"
					value={c.slackMakersChannel}
				/>
				<span class="hint">
					Makers are added by Lazy Rex when they log in. Lazy Rex has to be in the channel.
				</span>
			</div>
			<div class="form-group">
				<label for="eventCtrlLinkedChannels">Linked channel IDs</label>
				<input
					id="eventCtrlLinkedChannels"
					name="slackLinkedChannels"
					class="form-control"
					placeholder="C0123ABCDEF, C0456GHIJKL"
					value={c.slackLinkedChannels}
				/>
				<span class="hint">
					Anyone in one of these is added to all the others by Lazy Rex, who has to be in every one.
					Nobody is removed.
				</span>
			</div>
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

<section class="slack" aria-labelledby="slackHeading">
	<div>
		<h2 class="pane-heading" id="slackHeading">Slack Reminders</h2>
		<p style="font-size: 13px; color: #6a5e56; margin: 2px 0 0;">
			Sent by the Tailon Updates bot as a DM. Makers also get a DM automatically when a project is
			approved, rejected or needs changes.
		</p>
	</div>

	{#if !slack.ready}
		<div class="form-message bad">
			The Slack bot isn't connected yet, so no DMs are going out. Set SLACK_BOT_TOKEN on Orchard to
			turn it on.
		</div>
	{/if}

	<form
		method="POST"
		action="?/remind"
		use:enhance={({ cancel }) => {
			const count = audience === 'one' ? 1 : (reach ?? 0);
			if (!confirm(`Send this reminder to ${count} maker${count === 1 ? '' : 's'} on Slack?`)) {
				cancel();
				return;
			}
			sending = true;
			remindMsg = null;
			return async ({ result }) => {
				sending = false;
				if (result.type === 'success') {
					const n = Number(result.data?.reminded ?? 0);
					remindMsg = {
						ok: true,
						text: `Sending to ${n} maker${n === 1 ? '' : 's'}. It takes about a second each.`
					};
					reminder = '';
					who = '';
					await invalidateAll();
				} else if (result.type === 'failure') {
					remindMsg = {
						ok: false,
						text: (result.data?.remindError as string | undefined) ?? 'Could not send the reminder.'
					};
				} else {
					await applyAction(result);
				}
			};
		}}
		style="display: flex; flex-direction: column; gap: 14px;"
	>
		<div class="two">
			<div class="form-group">
				<label for="remindAudience">Send to</label>
				<select id="remindAudience" name="audience" class="form-control" bind:value={audience}>
					{#each Object.entries(slack.audiences) as [key, label] (key)}
						<option value={key}>
							{label}{key === 'one' ? '' : ` (${slack.counts[key as Exclude<AudienceKey, 'one'>]})`}
						</option>
					{/each}
				</select>
			</div>
			{#if audience === 'one'}
				<div class="form-group">
					<label for="remindWho">Maker's email or Slack ID</label>
					<input
						id="remindWho"
						name="who"
						class="form-control"
						placeholder="maker@example.com or U0123ABCD"
						maxlength="200"
						bind:value={who}
					/>
				</div>
			{/if}
		</div>

		<div class="form-group">
			<label for="remindMessage">Message</label>
			<textarea
				id="remindMessage"
				name="message"
				class="form-control"
				rows="4"
				maxlength="2000"
				placeholder={'Hey {name}! Submissions close Friday, so ship your project before then 🐾'}
				bind:value={reminder}></textarea>
			<span class="hint">
				{reminder.length}/2000. {'{name}'} becomes the maker's first name. A link to Tailon is added at
				the end. Slack formatting like *bold* works.
			</span>
		</div>

		{#if remindMsg}
			<div role="status" class="form-message" class:bad={!remindMsg.ok}>{remindMsg.text}</div>
		{/if}

		<div style="display: flex; gap: 10px; flex-wrap: wrap; align-items: center;">
			<button
				class="btn btn-primary"
				type="submit"
				disabled={sending || !slack.ready || !reminder.trim() || reach === 0}
			>
				{sending
					? 'Starting…'
					: reach === null
						? 'Send reminder'
						: `Send to ${reach} maker${reach === 1 ? '' : 's'}`}
			</button>
		</div>
	</form>

	{#if slack.recent.length}
		<div class="history">
			<h3>Recent reminders</h3>
			<ul>
				{#each slack.recent as r (r.id)}
					<li>
						<div class="meta">
							<strong>{audienceLabel(r.audience)}</strong>
							<span>{fmt(r.createdAt)}{r.sentByName ? ` · ${r.sentByName}` : ''}</span>
						</div>
						<p>{r.message}</p>
						<span class="hint">
							{r.finishedAt ? 'Done' : 'Sending'}: {r.delivered} of {r.recipients} delivered{r.failed
								? `, ${r.failed} failed`
								: ''}
						</span>
					</li>
				{/each}
			</ul>
		</div>
	{/if}
</section>

<style>
	.slack {
		display: flex;
		flex-direction: column;
		gap: 14px;
		width: 100%;
		max-width: 760px;
		margin-top: 36px;
		padding-top: 24px;
		padding-bottom: 56px;
		border-top: 1px solid rgba(0, 0, 0, 0.08);
	}
	.history h3 {
		font-size: 14px;
		margin: 6px 0 8px;
	}
	.history ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
	}
	.history li {
		padding: 10px 0;
		border-bottom: 1px solid rgba(0, 0, 0, 0.06);
	}
	.history .meta {
		display: flex;
		justify-content: space-between;
		gap: 8px;
		flex-wrap: wrap;
		font-size: 12.5px;
	}
	.history .meta span {
		color: #7a6e66;
	}
	.history p {
		margin: 4px 0;
		font-size: 13px;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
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
		flex: none;
	}
	.toggle-group {
		display: flex;
		flex-direction: column;
		gap: 10px;
		border: none;
		padding: 0;
		margin: 0;
	}
	.toggle-group legend {
		font-weight: 700;
		font-size: 13px;
		margin-bottom: 8px;
		padding: 0;
	}
	.check.feature {
		align-items: flex-start;
	}
	.check.feature > span {
		display: flex;
		flex-direction: column;
		gap: 1px;
	}
	.check.feature .hint {
		font-weight: 400;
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
