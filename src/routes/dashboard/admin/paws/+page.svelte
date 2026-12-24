<script lang="ts">
	import { resolve } from '$app/paths';
	import { applyAction, enhance } from '$app/forms';
	import { goto, invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import Modal from '#lib/components/Modal.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const REASON: Record<string, string> = {
		project_approval: 'Project approved',
		project_adjustment: 'Project adjusted',
		project_revoked: 'Project revoked',
		shop_order: 'Shop order',
		order_refund: 'Order refund',
		manual_grant: 'Manual grant',
		manual_deduct: 'Manual deduction',
		legacy_import: 'Legacy import'
	};

	let open = $state(false);
	let userId = $state('');
	let kind = $state<'grant' | 'deduct'>('grant');
	let amount = $state(5);
	let note = $state('');
	let busy = $state(false);
	let modalMessage = $state<string | null>(null);
	let message = $state<{ ok: boolean; text: string } | null>(null);
	let refreshing = $state(false);

	const delta = $derived((kind === 'deduct' ? -1 : 1) * Math.trunc(Number(amount) || 0));
	const target = $derived(data.makers.find((mk) => mk.id === userId));

	function openAdjust() {
		userId = '';
		kind = 'grant';
		amount = 5;
		note = '';
		modalMessage = null;
		open = true;
	}

	async function refresh() {
		refreshing = true;
		await invalidateAll();
		refreshing = false;
	}

	// --- filters ---
	let direction = $state<'all' | 'plus' | 'minus'>('all');
	let reasonFilter = $state('all');
	let sort = $state<'newest' | 'oldest' | 'largest'>('newest');
	let search = $state('');
	const makerFilter = $derived(data.makerId ?? 'all');
	const makerName = $derived(data.makers.find((mk) => mk.id === data.makerId)?.name);

	// Only the reasons that appear in the loaded entries.
	const reasonOptions = $derived(
		[...new Set(data.entries.map((tx): string => tx.reason))].sort((a, b) =>
			(REASON[a] ?? a).localeCompare(REASON[b] ?? b)
		)
	);
	$effect(() => {
		if (reasonFilter !== 'all' && !reasonOptions.includes(reasonFilter)) reasonFilter = 'all';
	});

	const filtered = $derived.by(() => {
		const q = search.trim().toLowerCase();
		const rows = data.entries.filter(
			(tx) =>
				(direction === 'all' || (direction === 'plus' ? tx.delta > 0 : tx.delta < 0)) &&
				(reasonFilter === 'all' || tx.reason === reasonFilter) &&
				(!q ||
					[
						tx.id,
						tx.userName,
						tx.userEmail,
						tx.note,
						tx.projectTitle,
						tx.orderId,
						tx.actorName,
						REASON[tx.reason] ?? tx.reason
					]
						.join(' ')
						.toLowerCase()
						.includes(q))
		);
		if (sort === 'oldest') return rows.toReversed();
		if (sort === 'largest') return rows.toSorted((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
		return rows;
	});
	const shown = $derived({
		added: filtered.reduce((n, tx) => n + Math.max(tx.delta, 0), 0),
		removed: filtered.reduce((n, tx) => n - Math.min(tx.delta, 0), 0)
	});
	// e.g. "2 entries for Mira Fox: 20 added, 8 taken away, net +12." Zero parts are left out.
	const summaryText = $derived.by(() => {
		const n = filtered.length;
		const head = `${n} ${n === 1 ? 'entry' : 'entries'}${makerName ? ` for ${makerName}` : ''}`;
		if (!n) return `${head}.`;
		const parts = [];
		if (shown.added) parts.push(`${shown.added} added`);
		if (shown.removed) parts.push(`${shown.removed} taken away`);
		const net = shown.added - shown.removed;
		if (shown.added && shown.removed)
			parts.push(`net ${net > 0 ? '+' : net < 0 ? '−' : ''}${Math.abs(net)}`);
		return `${head}: ${parts.join(', ')}.`;
	});
	const filtering = $derived(
		direction !== 'all' || reasonFilter !== 'all' || search.trim() !== '' || data.makerId !== null
	);

	function setMaker(id: string) {
		const url = new URL(page.url.href);
		if (id === 'all') url.searchParams.delete('maker');
		else url.searchParams.set('maker', id);
		// Same page, only the query string changes, so there is nothing to resolve.
		// eslint-disable-next-line svelte/no-navigation-without-resolve
		void goto(url, { replace: true, reset: false });
	}

	function clearFilters() {
		direction = 'all';
		reasonFilter = 'all';
		search = '';
		sort = 'newest';
		if (data.makerId) setMaker('all');
	}

	const fmt = (iso: string) =>
		new Date(iso).toLocaleString(undefined, {
			month: 'short',
			day: 'numeric',
			hour: '2-digit',
			minute: '2-digit'
		});
</script>

<div style="display: flex; flex-direction: column; gap: 12px; width: 100%;">
	<div
		style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;"
	>
		<div>
			<h2 class="pane-heading">Paws ledger</h2>
		</div>
		<div style="display: flex; gap: 8px;">
			<button class="btn btn-secondary" type="button" onclick={refresh} disabled={refreshing}>
				Refresh
			</button>
			<button class="btn btn-primary" type="button" onclick={openAdjust}>Adjust a balance</button>
		</div>
	</div>

	{#if message}
		<div role="status" class="form-message" class:bad={!message.ok}>{message.text}</div>
	{/if}

	<div class="metrics">
		<div class="metric">
			<div class="metric-label">In circulation</div>
			<div class="metric-value">{data.totals.circulating}</div>
			<div class="metric-sub">paws makers hold now</div>
		</div>
		<div class="metric">
			<div class="metric-label">Granted</div>
			<div class="metric-value plus">{data.totals.granted}</div>
			<div class="metric-sub">
				{data.totals.removed ? `${data.totals.removed} taken back` : 'none taken back'}
			</div>
		</div>
		<div class="metric">
			<div class="metric-label">Spent on prizes</div>
			<div class="metric-value">{data.totals.spent}</div>
			<div class="metric-sub">after refunds</div>
		</div>
		<div class="metric">
			<div class="metric-label">Transactions</div>
			<div class="metric-value">{data.totals.count}</div>
			<div class="metric-sub">in the whole ledger</div>
		</div>
	</div>

	<div class="filters">
		<div class="filter-pills" role="group" aria-label="Filter by direction">
			{#each [['all', 'All'], ['plus', 'Added'], ['minus', 'Taken away']] as const as [value, text] (value)}
				<button
					type="button"
					class="btn btn-secondary pill"
					class:on={direction === value}
					aria-pressed={direction === value}
					onclick={() => (direction = value)}
				>
					{text}
				</button>
			{/each}
		</div>
		<div class="selects">
			<label>
				<span class="sr-only">Filter by maker</span>
				<select
					class="form-control"
					value={makerFilter}
					onchange={(e) => setMaker(e.currentTarget.value)}
				>
					<option value="all">All makers</option>
					{#each data.makers.toSorted((a, b) => a.name.localeCompare(b.name)) as mk (mk.id)}
						<option value={mk.id}>{mk.name}</option>
					{/each}
				</select>
			</label>
			<label>
				<span class="sr-only">Filter by reason</span>
				<select class="form-control" bind:value={reasonFilter}>
					<option value="all">All reasons</option>
					{#each reasonOptions as r (r)}
						<option value={r}>{REASON[r] ?? r}</option>
					{/each}
				</select>
			</label>
			<label>
				<span class="sr-only">Sort</span>
				<select class="form-control" bind:value={sort}>
					<option value="newest">Newest first</option>
					<option value="oldest">Oldest first</option>
					<option value="largest">Largest first</option>
				</select>
			</label>
		</div>
		<label class="search">
			<span class="sr-only">Search the ledger</span>
			<input
				type="search"
				class="form-control"
				placeholder="Search maker, note, project, ID…"
				bind:value={search}
			/>
		</label>
	</div>

	{#if filtering}
		<p class="filter-summary">
			{summaryText}
			<button type="button" class="link-btn" onclick={clearFilters}>Clear filters</button>
		</p>
	{/if}

	<div class="people-table-wrap">
		<table class="people-table">
			<thead>
				<tr>
					<th>Date &amp; ID</th>
					<th>Maker</th>
					<th>Delta</th>
					<th>Reason</th>
					<th>Note / Reference</th>
				</tr>
			</thead>
			<tbody>
				{#each filtered as tx (tx.id)}
					<tr>
						<td>
							<div style="font-weight: 700; font-size: 12px;">#{tx.id.slice(-8)}</div>
							<div style="font-size: 11px; color: var(--muted);">{fmt(tx.createdAt)}</div>
						</td>
						<td>
							<div style="display: flex; align-items: center; gap: 8px;">
								<img src={tx.userAvatar || '/images/rex_main_front.png'} class="avatar" alt="" />
								<button
									type="button"
									class="maker-link"
									title="Show only {tx.userName}"
									onclick={() => setMaker(tx.userId)}
								>
									{tx.userName}
								</button>
							</div>
						</td>
						<td>
							<span
								class="status-pill delta {tx.delta >= 0 ? 'plus' : 'minus'}"
								style="font-size: 12px; font-weight: 700;"
							>
								<img
									src="/images/paw-print-icon.png"
									class="paw-icon"
									alt=""
									style="width: 12px; height: 12px;"
								/>
								{tx.delta > 0 ? '+' : ''}{tx.delta}
							</span>
						</td>
						<td style="font-size: 12px; font-weight: 600;">{REASON[tx.reason] ?? tx.reason}</td>
						<td style="font-size: 11.5px; color: var(--text-3c); white-space: normal;">
							{tx.note || tx.projectTitle || tx.orderId || '—'}
							{#if tx.projectId && tx.projectTitle && tx.note}
								<div>
									<a
										href={resolve('/dashboard/admin/submissions/[id]', { id: tx.projectId })}
										class="ref"
									>
										{tx.projectTitle}
									</a>
								</div>
							{/if}
							{#if tx.actorName}
								<div style="font-size: 10.5px; color: var(--faint);">by {tx.actorName}</div>
							{/if}
						</td>
					</tr>
				{:else}
					<tr>
						<td colspan="5" style="text-align: center; color: var(--grey); padding: 24px;">
							{data.entries.length
								? 'No transactions match these filters.'
								: 'No transactions recorded in the ledger yet.'}
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
	{#if data.limited}
		<p style="font-size: 11.5px; color: var(--muted); margin: 0;">
			Showing the newest {data.entries.length} entries{#if !data.makerId}, and filters only search
				these. Pick a maker to see all of theirs{/if}. Totals cover the whole ledger.
		</p>
	{/if}
</div>

<Modal {open} onclose={() => (open = false)} title="Manual Paws Adjustment">
	<form
		id="pawsAdjustForm"
		method="POST"
		action="?/adjust"
		use:enhance={({ cancel }) => {
			if (target && target.paws + delta < 0) {
				if (!confirm(`This takes ${target.name} below zero (${target.paws + delta}). Continue?`)) {
					cancel();
					return;
				}
			}
			busy = true;
			modalMessage = null;
			return async ({ result }) => {
				busy = false;
				if (result.type === 'success') {
					await invalidateAll();
					open = false;
					const d = Number(result.data?.delta);
					message = {
						ok: true,
						text: `${d > 0 ? 'Granted' : 'Deducted'} ${Math.abs(d)} paws. ${target?.name ?? 'Their'} balance is now ${Number(result.data?.balance)}.`
					};
				} else if (result.type === 'failure') {
					modalMessage = String(
						(result.data?.message as string | undefined) ?? 'Could not adjust paws.'
					);
				} else {
					await applyAction(result);
				}
			};
		}}
	>
		<input type="hidden" name="delta" value={delta} />
		<div class="form-group">
			<label for="pawsAdjustUserSelect">Maker</label>
			<select
				id="pawsAdjustUserSelect"
				name="userId"
				class="form-control"
				required
				bind:value={userId}
			>
				<option value="" disabled>Choose a maker…</option>
				{#each data.makers as mk (mk.id)}
					<option value={mk.id}>{mk.name} ({mk.email}) · {mk.paws} paws</option>
				{/each}
			</select>
		</div>
		<div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px;">
			<div class="form-group">
				<label for="pawsAdjustType">Adjustment type</label>
				<select id="pawsAdjustType" class="form-control" bind:value={kind}>
					<option value="grant">Grant (+) Paws</option>
					<option value="deduct">Deduct (-) Paws</option>
				</select>
			</div>
			<div class="form-group">
				<label for="pawsAdjustAmount">Amount</label>
				<input
					type="number"
					id="pawsAdjustAmount"
					class="form-control"
					min="1"
					step="1"
					required
					bind:value={amount}
				/>
			</div>
		</div>
		<div class="form-group">
			<label for="pawsAdjustNote">Reason / Note</label>
			<input
				type="text"
				id="pawsAdjustNote"
				name="note"
				class="form-control"
				maxlength="500"
				required
				placeholder="e.g. Hackathon bonus, demo night prize"
				bind:value={note}
			/>
		</div>
		{#if target}
			<p style="font-size: 12px; color: var(--text-3c); margin: 0;">
				{target.name}: {target.paws} → <strong>{target.paws + delta}</strong> paws
			</p>
		{/if}
		{#if modalMessage}
			<div role="alert" class="form-message bad">{modalMessage}</div>
		{/if}
	</form>

	{#snippet footer()}
		<button type="button" class="btn btn-secondary" onclick={() => (open = false)}>Cancel</button>
		<button type="submit" form="pawsAdjustForm" class="btn btn-primary" disabled={busy}>
			{busy ? 'Saving…' : 'Apply adjustment'}
		</button>
	{/snippet}
</Modal>

<style>
	.avatar {
		width: 22px;
		height: 22px;
		border-radius: 50%;
		border: 1.5px solid var(--ink);
		object-fit: contain;
		background: var(--paper);
	}
	.metrics {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 200px));
		gap: 10px;
	}
	@media (max-width: 720px) {
		.metrics {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
	.metric {
		background: var(--paper);
		border: 2px solid var(--ink);
		border-radius: 14px;
		box-shadow: 0 3px 0 rgba(var(--shadow-rgb), 0.12);
		padding: 10px 14px;
	}
	.metric-label {
		font-size: 12.5px;
		font-weight: 700;
		color: var(--text-3b);
	}
	.metric-value {
		font-size: 30px;
		font-weight: 700;
		line-height: 1.15;
		color: var(--ink);
	}
	.metric-value.plus {
		color: var(--ok);
	}
	.metric-sub {
		font-size: 12px;
		color: var(--text-3b);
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
	.link-btn,
	.maker-link {
		background: none;
		border: 0;
		padding: 0;
		font: inherit;
		color: var(--ink);
		cursor: pointer;
	}
	.link-btn {
		margin-left: 6px;
		text-decoration: underline;
		font-weight: 600;
	}
	.maker-link {
		font-weight: 600;
		font-size: 12px;
		text-align: left;
	}
	.maker-link:hover {
		text-decoration: underline;
	}
	.delta.plus {
		border-color: var(--ok);
		color: var(--ok);
	}
	.delta.minus {
		border-color: var(--danger);
		color: var(--danger);
	}
	.ref {
		color: var(--ink);
		text-decoration: underline;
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
