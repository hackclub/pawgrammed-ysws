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

	// --- filters ---
	let statusFilter = $state<'all' | OrderView['status']>('all');
	let search = $state('');
	const filtered = $derived.by(() => {
		const q = search.trim().toLowerCase();
		return data.orders.filter(
			(o) =>
				(statusFilter === 'all' || o.status === statusFilter) &&
				(!q ||
					[o.id, o.makerName, o.makerEmail, o.itemName, o.variant, o.address, o.trackingNumber]
						.join(' ')
						.toLowerCase()
						.includes(q))
		);
	});
	const stats = $derived({
		total: data.orders.length,
		pending: data.orders.filter((o) => o.status === 'pending').length,
		shipped: data.orders.filter((o) => o.status === 'shipped').length,
		paws: data.orders.filter((o) => o.status !== 'cancelled').reduce((s, o) => s + o.totalPaws, 0)
	});

	// --- status changes ---
	let menuFor = $state<string | null>(null);
	let target = $state<Order | null>(null);
	let nextStatus = $state<OrderView['status']>('pending');
	let tracking = $state('');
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
					text: `Order #${target?.id.slice(-8)} is now ${textOr(result.data?.status, nextStatus)}.`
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
			<h2 class="pane-heading" style="font-size: 24px; margin: 0;">Prize Fulfilment Queue</h2>
			<p style="font-size: 13px; color: #6a5e56; margin: 2px 0 0;">
				Review orders, shipping addresses, and send custom animal gear to makers (Admin Only).
			</p>
		</div>
		<div style="display: flex; gap: 8px;">
			<a
				href={resolve('/dashboard/admin/fulfilment/orders.csv')}
				class="btn btn-secondary"
				style="font-size: 12px; text-decoration: none;"
				download
				data-sveltekit-reload
			>
				⬇ Export CSV
			</a>
			<button type="button" class="btn btn-secondary" onclick={refresh} disabled={refreshing}>
				↻ {refreshing ? 'Refreshing…' : 'Refresh Orders'}
			</button>
		</div>
	</div>

	<div class="fulfil-stats-row">
		<div class="fulfil-stat-card">
			<span class="fulfil-stat-num">{stats.total}</span>
			<span class="fulfil-stat-label">Total Orders</span>
		</div>
		<div class="fulfil-stat-card">
			<span class="fulfil-stat-num" style="color: #b06200;">{stats.pending}</span>
			<span class="fulfil-stat-label">Pending</span>
		</div>
		<div class="fulfil-stat-card">
			<span class="fulfil-stat-num" style="color: #1e7e34;">{stats.shipped}</span>
			<span class="fulfil-stat-label">Shipped</span>
		</div>
		<div class="fulfil-stat-card">
			<span class="fulfil-stat-num">
				<img src="/images/paw-print-icon.png" class="paw-icon" alt="" />
				{stats.paws}
			</span>
			<span class="fulfil-stat-label">Paws Spent</span>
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
					{cap(s)}
				</button>
			{/each}
		</div>
		<label class="search">
			<span class="sr-only">Search orders</span>
			<input
				type="search"
				class="form-control"
				placeholder="Search maker, item, address, tracking…"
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
					<th>Reward Item</th>
					<th>Shipping Address &amp; Notes</th>
					<th>Status</th>
					<th>Action</th>
				</tr>
			</thead>
			<tbody>
				{#each filtered as ord (ord.id)}
					<tr>
						<td>
							<div style="font-weight: 700; font-size: 12.5px;">#{ord.id.slice(-8)}</div>
							<div style="font-size: 11px; color: #888;">{formatDate(ord.createdAt)}</div>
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
									<div style="font-size: 11px; color: #777;">{ord.makerEmail || '—'}</div>
								</div>
							</div>
						</td>
						<td>
							<div style="display: flex; align-items: center; gap: 8px;">
								<img src={imgSrc(ord.itemImage, '/images/catears.jpg')} class="item-img" alt="" />
								<div>
									<div style="font-weight: 700; text-transform: capitalize;">{ord.itemName}</div>
									<div style="font-size: 11.5px; color: #666;">
										{ord.variant} ({ord.quantity}x) &bull;
										<img src="/images/paw-print-icon.png" class="paw-icon" alt="" />
										{ord.totalPaws} paws
									</div>
								</div>
							</div>
						</td>
						<td style="max-width: 240px;">
							<div
								style="font-size: 12px; line-height: 1.3; color: #211d1b; display: flex; align-items: flex-start; gap: 4px;"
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
							{#if ord.notes}
								<div
									style="font-size: 11px; color: #6b5a4e; margin-top: 3px; font-style: italic; display: flex; align-items: flex-start; gap: 4px;"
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
								<div style="font-size: 11px; color: #1e7e34; margin-top: 2px;">
									Tracking: <strong>{ord.trackingNumber}</strong>
								</div>
							{/if}
						</td>
						<td>
							<span class="fulfil-status-badge {ord.status}">{ord.status}</span>
						</td>
						<td>
							{#if ord.status === 'cancelled'}
								<span style="font-size: 11px; color: #888;">
									Refunded{ord.cancelledBy ? ` (by ${ord.cancelledBy})` : ''}
								</span>
							{:else}
								<div class="fulfil-dropdown" style="position: relative; display: inline-block;">
									<button
										type="button"
										class="btn btn-secondary"
										style="font-size: 11.5px; padding: 4px 10px; display: inline-flex; align-items: center; gap: 5px;"
										aria-haspopup="menu"
										aria-expanded={menuFor === ord.id}
										aria-label="Change status of order {ord.id.slice(-8)}"
										onclick={(e) => toggleMenu(ord.id, e.currentTarget)}
									>
										<span>{cap(ord.status)}</span>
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
												style="color: #856404;"
												onclick={() => choose(ord, 'pending')}
											>
												Pending
											</button>
											<button
												type="button"
												role="menuitem"
												class="fulfil-dropdown-item"
												style="color: #1e7e34;"
												onclick={() => choose(ord, 'shipped')}
											>
												{ord.status === 'shipped' ? 'Edit tracking' : 'Shipped'}
											</button>
											<button
												type="button"
												role="menuitem"
												class="fulfil-dropdown-item"
												style="color: #a33;"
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
						<td colspan="6" style="text-align: center; color: #888; padding: 24px;">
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
	{#if !trackingOpen}<input type="hidden" name="trackingNumber" value={tracking} />{/if}
</form>

<Modal open={trackingOpen} onclose={() => (trackingOpen = false)} title="Mark as Shipped">
	{#if target}
		<p style="font-size: 13px; color: #6a5e56; margin: 0 0 10px;">
			{target.quantity}× {target.itemName} ({target.variant}) for {target.makerName ||
				'this maker'}. They'll get a Slack DM when it ships.
		</p>
		<div class="form-group">
			<label for="tracking-number">Postal tracking number (optional)</label>
			<input
				id="tracking-number"
				name="trackingNumber"
				form="order-status-form"
				class="form-control"
				maxlength="200"
				placeholder="Leave blank if there isn't one"
				bind:value={tracking}
			/>
		</div>
		{#if modalMessage}<div class="form-message bad" role="alert">{modalMessage}</div>{/if}
	{/if}
	{#snippet footer()}
		<button type="button" class="btn btn-secondary" onclick={() => (trackingOpen = false)}>
			Cancel
		</button>
		<button type="submit" form="order-status-form" class="btn btn-primary" disabled={busy}>
			{busy ? 'Saving…' : 'Save'}
		</button>
	{/snippet}
</Modal>

<style>
	.avatar {
		width: 26px;
		height: 26px;
		border-radius: 50%;
		border: 1.5px solid #211d1b;
		object-fit: contain;
		background: #fff8f0;
		flex-shrink: 0;
	}
	.item-img {
		width: 32px;
		height: 32px;
		border-radius: 8px;
		border: 1.5px solid #211d1b;
		object-fit: contain;
		background: #fff;
		flex-shrink: 0;
	}
	.fulfil-menu {
		position: fixed;
		background: #fff8f0;
		border: 2px solid #211d1b;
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
		background: #211d1b;
		color: #fff8f0;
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
