<script lang="ts">
	import '#lib/styles/theme.css';
	import { onMount } from 'svelte';
	import { afterNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { pageShown, visibilityChanged } from '#lib/analytics.ts';
	import { theme } from '#lib/theme.svelte.ts';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	// Our own visit counts (admin Event info page). Runs on first load and every page change.
	afterNavigate(() => pageShown(page.route.id, page.url.pathname));

	onMount(() => theme.start());
</script>

<svelte:head>
	<link rel="icon" href="/images/paw-prize.png" />
	<meta property="og:site_name" content="Tailon" />
	<meta property="og:type" content="website" />
	<meta property="og:title" content="TAILON" />
	<meta
		property="og:description"
		content="Ship animal themed projects. Get animal themed prizes. A Hack Club You Ship, We Ship program."
	/>
	<meta property="og:url" content="https://tailon.hackclub.com/" />
	<meta property="og:image" content="https://tailon.hackclub.com/images/og-image.png" />
	<meta property="og:image:width" content="1200" />
	<meta property="og:image:height" content="630" />
	<meta
		property="og:image:alt"
		content="Tailon: ship animal themed projects, get animal themed prizes."
	/>
	<meta name="twitter:card" content="summary_large_image" />
	<meta name="twitter:image" content="https://tailon.hackclub.com/images/og-image.png" />
</svelte:head>

<svelte:document onvisibilitychange={visibilityChanged} />

{@render children()}
