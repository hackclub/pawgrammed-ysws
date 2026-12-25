<script lang="ts">
	import { theme } from '#lib/theme.svelte.ts';
	import type { ThemeChoice } from '#lib/theme.ts';

	const OPTIONS: { value: ThemeChoice; label: string }[] = [
		{ value: 'auto', label: 'Auto' },
		{ value: 'system', label: 'System' },
		{ value: 'light', label: 'Light' },
		{ value: 'dark', label: 'Dark' }
	];
</script>

<div class="theme-picker" role="radiogroup" aria-label="Theme">
	{#each OPTIONS as opt (opt.value)}
		<button
			type="button"
			role="radio"
			aria-checked={theme.choice === opt.value}
			class:on={theme.choice === opt.value}
			onclick={() => theme.set(opt.value)}
		>
			{opt.label}
		</button>
	{/each}
</div>

<style>
	.theme-picker {
		display: inline-flex;
		gap: 2px;
		padding: 3px;
		border: 2px solid var(--ink);
		border-radius: 999px;
		background: var(--fill);
	}
	button {
		border: 0;
		border-radius: 999px;
		padding: 5px 14px;
		background: transparent;
		color: var(--text-2);
		font: inherit;
		font-size: 13px;
		font-weight: 600;
		cursor: pointer;
		transition:
			background-color 0.15s ease,
			color 0.15s ease;
	}
	button:hover {
		color: var(--ink);
	}
	button.on {
		background: var(--ink);
		color: var(--paper);
	}
	button:focus-visible {
		outline: 3px solid var(--accent);
		outline-offset: 1px;
	}
</style>
