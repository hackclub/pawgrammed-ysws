<script lang="ts">
	import { resolve } from '$app/paths';
	import { applyAction, enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import type { SubmitFunction } from './$types';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	type State = (typeof data.submissions)[number]['state'];

	// Blue: in Airtable, waiting on Unified. Green: ready or in Unified. Yellow: waiting its turn.
	// Orange: needs details first.
	// Red: failed. Filled red: someone has to fix it in Airtable or Unified.
	const STATE: Record<State, { label: string; cls: string }> = {
		queued: { label: 'Queued', cls: 'tone-yellow' },
		blocked: { label: 'Blocked', cls: 'tone-orange' },
		sent: { label: 'In Airtable', cls: 'tone-blue' },
		unified_synced: { label: 'Unified synced', cls: 'tone-green' },
		error: { label: 'Error', cls: 'tone-red' },
		needs_manual_fix: { label: 'Fix by hand', cls: 'tone-red-fill' },
		revoked: { label: 'Removed', cls: 'tone-grey' }
	};
	const STATE_ORDER: State[] = [
		'queued',
		'blocked',
		'error',
		'needs_manual_fix',
		'sent',
		'unified_synced',
		'revoked'
	];

	const pending = $derived(data.counts.queued + data.counts.error + data.counts.blocked);

	let busy = $state<string | null>(null);
	let message = $state<{ ok: boolean; text: string } | null>(null);
	let refreshing = $state(false);

	const fmt = (iso: string | null) =>
		iso
			? new Date(iso).toLocaleString(undefined, {
					month: 'short',
					day: 'numeric',
					hour: '2-digit',
					minute: '2-digit'
				})
			: 'Never';

	function run(key: string): SubmitFunction {
		return () => {
			busy = key;
			message = null;
			return async ({ result }) => {
				busy = null;
				if (result.type === 'success') {
					await invalidateAll();
					message = {
						ok: result.data?.ok !== false,
						text: String(result.data?.message ?? 'Done.')
					};
				} else if (result.type === 'failure') {
					message = {
						ok: false,
						text: String(result.data?.message ?? 'Something went wrong.')
					};
				} else {
					await applyAction(result);
				}
			};
		};
	}

	async function refresh() {
		refreshing = true;
		await invalidateAll();
		refreshing = false;
	}

	// --- filters ---
	type Row = (typeof data.submissions)[number];
	let stateFilter = $state<'all' | State>('all');
	let gateFilter = $state<'all' | 'ready' | 'incomplete' | 'unchecked'>('all');
	let shipFilter = $state<'all' | 'first' | 'update'>('all');
	let sort = $state<'updated' | 'attempt' | 'hours' | 'project'>('updated');
	let search = $state('');

	const gateOf = (r: Row) =>
		!r.validation ? 'unchecked' : r.validation.valid ? 'ready' : 'incomplete';

	// Gate, ship and search narrow the counts on the state buttons too.
	const scoped = $derived.by(() => {
		const q = search.trim().toLowerCase();
		return data.submissions.filter((r) => {
			if (gateFilter !== 'all' && gateOf(r) !== gateFilter) return false;
			if (shipFilter === 'first' && r.ship > 1) return false;
			if (shipFilter === 'update' && r.ship <= 1) return false;
			if (!q) return true;
			return [
				r.projectTitle,
				r.makerName,
				r.makerEmail,
				r.recordId ?? '',
				r.yswsRecordId ?? '',
				r.error ?? '',
				...(r.validation?.errors ?? [])
			]
				.join(' ')
				.toLowerCase()
				.includes(q);
		});
	});

	const stateCounts = $derived.by(() => {
		const c = Object.fromEntries(STATE_ORDER.map((st) => [st, 0])) as Record<State, number>;
		for (const r of scoped) c[r.state]++;
		return c;
	});

	const time = (iso: string | null) => (iso ? Date.parse(iso) : 0);

	const filtered = $derived.by(() => {
		const rows = scoped.filter((r) => stateFilter === 'all' || r.state === stateFilter);
		switch (sort) {
			case 'attempt':
				return rows.toSorted((a, b) => time(b.lastAttemptAt) - time(a.lastAttemptAt));
			case 'hours':
				return rows.toSorted((a, b) => b.approvedHours - a.approvedHours);
			case 'project':
				return rows.toSorted((a, b) => a.projectTitle.localeCompare(b.projectTitle));
			default:
				return rows;
		}
	});

	const filtering = $derived(gateFilter !== 'all' || shipFilter !== 'all' || search.trim() !== '');

	function clearFilters() {
		gateFilter = 'all';
		shipFilter = 'all';
		search = '';
	}
</script>

<div style="display: flex; flex-direction: column; gap: 12px; width: 100%;">
	<div
		style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;"
	>
		<div>
			<h2 class="pane-heading">Unified</h2>
		</div>
		<div style="display: flex; gap: 8px; flex-wrap: wrap;">
			<form method="POST" action="?/sync" use:enhance={run('sync')}>
				<button
					class="btn btn-secondary"
					type="submit"
					disabled={busy !== null || !data.airtableConfigured}
					title={data.airtableConfigured ? undefined : 'Airtable is not configured'}
				>
					{busy === 'sync' ? 'Syncing…' : 'Read back from Tailon Airtable'}
				</button>
			</form>
			<button class="btn btn-secondary" type="button" onclick={refresh} disabled={refreshing}>
				Refresh
			</button>
			<form method="POST" action="?/pushAll" use:enhance={run('pushAll')}>
				<button class="btn btn-primary" type="submit" disabled={busy !== null || pending === 0}>
					{busy === 'pushAll' ? 'Sending…' : `Send ${pending} pending to Tailon Airtable`}
				</button>
			</form>
		</div>
	</div>

	{#if message}
		<div role="status" class="form-message" class:bad={!message.ok}>{message.text}</div>
	{/if}

	{#if !data.airtableConfigured}
		<p class="warn-box">Airtable isn't configured, so nothing can be sent.</p>
	{/if}
	<details class="how">
		<summary>How sending to Unified works</summary>
		<p>
			An approved project gets a record in the Tailon Airtable. It reaches Unified YSWS once someone
			ticks <b>Automation - Submit to Unified YSWS</b> on that record: Hack Club's script then
			checks it and writes the YSWS ID, or an error, back onto the record, and it shows up here.
			Nothing here writes to Unified.
			{#if data.unifiedSource === 'airbridge'}
				Before approval, each project's links are looked up in Unified through Hack Club's public
				Airbridge, which only matches whole links.
			{:else}
				Before approval, each project's links are searched for in Unified.
			{/if}
			A match needs a duplicate justification before it can be approved.
		</p>
	</details>

	<div class="filter-pills" role="group" aria-label="Filter by state">
		<button
			type="button"
			class="btn btn-secondary pill"
			class:on={stateFilter === 'all'}
			aria-pressed={stateFilter === 'all'}
			onclick={() => (stateFilter = 'all')}
		>
			All ({scoped.length})
		</button>
		{#each STATE_ORDER as st (st)}
			<button
				type="button"
				class="btn btn-secondary pill"
				class:on={stateFilter === st}
				aria-pressed={stateFilter === st}
				onclick={() => (stateFilter = st)}
			>
				{STATE[st].label} ({stateCounts[st]})
			</button>
		{/each}
	</div>

	<div class="filters">
		<div class="selects">
			<label>
				<span class="sr-only">Filter by gate check</span>
				<select class="form-control" bind:value={gateFilter}>
					<option value="all">Any gate check</option>
					<option value="ready">Ready</option>
					<option value="incomplete">Incomplete</option>
					<option value="unchecked">Not checked yet</option>
				</select>
			</label>
			<label>
				<span class="sr-only">Filter by ship</span>
				<select class="form-control" bind:value={shipFilter}>
					<option value="all">All ships</option>
					<option value="first">First ships</option>
					<option value="update">Updates</option>
				</select>
			</label>
			<label>
				<span class="sr-only">Sort</span>
				<select class="form-control" bind:value={sort}>
					<option value="updated">Recently changed first</option>
					<option value="attempt">Latest attempt first</option>
					<option value="hours">Most hours first</option>
					<option value="project">Project A–Z</option>
				</select>
			</label>
		</div>
		<label class="search">
			<span class="sr-only">Search the outbox</span>
			<input
				type="search"
				class="form-control"
				placeholder="Search project, maker, record ID, error…"
				bind:value={search}
			/>
		</label>
	</div>

	{#if filtering}
		<p class="filter-summary">
			Showing {filtered.length} of {data.submissions.length}.
			<button type="button" class="link-btn" onclick={clearFilters}>Clear filters</button>
		</p>
	{/if}

	<div class="people-table-wrap">
		<table class="people-table outbox">
			<thead>
				<tr>
					<th>Project &amp; Maker</th>
					<th>Hours</th>
					<th>Gate check</th>
					<th>State</th>
					<th>Airtable / YSWS ID</th>
					<th>Last attempt</th>
					<th>Actions</th>
				</tr>
			</thead>
			<tbody>
				{#each filtered as s (s.id)}
					{@const st = STATE[s.state] ?? STATE.queued}
					<tr>
						<td>
							<a
								href={resolve('/dashboard/admin/submissions/[id]', { id: s.projectId })}
								class="title-link"
							>
								{s.projectTitle || 'Untitled'}
							</a>
							{#if s.ship > 1}<span class="ship-tag">Update {s.ship}</span>{/if}
							<div style="font-size: 11px; color: var(--muted);">{s.makerName}</div>
						</td>
						<td data-label="Hours" style="font-weight: 600;">
							<div class="cell">
								{s.approvedHours}h
								{#if s.pushedHours !== null && s.pushedHours !== s.approvedHours}
									<div style="font-size: 10.5px; color: var(--danger-2);">
										sent as {s.pushedHours}h
									</div>
								{/if}
							</div>
						</td>
						<td data-label="Gate check">
							<div class="cell">
								{#if !s.validation}
									<span class="status-pill tone-grey" style="font-size: 11px;">
										Not checked yet
									</span>
								{:else if s.validation.valid}
									<span class="status-pill tone-green" style="font-size: 11px;">✓ Ready</span>
								{:else}
									<span class="status-pill tone-orange" style="font-size: 11px;">⚠ Incomplete</span>
									{#if s.state === 'blocked'}
										<ul class="errors">
											{#each s.validation.errors as err (err)}<li>{err}</li>{/each}
										</ul>
									{/if}
								{/if}
							</div>
						</td>
						<td data-label="State">
							<div class="cell"><span class="status-pill {st.cls}">{st.label}</span></div>
						</td>
						<td data-label="Airtable / YSWS ID">
							<div class="cell">
								<div style="font-family: monospace; font-size: 11px;">{s.recordId || '—'}</div>
								{#if s.yswsRecordId}
									<div
										style="font-family: monospace; font-size: 10px; color: var(--ok-2); font-weight: 700;"
									>
										YSWS: {s.yswsRecordId}
									</div>
								{/if}
								{#if s.error && s.state !== 'blocked'}
									<div class="err">{s.error}</div>
								{/if}
							</div>
						</td>
						<td data-label="Last attempt" style="font-size: 11.5px; color: var(--grey-2);">
							<div class="cell">
								{fmt(s.lastAttemptAt)}
								{#if s.attempts}<div style="font-size: 10.5px;">
										{s.attempts}
										{s.attempts === 1 ? 'try' : 'tries'}
									</div>{/if}
							</div>
						</td>
						<td>
							<form method="POST" action="?/push" use:enhance={run(s.id)}>
								<input type="hidden" name="submissionId" value={s.id} />
								<button
									class="btn btn-primary"
									type="submit"
									style="font-size: 11px; padding: 3px 8px; white-space: nowrap;"
									disabled={busy !== null || s.state === 'revoked'}
								>
									{busy === s.id ? 'Sending…' : 'Send to Tailon Airtable'}
								</button>
							</form>
						</td>
					</tr>
				{:else}
					<tr>
						<td colspan="7" style="text-align: center; color: var(--grey); padding: 24px;">
							{data.submissions.length
								? 'Nothing matches these filters.'
								: 'No approved projects in the outbox yet. Approved projects appear here and are sent to Airtable automatically.'}
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
</div>

<style>
	.status-pill.tone-blue {
		border-color: light-dark(#0b69a3, #72bdf0);
		color: light-dark(#0b69a3, #72bdf0);
	}
	.status-pill.tone-orange {
		border-color: var(--accent-ink);
		color: var(--accent-ink);
	}
	.status-pill.tone-red {
		border-color: var(--danger);
		color: var(--danger);
	}
	.status-pill.tone-red-fill {
		background: var(--danger);
		border-color: var(--danger);
		color: var(--paper);
	}
	.status-pill.tone-grey {
		border-color: light-dark(#9a8d84, #8f8379);
		color: var(--text-3b);
	}
	.how {
		font-size: 12.5px;
		color: var(--text-2b);
		line-height: 1.5;
	}
	.how summary {
		cursor: pointer;
		font-weight: 600;
		color: var(--ink);
		width: fit-content;
	}
	.how p {
		margin: 6px 0 0;
		max-width: 760px;
	}
	.filters {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}
	.filter-pills,
	.selects {
		display: flex;
		gap: 6px;
		flex-wrap: wrap;
	}
	.pill {
		font-size: 12px;
		padding: 4px 12px;
	}
	.pill.on {
		background: var(--ink);
		color: var(--paper);
	}
	.selects select {
		font-size: 12.5px;
		padding: 5px 10px;
		width: auto;
	}
	.search {
		flex: 1 1 220px;
		max-width: 340px;
	}
	.search input {
		width: 100%;
	}
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}
	.filter-summary {
		margin: 0;
		font-size: 12.5px;
		color: var(--text-2b);
	}
	.link-btn {
		background: none;
		border: 0;
		padding: 0;
		font: inherit;
		color: var(--ink);
		cursor: pointer;
		margin-left: 6px;
		text-decoration: underline;
		font-weight: 600;
	}
	/* Phones: each record becomes a card with labelled lines instead of a table that runs off
	   the screen. */
	@media (max-width: 820px) {
		.outbox thead {
			display: none;
		}
		.outbox,
		.outbox tbody {
			display: block;
			min-width: 0 !important;
		}
		.outbox tr {
			display: flex;
			flex-direction: column;
			gap: 6px;
			padding: 12px 2px;
			border-bottom: 1.5px solid var(--line);
		}
		.outbox td {
			display: block;
			padding: 0 !important;
			border: none !important;
			min-width: 0;
		}
		.outbox td[data-label] {
			display: flex;
			gap: 10px;
			align-items: flex-start;
		}
		.outbox td[data-label]::before {
			padding-top: 2px;
			content: attr(data-label);
			flex: 0 0 96px;
			font-size: 11px;
			font-weight: 700;
			color: var(--muted);
		}
		.outbox td[data-label] .cell {
			flex: 1;
			min-width: 0;
		}
		.errors {
			min-width: 0;
		}
	}
	.status-pill.tone-green {
		border-color: var(--ok);
		color: var(--ok);
	}
	.status-pill.tone-yellow {
		border-color: var(--warn);
		color: var(--warn-2);
	}
	.title-link {
		font-weight: 700;
		font-size: 13px;
		color: var(--ink);
		text-decoration: underline;
		text-decoration-color: var(--tan);
	}
	.ship-tag {
		margin-left: 6px;
		white-space: nowrap;
		font-size: 10.5px;
		font-weight: 700;
		color: light-dark(#6b4f3a, #d0b39b);
	}
	.errors {
		margin: 4px 0 0;
		padding-left: 16px;
		font-size: 10.5px;
		color: var(--danger);
		white-space: normal;
		min-width: 180px;
	}
	.err {
		font-size: 10.5px;
		color: var(--danger-2);
		max-width: 260px;
		white-space: normal;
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
</style>
