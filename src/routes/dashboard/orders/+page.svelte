<script lang="ts">
	import { applyAction, enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	import { textOr } from '#lib/forms.ts';

	const isLink = (s: string) => /^https?:\/\//.test(s);
	const imgSrc = (src: string) =>
		!src
			? '/images/catears.jpg'
			: /^(https?:)?\/\//.test(src) || src.startsWith('/')
				? src
				: `/${src}`;
	const formatDate = (iso: string) =>
		new Date(iso).toLocaleDateString(undefined, {
			month: 'short',
			day: 'numeric',
			year: 'numeric'
		});

	let refreshing = $state(false);
	let message = $state<{ ok: boolean; text: string } | null>(null);

	async function refresh() {
		refreshing = true;
		await invalidateAll();
		refreshing = false;
	}

	function cancelOrder({ cancel }: { cancel: () => void }) {
		if (
			!confirm(
				'Are you sure you want to cancel this pending order? Your paws will be refunded immediately.'
			)
		) {
			cancel();
			return;
		}
		message = null;
		return async ({ result }: { result: Parameters<typeof applyAction>[0] }) => {
			if (result.type === 'success') {
				await invalidateAll();
				message = {
					ok: true,
					text: `Order cancelled. ${Number(result.data?.refunded ?? 0)} paws have been refunded.`
				};
			} else if (result.type === 'failure') {
				message = { ok: false, text: textOr(result.data?.message, 'Failed to cancel order.') };
			} else {
				await applyAction(result);
			}
		};
	}
</script>

<div style="display: flex; flex-direction: column; gap: 12px; width: 100%;">
	{#if data.orders.length}
		<div class="pane-actions">
			<button type="button" class="btn btn-secondary" onclick={refresh} disabled={refreshing}>
				{refreshing ? 'Refreshing…' : 'Refresh'}
			</button>
		</div>
	{/if}

	{#if message}
		<div class="form-message" class:bad={!message.ok} role="status">{message.text}</div>
	{/if}

	{#if data.orders.length === 0}
		<div class="empty-state">
			<img src="/images/rex-tired.png" alt="" />
			<h3>no orders yet</h3>
			<p>Anything you get from the shop shows up here, with tracking once it ships.</p>
			<a href={resolve('/dashboard/shop')} class="btn btn-primary">Go to the shop</a>
		</div>
	{:else}
		<div style="display: flex; flex-direction: column; gap: 12px;">
			{#each data.orders as ord (ord.id)}
				<article class="order-card">
					<div style="display: flex; align-items: center; gap: 14px; min-width: 0;">
						<img src={imgSrc(ord.itemImage)} class="order-thumb" alt="" />
						<div>
							<div
								style="font-weight: 700; font-size: 16px; color: var(--ink); text-transform: capitalize;"
							>
								{ord.itemName}
							</div>
							<div style="font-size: 12px; color: var(--muted); margin-top: 2px;">
								{ord.variant && ord.variant !== 'Default'
									? `${ord.variant}, quantity ${ord.quantity}`
									: `Quantity ${ord.quantity}`}
							</div>
							<div
								style="font-size: 12.5px; font-weight: 600; margin-top: 2px; display: flex; align-items: center; gap: 4px;"
							>
								<img src="/images/paw-print-icon.png" class="paw-icon" alt="" />
								<span>{ord.totalPaws} paws</span>
							</div>
						</div>
					</div>
					<div class="order-details">
						{#if ord.itemKind === 'grant'}
							<div style="font-weight: 600; color: var(--ink); margin-bottom: 2px;">HCB grant</div>
							{#if ord.trackingNumber}
								<div style="overflow-wrap: anywhere;">
									Grant link:
									{#if isLink(ord.trackingNumber)}
										<!-- eslint-disable svelte/no-navigation-without-resolve -- external grant link -->
										<a
											href={ord.trackingNumber}
											class="ext"
											target="_blank"
											rel="noopener noreferrer"
										>
											{ord.trackingNumber}
										</a>
										<!-- eslint-enable svelte/no-navigation-without-resolve -->
									{:else}
										{ord.trackingNumber}
									{/if}
								</div>
							{:else if ord.status === 'pending'}
								<div>You'll get the grant link here and on Slack once it's fulfilled.</div>
							{/if}
						{:else}
							<div style="font-weight: 600; color: var(--ink); margin-bottom: 2px;">Ships to</div>
							<div style="white-space: pre-line;">{ord.address}</div>
						{/if}
						{#if ord.trackingNumber && ord.itemKind !== 'grant'}
							<div
								style="color: var(--ink); font-weight: 600; margin-top: 4px; overflow-wrap: anywhere;"
							>
								Tracking:
								{#if isLink(ord.trackingNumber)}
									<!-- eslint-disable svelte/no-navigation-without-resolve -- external tracking/grant link -->
									<a
										href={ord.trackingNumber}
										class="ext"
										target="_blank"
										rel="noopener noreferrer"
									>
										{ord.trackingNumber}
									</a>
									<!-- eslint-enable svelte/no-navigation-without-resolve -->
								{:else}
									{ord.trackingNumber}
								{/if}
							</div>
						{/if}
						{#if ord.fulfilmentNote}
							<div style="margin-top: 4px;">Note: {ord.fulfilmentNote}</div>
						{/if}
						{#if ord.status === 'cancelled'}
							<div style="color: var(--danger); margin-top: 4px;">
								{ord.cancelledBy === 'admin'
									? 'Cancelled by an organizer, paws refunded'
									: 'You cancelled this order, paws refunded'}
							</div>
						{/if}
					</div>
					<div style="display: flex; flex-direction: column; align-items: flex-end; gap: 8px;">
						<span class="fulfil-status-badge {ord.status}">
							{ord.status === 'shipped' ? 'fulfilled' : ord.status}
						</span>
						<span style="font-size: 11px; color: var(--grey);">{formatDate(ord.createdAt)}</span>
						{#if ord.status === 'pending'}
							<form method="POST" action="?/cancel" use:enhance={cancelOrder}>
								<input type="hidden" name="id" value={ord.id} />
								<button
									type="submit"
									class="btn btn-secondary"
									style="font-size: 12px; padding: 4px 10px; color: var(--danger); border-color: var(--danger);"
								>
									Cancel order
								</button>
							</form>
						{/if}
					</div>
				</article>
			{/each}
		</div>
	{/if}
</div>

<style>
	.ext {
		color: inherit;
	}
	.order-card {
		background-color: var(--paper);
		border: 2px solid var(--ink);
		border-radius: 15px;
		box-shadow: 0 4px 0 rgba(var(--shadow-rgb), 0.12);
		padding: 14px 16px;
		/* Fixed middle column, so "Ships to" and "HCB grant" line up on every card. */
		display: grid;
		grid-template-columns: minmax(0, 1fr) 280px 120px;
		align-items: center;
		gap: 16px;
	}
	.order-details {
		font-size: 12px;
		color: var(--text-3c);
		line-height: 1.4;
	}
	@media (max-width: 640px) {
		.order-card {
			grid-template-columns: minmax(0, 1fr) auto;
		}
		.order-details {
			grid-column: 1 / -1;
			grid-row: 2;
		}
	}
	.order-thumb {
		width: 54px;
		height: 54px;
		border-radius: 12px;
		border: 2px solid var(--ink);
		object-fit: contain;
		background: var(--surface-white);
		flex-shrink: 0;
	}
	.form-message {
		font-size: 13px;
		font-weight: 600;
		color: var(--ink);
	}
	.form-message.bad {
		color: var(--danger);
	}
</style>
