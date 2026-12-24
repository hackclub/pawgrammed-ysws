<script lang="ts">
	import { tick } from 'svelte';
	import { applyAction, enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import Modal from '#lib/components/Modal.svelte';
	import type { OrderView } from '#lib/types.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	import { textOr } from '#lib/forms.ts';
	type Order = (typeof data.orders)[number];

	const imgSrc = (src: string, fallback: string) =>
		!src ? fallback : /^(https?:)?\/\//.test(src) || src.startsWith('/') ? src : `/${src}`;
	const formatDate = (iso: string) =>
		new Date(iso).toLocaleDateString(undefined, {
			month: 'short',
			day: 'numeric',
			hour: '2-digit',
			minute: '2-digit'
		});
	const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
	// 'shipped' is the stored status for both kinds; people see it as fulfilled.
	const label = (s: OrderView['status'] | 'all') => (s === 'shipped' ? 'Fulfilled' : cap(s));
	const isLink = (s: string) => /^https?:\/\//.test(s);

	// --- filters ---
	let statusFilter = $state<'all' | OrderView['status']>('all');
	let kindFilter = $state<'all' | OrderView['itemKind']>('all');
	let itemFilter = $state('all');
	let search = $state('');
	// Every item that has been ordered, named as it was when last ordered.
	const itemOptions = $derived(
		[...new Map(data.orders.map((o) => [o.itemId, o])).values()]
			.filter((o) => kindFilter === 'all' || o.itemKind === kindFilter)
			.map((o) => ({ id: o.itemId, name: o.itemName }))
			.sort((a, b) => a.name.localeCompare(b.name))
	);
	$effect(() => {
		if (itemFilter !== 'all' && !itemOptions.some((i) => i.id === itemFilter)) itemFilter = 'all';
	});
	// The type and item filters narrow the counts too; status and search only narrow the table.
	const scoped = $derived(
		data.orders.filter(
			(o) =>
				(kindFilter === 'all' || o.itemKind === kindFilter) &&
				(itemFilter === 'all' || o.itemId === itemFilter)
		)
	);
	const filtered = $derived.by(() => {
		const q = search.trim().toLowerCase();
		return scoped.filter(
			(o) =>
				(statusFilter === 'all' || o.status === statusFilter) &&
				(!q ||
					[
						o.id,
						o.makerName,
						o.makerEmail,
						o.itemName,
						o.itemKind,
						o.variant,
						o.address,
						o.trackingNumber,
						o.fulfilmentNote
					]
						.join(' ')
						.toLowerCase()
						.includes(q))
		);
	});
	const stats = $derived({
		pending: scoped.filter((o) => o.status === 'pending').length,
		fulfilled: scoped.filter((o) => o.status === 'shipped').length,
		total: scoped.filter((o) => o.status !== 'cancelled').length
	});

	// --- status changes ---
	let menuFor = $state<string | null>(null);
	let target = $state<Order | null>(null);
	let nextStatus = $state<OrderView['status']>('pending');
	let tracking = $state('');
	let note = $state('');
	let trackingOpen = $state(false);
	let busy = $state(false);
	let message = $state<{ ok: boolean; text: string } | null>(null);
	let modalMessage = $state<string | null>(null);
	let statusForm = $state<HTMLFormElement>();
	let refreshing = $state(false);

	async function refresh() {
		refreshing = true;
		await invalidateAll();
		refreshing = false;
	}

	async function choose(order: Order, status: OrderView['status']) {
		menuFor = null;
		target = order;
		nextStatus = status;
		tracking = order.trackingNumber;
		note = order.fulfilmentNote;
		modalMessage = null;
		if (status === 'shipped') {
			trackingOpen = true;
			return;
		}
		if (
			status === 'cancelled' &&
			!confirm(
				"Are you sure you want to cancel this order? This will refund the maker's paws and notify them."
			)
		)
			return;
		await tick();
		statusForm?.requestSubmit();
	}

	function submitted() {
		busy = true;
		message = null;
		modalMessage = null;
		return async ({ result }: { result: Parameters<typeof applyAction>[0] }) => {
			busy = false;
			if (result.type === 'success') {
				await invalidateAll();
				trackingOpen = false;
				message = {
					ok: true,
					text: `Order #${target?.id.slice(-8)} is now ${label(
						textOr(result.data?.status, nextStatus) as OrderView['status']
					).toLowerCase()}.`
				};
			} else if (result.type === 'failure') {
				const text = textOr(result.data?.message, 'Failed to update order status.');
				if (trackingOpen) modalMessage = text;
				else message = { ok: false, text };
			} else {
				await applyAction(result);
			}
		};
	}

	/** The table scrolls sideways (and the card uses containment), so the menu is moved to <body>. */
	let menuPos = $state({ top: 0, right: 0 });
	function toggleMenu(id: string, button: HTMLElement) {
		if (menuFor === id) {
			menuFor = null;
			return;
		}
		const r = button.getBoundingClientRect();
		menuPos = { top: r.bottom + 4, right: window.innerWidth - r.right };
		menuFor = id;
	}
	function portal(node: HTMLElement) {
		document.body.appendChild(node);
		return { destroy: () => node.remove() };
	}

	function onwindowclick(e: MouseEvent) {
		const el = e.target as Element | null;
		if (menuFor && !el?.closest('.fulfil-dropdown, .fulfil-menu')) menuFor = null;
	}
</script>

<svelte:window
	onclick={onwindowclick}
	onscroll={() => (menuFor = null)}
	onresize={() => (menuFor = null)}
/>

<div style="display: flex; flex-direction: column; gap: 12px; width: 100%;">
	<div
		style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;"
	>
		<div>
			<h2 class="pane-heading">Prize fulfilment</h2>
		</div>
		<div style="display: flex; gap: 8px;">
			<a
				href={resolve('/dashboard/admin/fulfilment/orders.csv')}
				class="btn btn-secondary"
				style="font-size: 12px; text-decoration: none;"
				download
				data-sveltekit-reload
			>
				Export CSV
			</a>
			<button type="button" class="btn btn-secondary" onclick={refresh} disabled={refreshing}>
				{refreshing ? 'Refreshing…' : 'Refresh'}
			</button>
		</div>
	</div>

	<div class="metrics">
		<div class="metric">
			<div class="metric-label">Pending orders</div>
			<div class="metric-value pending">{stats.pending}</div>
			<div class="metric-sub">left to fulfil</div>
		</div>
		<div class="metric">
			<div class="metric-label">Total orders</div>
			<div class="metric-value">{stats.total}</div>
			<div class="metric-sub">{stats.fulfilled} fulfilled, {stats.pending} pending</div>
		</div>
	</div>

	<div class="filters">
		<div class="filter-pills" role="group" aria-label="Filter by status">
			{#each ['all', 'pending', 'shipped', 'cancelled'] as const as s (s)}
				<button
					type="button"
					class="btn btn-secondary pill"
					class:on={statusFilter === s}
					aria-pressed={statusFilter === s}
					onclick={() => (statusFilter = s)}
				>
					{label(s)}
				</button>
			{/each}
		</div>
		<div class="selects">
			<label>
				<span class="sr-only">Filter by type</span>
				<select class="form-control" bind:value={kindFilter}>
					<option value="all">All types</option>
					<option value="shipment">Shipments</option>
					<option value="grant">Grants</option>
				</select>
			</label>
			<label>
				<span class="sr-only">Filter by item</span>
				<select class="form-control" bind:value={itemFilter}>
					<option value="all">All items</option>
					{#each itemOptions as item (item.id)}
						<option value={item.id}>{item.name}</option>
					{/each}
				</select>
			</label>
		</div>
		<label class="search">
			<span class="sr-only">Search orders</span>
			<input
				type="search"
				class="form-control"
				placeholder="Search maker, item, address, tracking, grant link…"
				bind:value={search}
			/>
		</label>
	</div>

	{#if message}
		<div class="form-message" class:bad={!message.ok} role="status">{message.text}</div>
	{/if}

	<div class="people-table-wrap">
		<table class="people-table">
			<thead>
				<tr>
					<th>Date &amp; ID</th>
					<th>Maker</th>
					<th>Prize</th>
					<th>Delivery and notes</th>
					<th>Status</th>
				</tr>
			</thead>
			<tbody>
				{#each filtered as ord (ord.id)}
					<tr>
						<td>
							<div style="font-weight: 700; font-size: 12.5px;">#{ord.id.slice(-8)}</div>
							<div style="font-size: 11px; color: var(--grey);">{formatDate(ord.createdAt)}</div>
						</td>
						<td>
							<div style="display: flex; align-items: center; gap: 8px;">
								<img
									src={imgSrc(ord.makerAvatar ?? '', '/images/rex_main_front.png')}
									class="avatar"
									alt=""
								/>
								<div>
									<div style="font-weight: 700;">{ord.makerName || 'Maker'}</div>
									<div style="font-size: 11px; color: light-dark(#777, #a8a19c);">
										{ord.makerEmail || '—'}
									</div>
								</div>
							</div>
						</td>
						<td>
							<div style="display: flex; align-items: center; gap: 8px;">
								<img src={imgSrc(ord.itemImage, '/images/catears.jpg')} class="item-img" alt="" />
								<div>
									<div style="font-weight: 700; text-transform: capitalize;">{ord.itemName}</div>
									<span class="kind {ord.itemKind}">
										{ord.itemKind === 'grant' ? 'Grant' : 'Shipment'}
									</span>
									<div style="font-size: 11.5px; color: var(--grey-2);">
										{ord.variant} ({ord.quantity}x) &bull;
										<img src="/images/paw-print-icon.png" class="paw-icon" alt="" />
										{ord.totalPaws} paws
									</div>
								</div>
							</div>
						</td>
						<td style="max-width: 240px;">
							{#if ord.itemKind === 'grant'}
								<div style="font-size: 12px; color: var(--text-3b);">
									HCB grant, nothing to post.
								</div>
							{:else}
								<div
									style="font-size: 12px; line-height: 1.3; color: var(--ink); display: flex; align-items: flex-start; gap: 4px;"
								>
									<svg
										width="12"
										height="12"
										viewBox="0 0 24 24"
										fill="none"
										stroke="currentColor"
										stroke-width="2"
										style="flex-shrink: 0; margin-top: 2px;"
										aria-hidden="true"
									>
										<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" /><circle
											cx="12"
											cy="10"
											r="3"
										/>
									</svg>
									<span style="white-space: pre-line;">{ord.address}</span>
								</div>
							{/if}
							{#if ord.notes}
								<div
									style="font-size: 11px; color: var(--text-3b); margin-top: 3px; font-style: italic; display: flex; align-items: flex-start; gap: 4px;"
								>
									<svg
										width="11"
										height="11"
										viewBox="0 0 24 24"
										fill="none"
										stroke="currentColor"
										stroke-width="2"
										style="flex-shrink: 0; margin-top: 2px;"
										aria-hidden="true"
									>
										<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline
											points="14 2 14 8 20 8"
										/>
									</svg>
									<span>"{ord.notes}"</span>
								</div>
							{/if}
							{#if ord.trackingNumber}
								<div class="fulfil-detail">
									{ord.itemKind === 'grant' ? 'Grant link' : 'Tracking'}:
									{#if isLink(ord.trackingNumber)}
										<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- external tracking/grant link -->
										<a href={ord.trackingNumber} target="_blank" rel="noopener noreferrer">
											<strong>{ord.trackingNumber}</strong>
										</a>
									{:else}
										<strong>{ord.trackingNumber}</strong>
									{/if}
								</div>
							{/if}
							{#if ord.fulfilmentNote}
								<div class="fulfil-detail">Note: {ord.fulfilmentNote}</div>
							{/if}
						</td>
						<td>
							{#if ord.status === 'cancelled'}
								<span class="fulfil-status-badge cancelled">Cancelled</span>
								<div style="font-size: 11px; color: var(--grey); margin-top: 3px;">
									Refunded{ord.cancelledBy ? ` (by ${ord.cancelledBy})` : ''}
								</div>
							{:else}
								<div class="fulfil-dropdown" style="position: relative; display: inline-block;">
									<button
										type="button"
										class="btn btn-secondary status-btn {ord.status}"
										style="font-size: 11.5px; padding: 4px 10px; display: inline-flex; align-items: center; gap: 5px;"
										aria-haspopup="menu"
										aria-expanded={menuFor === ord.id}
										aria-label="Change status of order {ord.id.slice(-8)}"
										onclick={(e) => toggleMenu(ord.id, e.currentTarget)}
									>
										<span>{label(ord.status)}</span>
										<svg
											width="10"
											height="10"
											viewBox="0 0 24 24"
											fill="none"
											stroke="currentColor"
											stroke-width="2.5"
											aria-hidden="true"
										>
											<path d="m6 9 6 6 6-6" />
										</svg>
									</button>
									{#if menuFor === ord.id}
										<div
											class="fulfil-menu"
											role="menu"
											use:portal
											style:top="{menuPos.top}px"
											style:right="{menuPos.right}px"
										>
											<button
												type="button"
												role="menuitem"
												class="fulfil-dropdown-item"
												style="color: var(--warn-3);"
												onclick={() => choose(ord, 'pending')}
											>
												Pending
											</button>
											<button
												type="button"
												role="menuitem"
												class="fulfil-dropdown-item"
												style="color: var(--ok-2);"
												onclick={() => choose(ord, 'shipped')}
											>
												{ord.status === 'shipped' ? 'Edit details' : 'Fulfilled'}
											</button>
											<button
												type="button"
												role="menuitem"
												class="fulfil-dropdown-item"
												style="color: var(--danger);"
												onclick={() => choose(ord, 'cancelled')}
											>
												Cancelled
											</button>
										</div>
									{/if}
								</div>
							{/if}
						</td>
					</tr>
				{:else}
					<tr>
						<td colspan="5" style="text-align: center; color: var(--grey); padding: 24px;">
							{data.orders.length
								? 'No orders match these filters.'
								: 'No prize orders submitted yet.'}
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
</div>

<!-- One form posts every status change; the tracking popup reuses its fields. -->
<form
	bind:this={statusForm}
	id="order-status-form"
	method="POST"
	action="?/update"
	use:enhance={submitted}
	hidden
>
	<input type="hidden" name="id" value={target?.id ?? ''} />
	<input type="hidden" name="status" value={nextStatus} />
	{#if !trackingOpen}
		<input type="hidden" name="trackingNumber" value={tracking} />
		<input type="hidden" name="fulfilmentNote" value={note} />
	{/if}
</form>

<Modal open={trackingOpen} onclose={() => (trackingOpen = false)} title="Mark as fulfilled">
	{#if target}
		{@const grant = target.itemKind === 'grant'}
		<p style="font-size: 13px; color: var(--text-3c); margin: 0 0 10px;">
			{target.quantity}× {target.itemName}{target.variant && target.variant !== 'Default'
				? ` (${target.variant})`
				: ''} for {target.makerName || 'this maker'}.
			{target.status === 'shipped'
				? "Saving updates the details; it doesn't send another DM."
				: "They'll get a Slack DM with these details."}
		</p>
		<div class="form-group">
			<label for="tracking-number">{grant ? 'Grant link' : 'Tracking id or link (optional)'}</label>
			<input
				id="tracking-number"
				name="trackingNumber"
				form="order-status-form"
				class="form-control"
				maxlength="500"
				type={grant ? 'url' : 'text'}
				required={grant}
				placeholder={grant ? 'https://hcb.hackclub.com/…' : "Leave blank if there isn't one"}
				bind:value={tracking}
			/>
		</div>
		<div class="form-group">
			<label for="fulfilment-note">Note (optional)</label>
			<textarea
				id="fulfilment-note"
				name="fulfilmentNote"
				form="order-status-form"
				class="form-control"
				rows="2"
				maxlength="1000"
				placeholder="Added to the DM. Leave blank for none."
				bind:value={note}></textarea>
		</div>
		{#if modalMessage}<div class="form-message bad" role="alert">{modalMessage}</div>{/if}
	{/if}
	{#snippet footer()}
		<button type="button" class="btn btn-secondary" onclick={() => (trackingOpen = false)}>
			Cancel
		</button>
		<button type="submit" form="order-status-form" class="btn btn-primary" disabled={busy}>
			{busy ? 'Saving…' : target?.status === 'shipped' ? 'Save' : 'Mark fulfilled'}
		</button>
	{/snippet}
</Modal>

<style>
	.avatar {
		width: 26px;
		height: 26px;
		border-radius: 50%;
		border: 1.5px solid var(--ink);
		object-fit: contain;
		background: var(--paper);
		flex-shrink: 0;
	}
	.item-img {
		width: 32px;
		height: 32px;
		border-radius: 8px;
		border: 1.5px solid var(--ink);
		object-fit: contain;
		background: var(--surface-white);
		flex-shrink: 0;
	}
	.kind {
		display: inline-block;
		margin-top: 2px;
		font-size: 10.5px;
		font-weight: 700;
		padding: 1px 7px;
		border-radius: 999px;
		color: var(--text-3b);
		border: 1.5px solid currentColor;
	}
	.fulfil-detail {
		font-size: 11px;
		color: var(--text-3b);
		margin-top: 2px;
		overflow-wrap: anywhere;
	}
	.fulfil-detail a {
		color: inherit;
	}
	.status-btn.pending {
		border-color: var(--warn);
		color: var(--warn-3);
		background: light-dark(#fff8e1, #362c18);
	}
	.status-btn.shipped {
		border-color: var(--ok-2);
		color: var(--ok-2);
		background: var(--ok-bg);
	}
	.fulfil-menu {
		position: fixed;
		background: var(--paper);
		border: 2px solid var(--ink);
		border-radius: 10px;
		box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
		z-index: 100;
		min-width: 110px;
		overflow: hidden;
	}
	.fulfil-dropdown-item {
		display: block;
		width: 100%;
		padding: 7px 12px;
		text-align: left;
		font-size: 11.5px;
		font-family: 'Fredoka', sans-serif;
		font-weight: 600;
		border: none;
		background: transparent;
		cursor: pointer;
		white-space: nowrap;
	}
	.metrics {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 240px));
		gap: 10px;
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
	.metric-value.pending {
		color: var(--warn);
	}
	.metric-sub {
		font-size: 12px;
		color: var(--text-3b);
	}
	.selects {
		display: flex;
		gap: 6px;
		flex-wrap: wrap;
	}
	.selects select {
		font-size: 12.5px;
		padding: 5px 10px;
		width: auto;
	}
	.filters {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}
	.filter-pills {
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
	.form-message {
		margin-top: 8px;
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
