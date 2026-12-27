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
	let notes = $state('');
	let busy = $state(false);
	let message = $state<{ ok: boolean; text: string } | null>(null);
	/** Shown above the grid after a successful order (the popup closes). */
	let notice = $state<string | null>(null);

	// Search and filters, all in the page: the catalog is small and already loaded.
	type Kind = 'all' | 'shipment' | 'grant';
	type Sort = 'featured' | 'cheapest' | 'priciest' | 'name';
	const KINDS: { value: Kind; label: string }[] = [
		{ value: 'all', label: 'All' },
		{ value: 'shipment', label: 'Shipped to you' },
		{ value: 'grant', label: 'Grants' }
	];
	let query = $state('');
	let kind = $state<Kind>('all');
	let affordable = $state(false);
	let sort = $state<Sort>('featured');
	const filtering = $derived(query.trim() !== '' || kind !== 'all' || affordable);
	const shown = $derived.by(() => {
		const q = query.trim().toLowerCase();
		const list = data.items.filter(
			(it) =>
				(kind === 'all' || it.kind === kind) &&
				(!affordable || (it.inStock && it.price <= paws)) &&
				(!q || `${it.name} ${it.description}`.toLowerCase().includes(q))
		);
		if (sort === 'cheapest') list.sort((a, b) => a.price - b.price);
		else if (sort === 'priciest') list.sort((a, b) => b.price - a.price);
		else if (sort === 'name') list.sort((a, b) => a.name.localeCompare(b.name));
		return list;
	});
	function clearFilters() {
		query = '';
		kind = 'all';
		affordable = false;
	}

	// Variants can cost different amounts (a Pi 500+ costs more than a Pi 500).
	const variantIndex = $derived(item ? Math.max(0, item.variants.indexOf(variant)) : 0);
	const unitPrice = $derived(item ? (item.variantPrices[variantIndex] ?? item.price) : 0);
	const unitHours = $derived(item ? (item.variantHours[variantIndex] ?? item.hours) : 0);
	// A colour can have its own picture, shown as soon as it is picked.
	const shownImage = $derived(item ? (item.variantImages[variantIndex] ?? item.image) : '');
	const total = $derived(unitPrice * quantity);
	const needed = $derived(Math.max(0, total - paws));
	const stockLeft = $derived(item?.stock ?? null);
	// Read-only mode pauses orders too; its own banner at the top of the page already says so,
	// so the shop's notices below stay hidden then.
	const readOnly = $derived(data.event.readOnly);
	const shopOpen = $derived(data.event.features.shop && !readOnly);
	const canOrder = $derived(
		!!item && item.inStock && needed === 0 && !viewer.eligibilityProblem && shopOpen && !busy
	);

	/** True when the item's variants don't all cost the same, so the card shows "from". */
	function fromPrice(it: ShopItemView) {
		return it.variantPrices.some((p) => p !== it.variantPrices[0]);
	}

	function openItem(it: ShopItemView) {
		item = it;
		variant = it.variants[0] ?? 'Default';
		quantity = 1;
		notes = '';
		message = null;
		open = true;
	}

	function adjustQty(delta: number) {
		const max = Math.min(10, stockLeft ?? 10);
		quantity = Math.max(1, Math.min(Math.max(1, max), quantity + delta));
	}

	function submitOrder({ cancel }: { cancel: () => void }) {
		if (!viewer.shippingAddress) {
			message = {
				ok: false,
				text: 'Add a shipping address to your Hack Club account (auth.hackclub.com), then log in again.'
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
	<div class="shop-toolbar">
		<div class="shop-filters">
			<input
				type="search"
				class="form-control shop-search"
				placeholder="Search prizes"
				aria-label="Search prizes"
				bind:value={query}
			/>
			<div class="kind-group" role="group" aria-label="Prize type">
				{#each KINDS as k (k.value)}
					<button
						type="button"
						class="kind-btn"
						aria-pressed={kind === k.value}
						onclick={() => (kind = k.value)}
					>
						{k.label}
					</button>
				{/each}
			</div>
			<label class="afford">
				<input type="checkbox" bind:checked={affordable} />
				I can afford it
			</label>
			<select class="form-control shop-sort" aria-label="Sort prizes" bind:value={sort}>
				<option value="featured">Featured</option>
				<option value="cheapest">Cheapest first</option>
				<option value="priciest">Priciest first</option>
				<option value="name">A to Z</option>
			</select>
		</div>
		<div class="paws-card" role="status" aria-label="Your paws: {paws}">
			<img src="/images/paw-print-icon.png" alt="" class="paws-card-icon" />
			<span class="paws-card-count">{paws}</span>
			<span class="paws-card-label">{paws === 1 ? 'paw' : 'paws'} to spend</span>
		</div>
	</div>

	{#if readOnly}
		<!-- Said once, by the read-only banner. -->
	{:else if !shopOpen}
		<div class="banner" role="status">
			The shop is closed for orders right now. Your paws stay safe until it reopens.
		</div>
	{:else if viewer.eligibilityProblem}
		<div class="banner bad" role="status">
			<strong>Ordering is unavailable right now:</strong>
			{viewer.eligibilityProblem}
		</div>
	{/if}
	{#if notice}
		<div class="banner good" role="status">
			<span>{notice}</span>
			<span style="display: flex; gap: 8px; align-items: center;">
				<a href={resolve('/dashboard/orders')} class="btn btn-secondary small">See your orders</a>
				<button type="button" class="dismiss" aria-label="Dismiss" onclick={() => (notice = null)}>
					&times;
				</button>
			</span>
		</div>
	{/if}

	<div class="shop-grid">
		{#each shown as it (it.id)}
			{@const short = Math.max(0, it.price - paws)}
			<button type="button" class="shop-card" onclick={() => openItem(it)}>
				<span class="shop-card-frame" aria-hidden="true"></span>
				<span class="shop-card-window">
					<img src={imgSrc(it.image)} class="shop-card-thumb" alt={it.name} />
				</span>
				<span class="shop-card-body">
					<span>
						<span class="shop-card-title">{it.name}</span>
						<span class="shop-card-cost">
							<img src="/images/paw-print-icon.png" class="paw-icon" alt="" />
							{fromPrice(it) ? 'from ' : ''}{it.price} paws (~{it.hours} hrs)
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
			{#if data.items.length}
				<div class="empty-state">
					<h3>no prizes match</h3>
					<p>
						{affordable && !query.trim() && kind === 'all'
							? "Nothing's within reach yet. Ship a project and your paws add up."
							: 'Try another search or fewer filters.'}
					</p>
					{#if filtering}
						<button type="button" class="btn btn-secondary" onclick={clearFilters}>
							Clear filters
						</button>
					{/if}
				</div>
			{:else}
				<div class="empty-state">
					<img src="/images/prizes-thingy.png" alt="" style="width: clamp(180px, 20cqw, 280px);" />
					<h3>shelves are still empty</h3>
					<p>
						Prizes go up here soon. Your paws never expire, so keep shipping and come back with a
						full pocket.
					</p>
					<a href={resolve('/dashboard/projects')} class="btn btn-primary">Your projects</a>
				</div>
			{/if}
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
						<img
							src={imgSrc(shownImage)}
							alt="{item.name}{item.variants.length > 1 ? ` (${variant})` : ''}"
						/>
					</div>
					<h3 class="shop-modal-title">{item.name}</h3>
					{#if item.description}<p class="shop-modal-desc">{item.description}</p>{/if}
					<div class="shop-modal-price-tag">
						<img src="/images/paw-print-icon.png" class="paw-icon" alt="" />
						{unitPrice} paws (~{unitHours} hours)
					</div>
					{#if stockLeft !== null && item.inStock}
						<div style="font-size: 11.5px; color: var(--muted);">Only {stockLeft} left!</div>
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
							{#each item.variants as v, i (v)}<option value={v}>
									{v}{fromPrice(item) ? ` (${item.variantPrices[i]} paws)` : ''}
								</option>{/each}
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
						<span class="shop-option-label" id="shop-address-label">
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
						</span>
						<div id="shop-address" class="shop-option-textarea shop-address-readonly">
							{viewer.shippingAddress || 'No address on your Hack Club account yet.'}
						</div>
						<p class="shop-address-help">
							From your Hack Club account. To ship somewhere else, update your address in
							<a href="https://auth.hackclub.com/" target="_blank" rel="noopener">
								Hack Club Auth
							</a>, then log in to Tailon again.
						</p>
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
									Placing order…
								{:else}
									<span>
										Place Order (<img
											src="/images/paw-print-icon.png"
											class="paw-icon"
											alt=""
										/>{total})
									</span>
								{/if}
							</button>
						{/if}
						<div
							style="font-size: 11.5px; color: var(--muted); text-align: center; margin-top: 6px;"
						>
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
	.shop-toolbar {
		display: flex;
		align-items: center;
		gap: 14px;
		margin-bottom: 14px;
	}
	.shop-filters {
		flex: 1;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}
	.shop-search {
		flex: 1 1 180px;
		min-width: 0;
		max-width: 280px;
	}
	.kind-group {
		display: inline-flex;
		border: 2px solid var(--ink);
		border-radius: 10px;
		overflow: hidden;
	}
	.kind-btn {
		border: none;
		background: var(--surface);
		color: var(--ink);
		font:
			600 12.5px 'Fredoka',
			sans-serif;
		padding: 7px 11px;
		cursor: pointer;
	}
	.kind-btn + .kind-btn {
		border-left: 2px solid var(--ink);
	}
	.kind-btn[aria-pressed='true'] {
		background: var(--ink);
		color: var(--paper);
	}
	.kind-btn:focus-visible {
		outline: none;
		box-shadow: inset 0 0 0 3px rgba(255, 140, 55, 0.6);
	}
	.afford {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font:
			600 12.5px 'Fredoka',
			sans-serif;
		color: var(--ink);
		cursor: pointer;
	}
	.afford input {
		accent-color: var(--ink);
		width: 15px;
		height: 15px;
	}
	.shop-sort {
		padding-right: 8px;
	}
	/* The balance: a small tag on the right. */
	.paws-card {
		flex-shrink: 0;
		display: grid;
		grid-template-columns: auto auto;
		align-items: center;
		column-gap: 8px;
		padding: 8px 14px 8px 12px;
		background: light-dark(#d9b893, #7a5f45);
		border: 2px solid var(--ink);
		border-radius: 12px;
		box-shadow: 0 3px 0 var(--ink);
		color: var(--ink);
	}
	.paws-card-icon {
		grid-row: span 2;
		width: 26px;
		height: 26px;
	}
	.paws-card-count {
		font-family: 'main', cursive, sans-serif;
		font-size: 24px;
		line-height: 1;
	}
	.paws-card-label {
		font:
			600 11.5px 'Fredoka',
			sans-serif;
		color: light-dark(#4f3d31, #d8c3b1);
	}
	@media (max-width: 760px) {
		.shop-toolbar {
			flex-direction: column-reverse;
			align-items: stretch;
		}
		.paws-card {
			align-self: flex-end;
		}
		.shop-search {
			max-width: none;
			flex-basis: 100%;
		}
	}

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
		color: var(--danger);
		background: var(--paper);
		border: 2px solid var(--danger);
	}
	.banner.good {
		color: var(--ink);
		background: var(--paper);
		border: 2px solid var(--ink);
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
		font-size: 13px;
		font-weight: 600;
		color: var(--ink);
	}
	.form-message.bad {
		color: var(--danger);
	}
</style>
