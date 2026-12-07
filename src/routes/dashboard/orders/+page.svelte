<script lang="ts">
	import { applyAction, enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	import { textOr } from '#lib/forms.ts';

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
	<div
		style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;"
	>
		<div>
			<h2 class="pane-heading">Your Orders</h2>
			<p style="font-size: 13px; color: #6a5e56; margin: 2px 0 0;">
				Track the custom gear and prizes you've claimed with your paws.
			</p>
		</div>
		<button type="button" class="btn btn-secondary" onclick={refresh} disabled={refreshing}>
			↻ {refreshing ? 'Refreshing…' : 'Refresh'}
		</button>
	</div>

	{#if message}
		<div class="form-message" class:bad={!message.ok} role="status">{message.text}</div>
	{/if}

	{#if data.orders.length === 0}
		<div class="placeholder-card" style="padding: 40px 20px;">
			<h3 style="font-size: 18px; margin: 0 0 4px; color: #211d1b;">No Orders yet!</h3>
			<p style="font-size: 13px; color: #7a6e66; margin: 0 0 14px;">
				You haven't ordered any custom gear yet. Ship projects, earn paws, and visit the Shop!
			</p>
			<a href={resolve('/dashboard/shop')} class="btn btn-primary" style="text-decoration: none;">
				Browse Shop &rarr;
			</a>
		</div>
	{:else}
		<div style="display: flex; flex-direction: column; gap: 12px;">
			{#each data.orders as ord (ord.id)}
				<article class="order-card">
					<div style="display: flex; align-items: center; gap: 14px; min-width: 220px;">
						<img src={imgSrc(ord.itemImage)} class="order-thumb" alt="" />
						<div>
							<div
								style="font-weight: 700; font-size: 16px; color: #211d1b; text-transform: capitalize;"
							>
								{ord.itemName}
							</div>
							<div style="font-size: 12px; color: #7a6e66; margin-top: 2px;">
								<span>Variant: <strong>{ord.variant || 'Default'}</strong></span>
								<span style="margin: 0 6px;">&bull;</span>
								<span>Qty: <strong>{ord.quantity}</strong></span>
							</div>
							<div
								style="font-size: 12px; color: #ff8c37; font-weight: 700; margin-top: 2px; display: flex; align-items: center; gap: 4px;"
							>
								<img src="/images/paw-print-icon.png" class="paw-icon" alt="" />
								<span>{ord.totalPaws} paws</span>
							</div>
						</div>
					</div>
					<div style="font-size: 12px; color: #6a5e56; max-width: 260px; line-height: 1.4;">
						<div style="font-weight: 600; color: #211d1b; margin-bottom: 2px;">
							Shipping Address:
						</div>
						<div style="white-space: pre-line;">{ord.address}</div>
						{#if ord.trackingNumber}
							<div style="color: #1e7e34; font-weight: 700; margin-top: 4px;">
								Tracking: {ord.trackingNumber}
							</div>
						{/if}
						{#if ord.status === 'cancelled'}
							<div style="color: #a33; margin-top: 4px;">
								{ord.cancelledBy === 'admin'
									? 'Cancelled by an organizer'
									: 'You cancelled this order'}
								&middot; paws refunded
							</div>
						{/if}
					</div>
					<div style="display: flex; flex-direction: column; align-items: flex-end; gap: 8px;">
						<span class="fulfil-status-badge {ord.status}">{ord.status}</span>
						<span style="font-size: 11px; color: #888;">{formatDate(ord.createdAt)}</span>
						{#if ord.status === 'pending'}
							<form method="POST" action="?/cancel" use:enhance={cancelOrder}>
								<input type="hidden" name="id" value={ord.id} />
								<button
									type="submit"
									class="btn btn-secondary"
									style="font-size: 11px; padding: 4px 10px; color: #a33; border-color: #d88;"
								>
									Cancel Order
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
	.order-card {
		background-color: #fffaf2;
		border: 2px solid #211d1b;
		border-radius: 16px;
		padding: 14px 16px;
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 16px;
		flex-wrap: wrap;
	}
	.order-thumb {
		width: 54px;
		height: 54px;
		border-radius: 12px;
		border: 2px solid #211d1b;
		object-fit: contain;
		background: #fff;
		flex-shrink: 0;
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
