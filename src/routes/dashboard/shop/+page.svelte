<script lang="ts">
	import { applyAction, enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import Modal from '#lib/components/Modal.svelte';
	import type { ShopItemView } from '#lib/types.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	import { textOr } from '#lib/forms.ts';
	const viewer = $derived(data.viewer);
	const paws = $derived(viewer.paws);

	/** Old catalog entries store paths like `images/catears.jpg`; serve them from the site root. */
	const imgSrc = (src: string) =>
		!src
			? '/images/catears.jpg'
			: /^(https?:)?\/\//.test(src) || src.startsWith('/')
				? src
				: `/${src}`;

	let open = $state(false);
	let item = $state<ShopItemView | null>(null);
	let variant = $state('');
	let quantity = $state(1);
	let address = $state('');
	let notes = $state('');
	let busy = $state(false);
	let message = $state<{ ok: boolean; text: string } | null>(null);
	/** Shown above the grid after a successful order (the popup closes). */
	let notice = $state<string | null>(null);

	const total = $derived(item ? item.price * quantity : 0);
	const needed = $derived(Math.max(0, total - paws));
	const stockLeft = $derived(item?.stock ?? null);
	const canOrder = $derived(
		!!item && item.inStock && needed === 0 && !viewer.eligibilityProblem && !busy
	);

	function openItem(it: ShopItemView) {
		item = it;
		variant = it.variants[0] ?? 'Default';
		quantity = 1;
		address = viewer.shippingAddress;
		notes = '';
		message = null;
		open = true;
	}

	function adjustQty(delta: number) {
		const max = Math.min(10, stockLeft ?? 10);
		quantity = Math.max(1, Math.min(Math.max(1, max), quantity + delta));
	}

	function submitOrder({ cancel }: { cancel: () => void }) {
		if (!address.trim()) {
			message = {
				ok: false,
				text: 'Please add a shipping address so our fulfilment team can send your gear!'
			};
			cancel();
			return;
		}
		busy = true;
		message = null;
		return async ({ result }: { result: Parameters<typeof applyAction>[0] }) => {
			busy = false;
			if (result.type === 'success') {
				const name = textOr(result.data?.itemName, item?.name ?? 'your prize');
				await invalidateAll();
				open = false;
				notice = `Order placed! Our fulfilment team has received your order for ${name}. Track it on the Orders tab.`;
			} else if (result.type === 'failure') {
				const details = result.data?.details as { required?: number; current?: number } | undefined;
				let text = textOr(result.data?.message, 'Order failed. Please try again.');
				if (details?.required !== undefined && details.current !== undefined)
					text += ` (costs ${details.required}, you have ${details.current})`;
				message = { ok: false, text };
				await invalidateAll();
			} else {
				await applyAction(result);
			}
		};
	}
</script>

<section style="width: 100%;">
	<div class="shop-header-row">
		<div>
			<h2 class="shop-header-title">The Rewards Shop</h2>
			<p class="shop-header-subtitle">
				You made stuff, now get the goods. The costume is NOT gonna fund itself.
			</p>
		</div>
		<div class="shop-balance-pill">
			<img src="/images/paw-print-icon.png" class="shop-balance-icon" alt="" />
			<span>Balance: <strong>{paws}</strong> paws</span>
		</div>
	</div>

	{#if viewer.eligibilityProblem}
		<div class="banner bad" role="status">
			<strong>Ordering is unavailable right now:</strong>
			{viewer.eligibilityProblem}
		</div>
	{/if}
	{#if notice}
		<div class="banner good" role="status">
			<span>{notice}</span>
			<span style="display: flex; gap: 8px; align-items: center;">
				<a href={resolve('/dashboard/orders')} class="btn btn-secondary small">
					View Orders &rarr;
				</a>
				<button type="button" class="dismiss" aria-label="Dismiss" onclick={() => (notice = null)}>
					&times;
				</button>
			</span>
		</div>
	{/if}

	<div class="shop-grid">
		{#each data.items as it (it.id)}
			{@const short = Math.max(0, it.price - paws)}
			<button type="button" class="shop-card" onclick={() => openItem(it)}>
				<img src="/images/shop-item-card.png" class="shop-card-frame" alt="" />
				<span class="shop-card-window">
					<img src={imgSrc(it.image)} class="shop-card-thumb" alt={it.name} />
				</span>
				<span class="shop-card-body">
					<span>
						<span class="shop-card-title">{it.name}</span>
						<span class="shop-card-cost">
							<img src="/images/paw-print-icon.png" class="paw-icon" alt="" />
							{it.price} paws (~{it.hours} hrs)
						</span>
					</span>
					{#if !it.inStock}
						<span class="shop-card-btn insufficient">Sold out</span>
					{:else if short === 0}
						<span class="shop-card-btn available">
							Buy (<img src="/images/paw-print-icon.png" class="paw-icon" alt="" />
							{it.price})
						</span>
					{:else}
						<span class="shop-card-btn insufficient">
							You need <img src="/images/paw-print-icon.png" class="paw-icon" alt="" />
							{short} more
						</span>
					{/if}
				</span>
			</button>
		{:else}
			<div class="empty">
				<p style="font-size: 16px; font-weight: 700; color: #211d1b; margin: 0 0 6px;">
					The shop is being stocked!
				</p>
				<p style="font-size: 13px; color: #7a6e66; margin: 0;">
					Check back soon for prizes you can claim with your paws.
				</p>
			</div>
		{/each}
	</div>
</section>

<Modal {open} onclose={() => (open = false)} windowClass="shop-modal-window" title={undefined}>
	{#if item}
		<form method="POST" action="?/order" use:enhance={submitOrder}>
			<input type="hidden" name="itemId" value={item.id} />
			<input type="hidden" name="quantity" value={quantity} />
			<div class="shop-modal-grid">
				<div class="shop-modal-left">
					<div class="shop-modal-img-box">
						<img src={imgSrc(item.image)} alt={item.name} />
					</div>
					<h3 class="shop-modal-title">{item.name}</h3>
					{#if item.description}<p class="shop-modal-desc">{item.description}</p>{/if}
					<div class="shop-modal-price-tag">
						<img src="/images/paw-print-icon.png" class="paw-icon" alt="" />
						{item.price} paws (~{item.hours} hours)
					</div>
					{#if stockLeft !== null && item.inStock}
						<div style="font-size: 11.5px; color: #7a6e66;">Only {stockLeft} left!</div>
					{/if}
				</div>
				<div class="shop-modal-right">
					<div class="shop-option-row">
						<label class="shop-option-label" for="shop-variant">
							<svg
								class="shop-field-icon"
								viewBox="0 0 24 24"
								width="16"
								height="16"
								fill="none"
								stroke="currentColor"
								stroke-width="2.2"
								stroke-linecap="round"
								stroke-linejoin="round"
								aria-hidden="true"
							>
								<path
									d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"
								/>
								<circle cx="13.5" cy="6.5" r=".5" fill="currentColor" />
								<circle cx="17.5" cy="10.5" r=".5" fill="currentColor" />
								<circle cx="8.5" cy="7.5" r=".5" fill="currentColor" />
								<circle cx="6.5" cy="12.5" r=".5" fill="currentColor" />
							</svg>
							Colour / Variant
						</label>
						<select
							id="shop-variant"
							name="variant"
							class="shop-option-select"
							bind:value={variant}
						>
							{#each item.variants as v (v)}<option value={v}>{v}</option>{/each}
						</select>
					</div>

					<div class="shop-option-row">
						<span class="shop-option-label" id="shop-qty-label">
							<svg
								class="shop-field-icon"
								viewBox="0 0 24 24"
								width="16"
								height="16"
								fill="none"
								stroke="currentColor"
								stroke-width="2.2"
								stroke-linecap="round"
								stroke-linejoin="round"
								aria-hidden="true"
							>
								<path d="m7.5 4.27 9 5.15" />
								<path
									d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"
								/>
								<path d="m3.3 7 8.7 5 8.7-5" />
								<path d="M12 22V12" />
							</svg>
							Quantity
						</span>
						<div class="shop-qty-wrap" role="group" aria-labelledby="shop-qty-label">
							<button
								type="button"
								class="shop-qty-btn"
								aria-label="Decrease quantity"
								onclick={() => adjustQty(-1)}
							>
								−
							</button>
							<span class="shop-qty-val" aria-live="polite">{quantity}</span>
							<button
								type="button"
								class="shop-qty-btn"
								aria-label="Increase quantity"
								onclick={() => adjustQty(1)}
							>
								+
							</button>
						</div>
					</div>

					<div class="shop-option-row">
						<label class="shop-option-label" for="shop-address">
							<svg
								class="shop-field-icon"
								viewBox="0 0 24 24"
								width="16"
								height="16"
								fill="none"
								stroke="currentColor"
								stroke-width="2.2"
								stroke-linecap="round"
								stroke-linejoin="round"
								aria-hidden="true"
							>
								<path
									d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"
								/>
								<circle cx="12" cy="10" r="3" />
							</svg>
							Shipping Address
						</label>
						<textarea
							id="shop-address"
							name="address"
							class="shop-option-textarea"
							maxlength="300"
							placeholder="Full street address, city, state/province, postal code, country"
							bind:value={address}></textarea>
						<a
							href={resolve('/dashboard/shop?settings=1')}
							onclick={() => (open = false)}
							style="font-size: 11px; color: #8c6b4e; text-decoration: underline; margin-top: 2px;"
						>
							{viewer.shippingAddress
								? 'Change your saved address'
								: 'Save an address to your account'}
						</a>
					</div>

					<div class="shop-option-row" style="border-bottom: none;">
						<label class="shop-option-label" for="shop-notes">
							<svg
								class="shop-field-icon"
								viewBox="0 0 24 24"
								width="16"
								height="16"
								fill="none"
								stroke="currentColor"
								stroke-width="2.2"
								stroke-linecap="round"
								stroke-linejoin="round"
								aria-hidden="true"
							>
								<path d="M13.4 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7.4" />
								<path d="M2 6h4" />
								<path d="M2 10h4" />
								<path d="M2 14h4" />
								<path d="M2 18h4" />
								<path
									d="M21.378 5.626a1 1 0 1 0-3.004-3.004l-5.01 5.012a2 2 0 0 0-.506.854l-.837 2.87a.5.5 0 0 0 .62.62l2.87-.837a2 2 0 0 0 .854-.506z"
								/>
							</svg>
							Order notes
						</label>
						<textarea
							id="shop-notes"
							name="notes"
							class="shop-option-textarea"
							maxlength="500"
							placeholder="important information, customization requests, or haikus for our fulfillment team"
							bind:value={notes}></textarea>
					</div>

					<div>
						{#if viewer.eligibilityProblem}
							<button type="button" class="shop-order-btn-large disabled" disabled>
								Ordering unavailable
							</button>
							<div class="form-message bad">{viewer.eligibilityProblem}</div>
						{:else if !item.inStock}
							<button type="button" class="shop-order-btn-large disabled" disabled>Sold out</button>
						{:else if needed > 0}
							<button type="button" class="shop-order-btn-large disabled" disabled>
								<span>
									You need <img src="/images/paw-print-icon.png" class="paw-icon" alt="" />
									{needed} more
								</span>
							</button>
						{:else}
							<button
								type="submit"
								class="shop-order-btn-large"
								class:active={canOrder}
								class:disabled={!canOrder}
								disabled={!canOrder}
							>
								{#if busy}
									Submitting order...
								{:else}
									<span>
										Place Order (<img
											src="/images/paw-print-icon.png"
											class="paw-icon"
											alt=""
										/>{total}) &rarr;
									</span>
								{/if}
							</button>
						{/if}
						<div style="font-size: 11.5px; color: #7a6e66; text-align: center; margin-top: 6px;">
							Your balance: <img src="/images/paw-print-icon.png" class="paw-icon" alt="" />
							{paws} paws
						</div>
						{#if message}
							<div class="form-message" class:bad={!message.ok} role="alert">{message.text}</div>
						{/if}
					</div>
				</div>
			</div>
		</form>
	{/if}
</Modal>

<style>
	.shop-card {
		display: block;
		border: none;
		background: none;
		padding: 0;
		font: inherit;
		text-align: inherit;
	}
	.shop-card-title,
	.shop-card-cost {
		display: block;
	}
	.empty {
		text-align: center;
		color: #888;
		padding: 36px 16px;
		grid-column: 1 / -1;
		background: #fffaf2;
		border: 2px dashed #cca98b;
		border-radius: 16px;
	}
	.banner {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 10px;
		flex-wrap: wrap;
		font-size: 13px;
		border-radius: 12px;
		padding: 10px 14px;
		margin-bottom: 12px;
	}
	.banner.bad {
		display: block;
		color: #a33;
		background: #fff0f0;
		border: 2px dashed #e0a0a0;
	}
	.banner.good {
		color: #1e592f;
		background: #eaf8ee;
		border: 2px dashed #3c824c;
		font-weight: 600;
	}
	.dismiss {
		border: none;
		background: none;
		font-size: 18px;
		cursor: pointer;
		color: inherit;
	}
	.small {
		font-size: 11.5px;
		padding: 4px 8px;
		text-decoration: none;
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
