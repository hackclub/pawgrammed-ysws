<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';

	// Styles are scoped here on purpose, not imported from #lib/styles/error.css: the root error
	// page is loaded with every page, so its global body rules would leak into the whole app.

	const notFound = $derived(page.status === 404);
	const heading = $derived(notFound ? "This doesn't look right" : 'Something went wrong');
	// 404 messages are just "Not Found"; for other errors show what the server said, if anything.
	const detail = $derived(
		page.error?.message && page.error.message !== 'Internal Error'
			? page.error.message
			: 'Please try again in a moment.'
	);
</script>

<svelte:head>
	<title>{page.status} - PAWGRAMMED</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="error-page">
	<a href={resolve('/')} class="error-content" data-sveltekit-reload>
		<img src="/images/rex-studious.png" alt="Rex studious" class="rex-img" />
		<h1 class="error-text">{heading}</h1>
		{#if !notFound}
			<p class="error-detail">{page.status} · {detail}</p>
		{/if}
	</a>
</div>

<style>
	@font-face {
		font-family: 'main';
		src: url('/main.ttf') format('truetype');
	}

	.error-page {
		position: fixed;
		inset: 0;
		overflow: auto;
		background-color: #fff8ee;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		padding: 24px;
		color: #211d1b;
		text-align: center;
		box-sizing: border-box;
		z-index: 1;
	}

	.error-content {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		text-decoration: none;
		color: inherit;
	}

	.rex-img {
		width: 100%;
		max-width: 280px;
		height: auto;
		object-fit: contain;
		user-select: none;
	}

	.error-text {
		font-family: 'main', cursive, sans-serif;
		font-size: clamp(28px, 4.5vw, 42px);
		font-weight: normal;
		letter-spacing: 0.5px;
		margin: 24px 0 0;
		color: #211d1b;
	}

	.error-detail {
		margin: 10px 0 0;
		font-family: 'Fredoka', sans-serif;
		font-size: 16px;
		color: #6a5e56;
	}
</style>
