<script lang="ts">
	import { applyAction, enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import Modal from '#lib/components/Modal.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	import { textOr } from '#lib/forms.ts';
	type Item = (typeof data.items)[number];

	const imgSrc = (src: string) =>
		!src
			? '/images/catears.jpg'
			: /^(https?:)?\/\//.test(src) || src.startsWith('/')
				? src
				: `/${src}`;

	let open = $state(false);
	let editing = $state<Item | null>(null);
	let busy = $state(false);
	let message = $state<{ ok: boolean; text: string } | null>(null);
	let pageMessage = $state<{ ok: boolean; text: string } | null>(null);

	function openItem(item: Item | null) {
		editing = item;
		message = null;
		open = true;
	}

	function handled(after: () => void) {
		busy = true;
		message = null;
		pageMessage = null;
		return async ({ result }: { result: Parameters<typeof applyAction>[0] }) => {
			busy = false;
			if (result.type === 'success') {
				await invalidateAll();
				after();
			} else if (result.type === 'failure') {
				const text = textOr(result.data?.message, 'Something went wrong.');
				if (open) message = { ok: false, text };
				else pageMessage = { ok: false, text };
			} else {
				await applyAction(result);
			}
		};
	}

	// --- filters ---
	const isAvailable = (item: Item) => item.inStock && (item.stock === null || item.stock > 0);

	let statusFilter = $state<'all' | 'in' | 'out'>('all');
	let kindFilter = $state<'all' | 'shipment' | 'grant'>('all');
	let sort = $state<'number' | 'price-asc' | 'price-desc' | 'name' | 'stock'>('number');
	let search = $state('');

	const filtered = $derived.by(() => {
		const q = search.trim().toLowerCase();
		const rows = data.items.filter((item) => {
			if (statusFilter === 'in' && !isAvailable(item)) return false;
			if (statusFilter === 'out' && isAvailable(item)) return false;
			if (kindFilter !== 'all' && item.kind !== kindFilter) return false;
			if (!q) return true;
			return [`#${item.number}`, item.name, item.description, ...item.variants]
				.join(' ')
				.toLowerCase()
				.includes(q);
		});
		switch (sort) {
			case 'price-asc':
				return rows.toSorted((a, b) => a.price - b.price);
			case 'price-desc':
				return rows.toSorted((a, b) => b.price - a.price);
			case 'name':
				return rows.toSorted((a, b) => a.name.localeCompare(b.name));
			case 'stock': {
				// Sold out first, then fewest left; unlimited stock goes last.
				const left = (item: Item) => (isAvailable(item) ? (item.stock ?? Infinity) : 0);
				return rows.toSorted((a, b) => left(a) - left(b) || a.number.localeCompare(b.number));
			}
			default:
				return rows;
		}
	});

	const counts = $derived({
		all: data.items.length,
		in: data.items.filter(isAvailable).length,
		out: data.items.filter((i) => !isAvailable(i)).length
	});

	const filtering = $derived(
		statusFilter !== 'all' || kindFilter !== 'all' || search.trim() !== ''
	);

	function clearFilters() {
		statusFilter = 'all';
		kindFilter = 'all';
		search = '';
	}

	function confirmRemove({ cancel }: { cancel: () => void }) {
		if (!confirm('Are you sure you want to remove this reward from the catalog?')) {
			cancel();
			return;
		}
		return handled(() => (pageMessage = { ok: true, text: 'Item removed from the shop.' }));
	}
</script>

<div style="display: flex; flex-direction: column; gap: 12px; width: 100%;">
	<div
		style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;"
	>
		<div>
			<h2 class="pane-heading">Shop items</h2>
		</div>
		<button type="button" class="btn btn-primary" onclick={() => openItem(null)}>
			Add an item
		</button>
	</div>

	{#if pageMessage}
		<div class="form-message" class:bad={!pageMessage.ok} role="status">{pageMessage.text}</div>
	{/if}

	{#if data.items.length}
		<div class="filters">
			<div class="filter-pills" role="group" aria-label="Filter by status">
				{#each [['all', 'All'], ['in', 'In stock'], ['out', 'Sold out']] as const as [value, text] (value)}
					<button
						type="button"
						class="btn btn-secondary pill"
						class:on={statusFilter === value}
						aria-pressed={statusFilter === value}
						onclick={() => (statusFilter = value)}
					>
						{text} ({counts[value]})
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
					<span class="sr-only">Sort</span>
					<select class="form-control" bind:value={sort}>
						<option value="number">Item number</option>
						<option value="price-asc">Cheapest first</option>
						<option value="price-desc">Priciest first</option>
						<option value="name">Name A–Z</option>
						<option value="stock">Fewest left first</option>
					</select>
				</label>
			</div>
			<label class="search">
				<span class="sr-only">Search items</span>
				<input
					type="search"
					class="form-control"
					placeholder="Search name, description, variant, #…"
					bind:value={search}
				/>
			</label>
		</div>

		{#if filtering}
			<p class="filter-summary">
				Showing {filtered.length} of {data.items.length}
				{data.items.length === 1 ? 'item' : 'items'}.
				<button type="button" class="link-btn" onclick={clearFilters}>Clear filters</button>
			</p>
		{/if}
	{/if}

	<div class="people-table-wrap">
		<table class="people-table">
			<thead>
				<tr>
					<th>Item</th>
					<th>Type</th>
					<th>Price</th>
					<th>Hours needed</th>
					<th>Variants</th>
					<th>Status</th>
					<th>Actions</th>
				</tr>
			</thead>
			<tbody>
				{#each filtered as item (item.id)}
					{@const available = isAvailable(item)}
					<tr>
						<td>
							<div style="display: flex; align-items: center; gap: 10px;">
								<img src={imgSrc(item.image)} class="thumb" alt="" />
								<div>
									<div style="font-weight: 700; text-transform: capitalize;">{item.name}</div>
									<div style="font-size: 11px; color: var(--muted);">Item #{item.number}</div>
								</div>
							</div>
						</td>
						<td>
							<span class="kind {item.kind}">{item.kind === 'grant' ? 'Grant' : 'Shipment'}</span>
						</td>
						<td style="font-weight: 700; color: var(--ink); white-space: nowrap;">
							<img
								src="/images/paw-print-icon.png"
								class="paw-icon"
								alt=""
								style="width: 14px; height: 14px; vertical-align: -2px; margin-right: 2px;"
							/>
							{item.price} paws
						</td>
						<td>{item.hours}h</td>
						<td style="font-size: 12px; color: var(--grey-2); max-width: 180px;">
							{item.variants.length ? item.variants.join(', ') : 'Default'}
						</td>
						<td>
							<span class="status-pill {available ? 'in-stock' : 'rejected'}">
								{available ? 'In stock' : 'Sold out'}
							</span>
							{#if item.stock !== null}
								<div style="font-size: 11px; color: var(--muted); margin-top: 3px;">
									{item.stock} left
								</div>
							{/if}
						</td>
						<td>
							<div style="display: flex; gap: 6px;">
								<button
									type="button"
									class="btn btn-secondary small"
									onclick={() => openItem(item)}
									aria-label="Edit {item.name}"
								>
									Edit
								</button>
								<form method="POST" action="?/remove" use:enhance={confirmRemove}>
									<input type="hidden" name="id" value={item.id} />
									<button
										type="submit"
										class="btn btn-secondary small"
										style="color: var(--danger);"
										aria-label="Remove {item.name}"
										title="Remove from shop"
									>
										<svg
											width="12"
											height="12"
											viewBox="0 0 24 24"
											fill="none"
											stroke="currentColor"
											stroke-width="2.5"
											stroke-linecap="round"
											stroke-linejoin="round"
											style="vertical-align: -1px;"
											aria-hidden="true"
										>
											<path d="M18 6 6 18" /><path d="m6 6 12 12" />
										</svg>
									</button>
								</form>
							</div>
						</td>
					</tr>
				{:else}
					<tr>
						<td colspan="7" style="text-align: center; color: var(--grey); padding: 24px;">
							{data.items.length ? 'No items match these filters.' : 'No shop items in catalog.'}
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
</div>

<Modal {open} onclose={() => (open = false)} title={editing ? 'Edit Shop Item' : 'Add Reward Item'}>
	<form
		id="shop-item-form"
		method="POST"
		action={editing ? '?/update' : '?/create'}
		use:enhance={() =>
			handled(() => {
				open = false;
				pageMessage = { ok: true, text: editing ? 'Item saved.' : 'Item added to the shop.' };
			})}
	>
		{#if editing}<input type="hidden" name="id" value={editing.id} />{/if}
		<fieldset disabled={busy} style="border: none; padding: 0; margin: 0;">
			<div class="form-group">
				<label for="si-name">Item name</label>
				<input
					id="si-name"
					name="name"
					class="form-control"
					placeholder="e.g. Cat Ears"
					required
					maxlength="100"
					value={editing?.name ?? ''}
				/>
			</div>
			<div class="form-group">
				<label for="si-kind">Type</label>
				<select id="si-kind" name="kind" class="form-control" required value={editing?.kind ?? ''}>
					<option value="" disabled>Pick one</option>
					<option value="shipment">Shipment: posted to the maker's address</option>
					<option value="grant">Grant: sent as an HCB grant link</option>
				</select>
				<div style="font-size: 11.5px; color: var(--muted); margin-top: 3px;">
					Decides what the fulfilment page asks for and which Slack message the maker gets. Orders
					already placed keep the type they were placed with.
				</div>
			</div>
			<div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px;">
				<div class="form-group">
					<label for="si-price">Price in paws</label>
					<input
						id="si-price"
						name="price"
						type="number"
						class="form-control"
						min="1"
						required
						value={editing?.price ?? 2}
					/>
				</div>
				<div class="form-group">
					<span style="font-size: 12px; font-weight: 700; color: var(--text-2);">Hours</span>
					<span style="font-size: 12px; color: light-dark(#6b625c, #bdb4ad);">
						Worked out from the price: 5 paws = 1 hour.
					</span>
				</div>
			</div>
			<div class="form-group">
				<label for="si-image">Image URL or local path</label>
				<input
					id="si-image"
					name="image"
					class="form-control"
					placeholder="/images/catears.jpg"
					maxlength="2000"
					value={editing ? editing.image : '/images/catears.jpg'}
				/>
			</div>
			<div class="form-group">
				<label for="si-variants">
					Variants (comma separated; add "= paws" for a variant with its own price, like "Pi 500+ =
					200")
				</label>
				<input
					id="si-variants"
					name="variants"
					class="form-control"
					placeholder="Pink &amp; Black, White &amp; Pink, All Black"
					value={editing ? editing.variants.join(', ') : 'Default'}
				/>
			</div>
			<div class="form-group">
				<label for="si-desc">Description</label>
				<textarea
					id="si-desc"
					name="description"
					class="form-control"
					rows="2"
					maxlength="1000"
					placeholder="Item description">{editing?.description ?? ''}</textarea
				>
			</div>
			<div class="form-group">
				<label for="si-stock">Stock count</label>
				<input
					id="si-stock"
					name="stock"
					type="number"
					class="form-control"
					min="0"
					placeholder="Unlimited"
					value={editing?.stock ?? ''}
				/>
				<div style="font-size: 11.5px; color: var(--muted); margin-top: 3px;">
					Leave blank for unlimited. Goes down with each order and back up when one is cancelled.
				</div>
			</div>
			<div style="display: flex; align-items: center; gap: 8px;">
				<input
					type="checkbox"
					id="si-instock"
					name="inStock"
					checked={editing?.inStock ?? true}
					style="width: 18px; height: 18px;"
				/>
				<label for="si-instock" style="font-weight: 700; cursor: pointer;">
					Available in Shop (In Stock)
				</label>
			</div>
		</fieldset>
		{#if message}
			<div class="form-message" class:bad={!message.ok} role="alert">{message.text}</div>
		{/if}
	</form>
	{#snippet footer()}
		<button type="button" class="btn btn-secondary" onclick={() => (open = false)}>Cancel</button>
		<button type="submit" form="shop-item-form" class="btn btn-primary" disabled={busy}>
			{busy ? 'Saving…' : 'Save item'}
		</button>
	{/snippet}
</Modal>

<style>
	.thumb {
		width: 36px;
		height: 36px;
		border-radius: 8px;
		border: 1.5px solid var(--ink);
		object-fit: contain;
		background: var(--surface-white);
		flex-shrink: 0;
	}
	.status-pill.in-stock {
		border-color: var(--ok);
		color: var(--ok);
	}
	.kind {
		display: inline-flex;
		align-items: center;
		box-sizing: border-box;
		min-height: 19px;
		text-box: trim-both cap alphabetic;
		font-size: 11px;
		font-weight: 700;
		padding: 0 8px;
		border-radius: 999px;
		color: var(--text-3b);
		border: 1.5px solid currentColor;
		white-space: nowrap;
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
	.small {
		font-size: 11px;
		padding: 4px 8px;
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
