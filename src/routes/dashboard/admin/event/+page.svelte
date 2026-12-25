<script lang="ts">
	import { applyAction, enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { untrack } from 'svelte';
	import { FEATURES, READ_ONLY_PAUSES, type Feature } from '#lib/features.ts';
	import type { PageProps } from './$types';

	const featureKeys = Object.keys(FEATURES) as Feature[];

	let { data }: PageProps = $props();
	const c = $derived(data.config);

	// The form's starting values, read once (also during server rendering, so the page never
	// shows every box unticked before its scripts start). Saving doesn't reset what's typed.
	const initial = untrack(() => data.config);
	let announcement = $state(initial.announcement);
	// Read-only mode works like airplane mode: while it's ticked, submissions and the features in
	// READ_ONLY_PAUSES show as off and can't be ticked. Their own settings are kept here (and on
	// the server), so unticking read-only brings them back.
	let readOnly = $state(initial.readOnly);
	let submissionsOpen = $state(initial.submissionsOpen);
	let resubmissionsOpen = $state(initial.resubmissionsOpen);
	let features = $state({ ...initial.features });
	const paused = (key: Feature) =>
		readOnly && (READ_ONLY_PAUSES as readonly Feature[]).includes(key);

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
	<!-- Sticky, so Save changes (and what happened when it was pressed) stays in view all the
	     way down this long form. -->
	<div class="save-bar">
		<div class="save-row">
			<h2 class="pane-heading">Event controls</h2>
			<button class="btn btn-primary" type="submit" disabled={busy}>
				{busy ? 'Saving…' : 'Save changes'}
			</button>
		</div>
		{#if message}
			<div role="status" class="form-message" class:bad={!message.ok}>{message.text}</div>
		{/if}
	</div>

	<div style="padding: 4px 0; display: flex; flex-direction: column; gap: 14px;">
		<div class="form-group">
			<label for="eventCtrlName">Event name</label>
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
				<label for="eventCtrlStartDate">Start date</label>
				<input
					type="date"
					id="eventCtrlStartDate"
					name="startDate"
					class="form-control"
					required
					value={c.startDate}
				/>
				<span class="hint">
					Hackatime time only counts from this date. Read-only mode turns off by itself when this
					day begins, at 00:00 UTC.
				</span>
			</div>
			<div class="form-group">
				<label for="eventCtrlEndDate">Submission deadline</label>
				<input
					type="date"
					id="eventCtrlEndDate"
					name="endDate"
					class="form-control"
					required
					value={c.endDate}
				/>
				<span class="hint">
					Read-only mode turns on by itself when this day ends, at 00:00 UTC. You can turn it off
					again afterwards.
				</span>
			</div>
		</div>

		<div class="two">
			<div class="form-group">
				<label for="eventCtrlMultiplier">Paws multiplier (e.g. 1.0, 1.5, 2.0)</label>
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
					Each ship earns 5 paws per approved hour times the multiplier at its first approval.
					Changing the multiplier leaves earlier awards intact.
				</span>
			</div>
		</div>

		<div class="toggle-group">
			<label class="check">
				<input type="checkbox" id="eventCtrlReadOnly" name="readOnly" bind:checked={readOnly} />
				Read-only mode
			</label>
			<span class="hint">
				Pauses every maker change: projects, shipping, the shop and orders. Admins, Ari decisions
				and Airtable keep working. Use it once the event is over, or while something is being fixed.
				While it's on, submissions, resubmissions, shop orders and update ships are off and can't be
				turned on; turning it off puts them back how they were.
			</span>
		</div>

		<div style="display: flex; gap: 24px; padding: 6px 0; flex-wrap: wrap;">
			<label class="check">
				<input
					type="checkbox"
					id="eventCtrlSubmissionsOpen"
					name="submissionsOpen"
					checked={submissionsOpen && !readOnly}
					disabled={readOnly}
					onchange={(e) => (submissionsOpen = e.currentTarget.checked)}
				/>
				Submissions open
			</label>
			<label class="check">
				<input
					type="checkbox"
					id="eventCtrlResubmissionsOpen"
					name="resubmissionsOpen"
					checked={resubmissionsOpen && !readOnly}
					disabled={readOnly}
					onchange={(e) => (resubmissionsOpen = e.currentTarget.checked)}
				/>
				Resubmissions open
			</label>
		</div>

		<fieldset class="toggle-group">
			<legend>Features</legend>
			{#each featureKeys as key (key)}
				<!-- Only the box and its name are clickable, not the hint under them. -->
				<div class="feature">
					<label class="check">
						<input
							type="checkbox"
							name="feature_{key}"
							checked={features[key] && !paused(key)}
							disabled={paused(key)}
							aria-describedby="feature-hint-{key}"
							onchange={(e) => (features[key] = e.currentTarget.checked)}
						/>
						{FEATURES[key].label}
					</label>
					<span class="hint" id="feature-hint-{key}" class:off={paused(key)}>
						{paused(key) ? 'Off while read-only mode is on.' : FEATURES[key].hint}
					</span>
				</div>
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
				<span class="hint"> Lazy Rex adds makers once on login and must be in the channel. </span>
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
					Lazy Rex must be in every linked channel. It adds newcomers to the others once and
					respects departures and removals.
				</span>
			</div>
			<div class="form-group">
				<label for="eventCtrlBulletinChannel">Announcements channel ID</label>
				<input
					id="eventCtrlBulletinChannel"
					name="slackBulletinChannel"
					class="form-control"
					placeholder="C0123ABCDEF"
					value={c.slackBulletinChannel}
				/>
				<span class="hint">
					Every message here shows under Announcements on the dashboard, refreshed each minute. Lazy
					Rex has to be in the channel. Leave it empty to show the welcome note instead.
				</span>
			</div>
		</div>

		<div class="form-group">
			<label for="eventCtrlAnnouncement">Dashboard announcement banner (optional)</label>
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
		<h2 class="pane-heading" id="slackHeading">Slack reminders</h2>
		<p class="admin-summary">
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
	.save-bar {
		position: sticky;
		top: 0;
		z-index: 5;
		display: flex;
		flex-direction: column;
		gap: 6px;
		margin: -10px 0 0;
		padding: 10px 0;
		background: var(--surface-2);
		border-bottom: 1.5px solid var(--line);
	}
	/* On desktop the card is the scroller and has 36px of top padding; sticking at -36px puts
	   the bar flush with the top of the window instead of leaving a strip of content above it. */
	@media (min-width: 821px) {
		.save-bar {
			top: -36px;
		}
	}
	.save-row {
		display: flex;
		justify-content: space-between;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px;
	}
	.slack {
		display: flex;
		flex-direction: column;
		gap: 14px;
		width: 100%;
		max-width: 760px;
		margin-top: 36px;
		padding-top: 24px;
		padding-bottom: 56px;
		border-top: 1px solid rgba(var(--ink-rgb), 0.08);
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
		border-bottom: 1px solid rgba(var(--ink-rgb), 0.06);
	}
	.history .meta {
		display: flex;
		justify-content: space-between;
		gap: 8px;
		flex-wrap: wrap;
		font-size: 12.5px;
	}
	.history .meta span {
		color: var(--muted);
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
		color: var(--muted);
	}
	/* Only as wide as the box and its name, so the pointer doesn't show over empty space. */
	.check {
		width: fit-content;
		display: flex;
		align-items: center;
		gap: 8px;
		font-weight: 700;
		cursor: pointer;
	}
	.check:has(input:disabled) {
		opacity: 0.5;
		cursor: not-allowed;
	}
	.check input {
		cursor: inherit;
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
	.feature {
		display: flex;
		flex-direction: column;
		gap: 1px;
	}
	/* Lines up with the name, past the 18px box and the 8px gap. */
	.feature .hint {
		margin-left: 26px;
	}
	.feature .hint.off {
		opacity: 0.5;
	}
	.form-message {
		font-size: 12.5px;
		font-weight: 600;
		color: var(--ok-3);
		background: var(--ok-bg);
		border-radius: 10px;
		padding: 8px 10px;
	}
	.form-message.bad {
		color: var(--danger);
		background: var(--danger-bg);
	}
	@media (max-width: 600px) {
		.two {
			grid-template-columns: 1fr;
		}
	}
</style>
