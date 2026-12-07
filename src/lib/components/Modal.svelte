<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		open,
		onclose,
		title,
		maxWidth,
		windowClass = 'modal-window',
		children,
		footer
	}: {
		open: boolean;
		onclose: () => void;
		title?: string;
		maxWidth?: string;
		windowClass?: string;
		children: Snippet;
		footer?: Snippet;
	} = $props();

	/**
	 * Popups live inside the dashboard card, which uses CSS containment; that would trap a
	 * fixed-position backdrop inside the card. Move the element to <body> instead.
	 */
	function portal(node: HTMLElement) {
		document.body.appendChild(node);
		return { destroy: () => node.remove() };
	}

	function onkeydown(event: KeyboardEvent) {
		if (open && event.key === 'Escape') onclose();
	}
</script>

<svelte:window {onkeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="modal-backdrop" class:active={open} class:open onclick={onclose} use:portal>
	<div
		class={windowClass}
		role="dialog"
		aria-modal="true"
		aria-label={title}
		tabindex="-1"
		style:max-width={maxWidth}
		onclick={(e) => e.stopPropagation()}
	>
		<button type="button" class="modal-close-btn" aria-label="Close" onclick={onclose}>
			&times;
		</button>
		{#if title}<h3 class="modal-title">{title}</h3>{/if}
		{#if open}
			<div class="modal-body-scroll">{@render children()}</div>
			{#if footer}<div class="modal-footer" style="justify-content: space-between;">
					{@render footer()}
				</div>{/if}
		{/if}
	</div>
</div>
