<script lang="ts">
	import { resolve } from '$app/paths';
	import { applyAction, enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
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
			<h2 class="pane-heading">Paws Currency Ledger</h2>
			<p style="font-size: 13px; color: #6a5e56; margin: 2px 0 0;">
				Full audit trail of all paw awards, shop deductions, and admin manual adjustments.
			</p>
		</div>
		<div style="display: flex; gap: 8px;">
			<button class="btn btn-secondary" type="button" onclick={refresh} disabled={refreshing}>
				↻ Refresh
			</button>
			<button class="btn btn-primary" type="button" onclick={openAdjust}>+ Adjust Balance</button>
		</div>
	</div>

	{#if message}
		<div role="status" class="form-message" class:bad={!message.ok}>{message.text}</div>
	{/if}

	<div class="fulfil-stats-row">
		<div class="fulfil-stat-card">
			<span class="fulfil-stat-num" style="color: #ff8c37;">
				<img src="/images/paw-print-icon.png" class="paw-icon" alt="" />
				{data.totals.circulating}
			</span>
			<span class="fulfil-stat-label">In Circulation</span>
		</div>
		<div class="fulfil-stat-card">
			<span class="fulfil-stat-num" style="color: #1e7e34;">+{data.totals.granted}</span>
			<span class="fulfil-stat-label">
				Total Granted{#if data.totals.removed}&nbsp;(−{data.totals.removed} revoked){/if}
			</span>
		</div>
		<div class="fulfil-stat-card">
			<span class="fulfil-stat-num" style="color: #b06200;">−{data.totals.spent}</span>
			<span class="fulfil-stat-label">Spent on Prizes</span>
		</div>
		<div class="fulfil-stat-card">
			<span class="fulfil-stat-num">{data.totals.count}</span>
			<span class="fulfil-stat-label">Transactions</span>
		</div>
	</div>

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
				{#each data.entries as tx (tx.id)}
					<tr>
						<td>
							<div style="font-weight: 700; font-size: 12px;">#{tx.id.slice(-8)}</div>
							<div style="font-size: 11px; color: #7a6e66;">{fmt(tx.createdAt)}</div>
						</td>
						<td>
							<div style="display: flex; align-items: center; gap: 8px;">
								<img src={tx.userAvatar || '/images/rex_main_front.png'} class="avatar" alt="" />
								<span style="font-weight: 600; font-size: 12px;">{tx.userName}</span>
							</div>
						</td>
						<td>
							<span
								class="status-pill {tx.delta >= 0 ? 'approved' : 'rejected'}"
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
						<td style="font-size: 11.5px; color: #6a5e56; white-space: normal;">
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
								<div style="font-size: 10.5px; color: #9a8e86;">by {tx.actorName}</div>
							{/if}
						</td>
					</tr>
				{:else}
					<tr>
						<td colspan="5" style="text-align: center; color: #888; padding: 24px;">
							No transactions recorded in the ledger yet.
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
	{#if data.limited}
		<p style="font-size: 11.5px; color: #7a6e66; margin: 0;">
			Showing the newest {data.entries.length} entries. Totals cover the whole ledger.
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
			<label for="pawsAdjustUserSelect">Select Maker</label>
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
				<label for="pawsAdjustType">Adjustment Type</label>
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
			<p style="font-size: 12px; color: #6a5e56; margin: 0;">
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
			{busy ? 'Saving…' : 'Apply Adjustment'}
		</button>
	{/snippet}
</Modal>

<style>
	.avatar {
		width: 22px;
		height: 22px;
		border-radius: 50%;
		border: 1.5px solid #211d1b;
		object-fit: contain;
		background: #fff8f0;
	}
	.ref {
		color: #211d1b;
		text-decoration: underline;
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
</style>
