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
	<title>{page.status} - TAILON</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="error-page">
	<div class="error-content">
		<img src="/images/rex-studious.png" alt="" class="rex-img" />
		<h1 class="error-text">{heading}</h1>
		<p class="error-detail">
			{notFound ? "There's no page here." : `${page.status} · ${detail}`}
		</p>
		<!-- /dashboard sends anyone who isn't logged in on to the landing page. -->
		<a href={resolve('/dashboard')} class="error-home" data-sveltekit-reload>Back to Home</a>
	</div>
</div>

<style>
	@font-face {
		font-family: 'main';
		src: url('/main.ttf') format('truetype');
	}

	@font-face {
		font-family: 'Fredoka';
		font-weight: 400;
		src: url('/fredoka-regular.ttf') format('truetype');
	}

	@font-face {
		font-family: 'Fredoka';
		font-weight: 600;
		src: url('/fredoka-semibold.ttf') format('truetype');
	}

	.error-page {
		position: fixed;
		inset: 0;
		overflow: auto;
		background-color: var(--page-alt);
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		padding: 24px;
		color: var(--ink);
		text-align: center;
		box-sizing: border-box;
		z-index: 1;
	}

	.error-content {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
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
		color: var(--ink);
	}

	.error-home {
		margin-top: 22px;
		padding: 10px 22px;
		border: 2px solid var(--ink);
		border-radius: 10px;
		background: var(--ink);
		color: var(--paper);
		font-family: 'Fredoka', sans-serif;
		font-size: 16px;
		font-weight: 600;
		text-decoration: none;
		box-shadow: 0 4px 0 rgba(var(--shadow-rgb), 0.15);
	}

	.error-home:hover {
		background: var(--text-1);
	}

	.error-home:focus-visible {
		outline: 3px solid var(--accent);
		outline-offset: 3px;
	}

	.error-detail {
		margin: 10px 0 0;
		font-family: 'Fredoka', sans-serif;
		font-size: 16px;
		color: var(--text-3c);
	}
</style>
