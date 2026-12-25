<script lang="ts">
	import type { HTMLButtonAttributes } from 'svelte/elements';
	import { theme } from '#lib/theme.svelte.ts';

	// round: a floating button on its own. plain: just the icon, for the dashboard's profile pill.
	// The icon and label follow <html data-theme> in CSS rather than component state: the server
	// can't know the theme, but the inline script in app.html has set it before the first paint.
	let {
		variant = 'round',
		class: className = '',
		onclick,
		...rest
	}: { variant?: 'round' | 'plain' } & HTMLButtonAttributes = $props();
</script>

<button
	{...rest}
	type="button"
	class="theme-toggle {variant} {className}"
	onclick={(e) => {
		theme.toggle();
		onclick?.(e);
	}}
	aria-label="Dark mode"
	aria-pressed={theme.current === 'dark'}
	title="Dark mode"
>
	<svg class="theme-icon" viewBox="0 0 24 24" aria-hidden="true">
		<g class="sun">
			<circle cx="12" cy="12" r="4.2" fill="currentColor" />
			<g stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
				<path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2" />
				<path d="M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />
			</g>
		</g>
		<path
			class="moon"
			d="M20.2 14.6A8.4 8.4 0 0 1 9.4 3.8a8.4 8.4 0 1 0 10.8 10.8Z"
			fill="currentColor"
		/>
	</svg>
</button>

<style>
	.theme-toggle {
		display: inline-grid;
		place-items: center;
		padding: 0;
		color: var(--ink);
		cursor: pointer;
	}
	.round {
		width: 42px;
		height: 42px;
		border: 2px solid var(--ink);
		border-radius: 50%;
		background: var(--paper);
		box-shadow: 0 3px 0 rgba(var(--shadow-rgb), 0.15);
		transition:
			transform 0.15s ease,
			box-shadow 0.15s ease;
	}
	.round:hover {
		transform: translateY(-1px);
		box-shadow: 0 4px 0 rgba(var(--shadow-rgb), 0.18);
	}
	.round:active {
		transform: translateY(2px);
		box-shadow: 0 1px 0 rgba(var(--shadow-rgb), 0.15);
	}
	/* Sized like the gear next to it (.settings-btn in dashboard.css). */
	.plain {
		width: 32px;
		height: 32px;
		border: none;
		border-radius: 8px;
		background: transparent;
		transition: background-color 0.15s ease;
	}
	.plain:hover {
		background: rgba(var(--ink-rgb), 0.08);
	}
	.theme-toggle:focus-visible {
		outline: 3px solid var(--accent);
		outline-offset: 2px;
	}
	.theme-icon {
		width: 20px;
		height: 20px;
		overflow: visible;
	}
	/* The sun in light mode, the moon in dark mode. They swap with a little spin. */
	.sun,
	.moon {
		transform-origin: 12px 12px;
		transition:
			transform 0.45s cubic-bezier(0.3, 1.4, 0.5, 1),
			opacity 0.25s ease;
	}
	.moon {
		opacity: 0;
		transform: rotate(-70deg) scale(0.5);
	}
	:global(:root[data-theme='dark']) .sun {
		opacity: 0;
		transform: rotate(90deg) scale(0.5);
	}
	:global(:root[data-theme='dark']) .moon {
		opacity: 1;
		transform: none;
	}
	@media (prefers-reduced-motion: reduce) {
		.theme-toggle,
		.sun,
		.moon {
			transition: none;
		}
	}
</style>
