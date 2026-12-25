<script lang="ts">
	import '#lib/styles/dashboard.css';
	import { enhance } from '$app/forms';
	import { goto, invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import Modal from '#lib/components/Modal.svelte';
	import ThemePicker from '#lib/components/ThemePicker.svelte';
	import ThemeToggle from '#lib/components/ThemeToggle.svelte';
	import { resolve } from '$app/paths';
	import type { ResolvedPathname } from '$app/types';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();
	const viewer = $derived(data.viewer);

	type NavItem = { href: ResolvedPathname; label: string; heading: string; icon: string };
	const makerNav: NavItem[] = [
		{ href: resolve('/dashboard'), label: 'Home', heading: 'Home', icon: 'home' },
		{
			href: resolve('/dashboard/projects'),
			label: 'Projects',
			heading: 'Projects',
			icon: 'projects'
		},
		{ href: resolve('/dashboard/explore'), label: 'Explore', heading: 'Explore', icon: 'explore' },
		{ href: resolve('/dashboard/shop'), label: 'Shop', heading: 'Shop', icon: 'shop' },
		{ href: resolve('/dashboard/orders'), label: 'Orders', heading: 'Orders', icon: 'orders' }
	];
	const adminNav: NavItem[] = [
		{
			href: resolve('/dashboard/admin/submissions'),
			label: 'Submissions',
			heading: 'Submissions',
			icon: 'submissions'
		},
		{
			href: resolve('/dashboard/admin/event'),
			label: 'Event controls',
			heading: 'Event controls',
			icon: 'event'
		},
		{
			href: resolve('/dashboard/admin/info'),
			label: 'Event info',
			heading: 'Event info',
			icon: 'info'
		},
		{
			href: resolve('/dashboard/admin/unified'),
			label: 'Unified',
			heading: 'Unified',
			icon: 'unified'
		},
		{
			href: resolve('/dashboard/admin/shop'),
			label: 'Shop items',
			heading: 'Shop items',
			icon: 'shop-items'
		},
		{
			href: resolve('/dashboard/admin/fulfilment'),
			label: 'Fulfilment',
			heading: 'Fulfilment',
			icon: 'fulfilment'
		},
		{ href: resolve('/dashboard/admin/paws'), label: 'Paws', heading: 'Paws ledger', icon: 'paws' },
		{ href: resolve('/dashboard/admin/people'), label: 'People', heading: 'People', icon: 'people' }
	];

	const path = $derived(page.url.pathname);
	// Admin pages are work screens full of tables: they get the whole page, not the board.
	const adminPage = $derived(path === '/dashboard/admin' || path.startsWith('/dashboard/admin/'));
	const isActive = (href: string) =>
		href === '/dashboard' ? path === '/dashboard' : path === href || path.startsWith(`${href}/`);
	const heading = $derived(
		[...makerNav, ...adminNav].filter((n) => isActive(n.href)).at(-1)?.heading ?? 'Home'
	);

	// Labels for the icon-only sidebar (same query as the rail rules in dashboard.css). Drawn
	// outside the sidebar so it can scroll on short windows without clipping them.
	const RAIL_QUERY = '(min-width: 821px) and (max-aspect-ratio: 17 / 10)';
	let railTip = $state<{ label: string; x: number; y: number } | null>(null);
	function showRailTip(e: Event) {
		if (adminPage || !matchMedia(RAIL_QUERY).matches) return;
		const a = e.currentTarget as HTMLElement;
		const r = a.getBoundingClientRect();
		railTip = { label: a.dataset.label ?? '', x: r.right + 14, y: r.top + r.height / 2 };
	}
	const hideRailTip = () => (railTip = null);

	// Settings popup: opened from the profile pill, or with ?settings=1 (old links used #settings).
	let settingsOpen = $state(false);
	$effect(() => {
		if (page.url.searchParams.get('settings') === '1') settingsOpen = true;
	});
	function closeSettings() {
		settingsOpen = false;
		if (page.url.searchParams.has('settings')) {
			const url = new URL(page.url.href);
			url.searchParams.delete('settings');
			// Same page, only the query string changes, so there is nothing to resolve.
			// eslint-disable-next-line svelte/no-navigation-without-resolve
			void goto(url, { replace: true, shallow: true });
		}
	}

	const HACKATIME_MESSAGES: Record<string, string> = {
		connected: 'Hackatime is connected.',
		account_already_linked:
			'That Hackatime account is already connected to another Tailon account. Each Hackatime account can only be used by one person.',
		different_account:
			"That's a different Hackatime account from the one your shipped projects were tracked on. Connect the original one, or ask an organiser in #tailon-help to reset your Hackatime link.",
		hackatime_banned: 'Hackatime has flagged this account, so it can not be connected.',
		profile_unavailable: 'Could not read your Hackatime profile. Please try connecting again.',
		token_exchange_failed: 'Hackatime did not accept the connection. Please try again.',
		invalid_state: 'That connection link expired. Please try connecting again.',
		denied: 'Hackatime connection was cancelled.',
		not_configured: 'Hackatime connections are not set up yet.'
	};
	const hackatimeNotice = $derived.by(() => {
		const ok = page.url.searchParams.get('hackatime');
		const err = page.url.searchParams.get('hackatime_error');
		if (ok) return { ok: true, text: HACKATIME_MESSAGES[ok] ?? 'Hackatime updated.' };
		if (err)
			return { ok: false, text: HACKATIME_MESSAGES[err] ?? 'Hackatime could not be connected.' };
		return null;
	});

	const verification = $derived.by(() => {
		if (viewer.hackatime.banned) return { label: 'Flagged on Hackatime', tone: 'bad' };
		if (
			viewer.verificationStatus === 'verified_but_over_18' ||
			(viewer.verificationStatus === 'verified' && !viewer.yswsEligible)
		)
			return { label: 'Not eligible (over 18)', tone: 'bad' };
		if (viewer.yswsEligible) return { label: 'Verified', tone: 'good' };
		if (viewer.verificationStatus === 'pending')
			return { label: 'Verification pending', tone: 'wait' };
		return { label: 'Needs verification', tone: 'bad' };
	});
</script>

<svelte:head>
	<title>{heading} · Tailon</title>
	<meta name="robots" content="noindex" />
</svelte:head>

{#snippet icon(name: string)}
	{#if name === 'home'}
		<img src="/images/dash-icons/home-icon.png" class="nav-icon" alt="" />
	{:else if name === 'projects'}
		<img src="/images/dash-icons/projects-icon.png" class="nav-icon" alt="" />
	{:else if name === 'explore'}
		<img src="/images/dash-icons/explore-icon.png" class="nav-icon" alt="" />
	{:else if name === 'shop'}
		<img src="/images/dash-icons/shop-icon.png" class="nav-icon" alt="" />
	{:else if name === 'paws'}
		<img src="/images/paw-print-icon.png" class="nav-icon" alt="" />
	{:else if name === 'people'}
		<img src="/images/dash-icons/people-icon.png" class="nav-icon" alt="" />
	{:else if name === 'orders'}
		<svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true">
			<path
				d="M8 8V6.5a4 4 0 0 1 8 0V8"
				fill="none"
				stroke="currentColor"
				stroke-width="2.2"
				stroke-linecap="round"
			/>
			<path d="M4.6 8h14.8l-1 12.2A2 2 0 0 1 16.4 22H7.6a2 2 0 0 1-2-1.8Z" fill="currentColor" />
		</svg>
	{:else if name === 'shop-items'}
		<svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true">
			<path
				d="M2.5 4.3v6.2c0 .5.2 1 .6 1.4l8.9 8.9a2 2 0 0 0 2.8 0l6.2-6.2a2 2 0 0 0 0-2.8L12.1 3a2 2 0 0 0-1.4-.6H4.4a1.9 1.9 0 0 0-1.9 1.9Z"
				fill="currentColor"
			/>
			<circle cx="7.5" cy="7.5" r="1.8" fill="var(--nav-icon-cutout, var(--paper))" />
		</svg>
	{:else if name === 'submissions'}
		<svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true">
			<path
				d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"
				fill="currentColor"
			/>
			<rect width="8" height="4" x="8" y="2" rx="1" fill="var(--nav-icon-cutout, var(--paper))" />
			<path
				d="m9 14 2 2 4-4"
				fill="none"
				stroke="var(--nav-icon-cutout, var(--paper))"
				stroke-width="2.2"
				stroke-linecap="round"
				stroke-linejoin="round"
			/>
		</svg>
	{:else if name === 'event'}
		<svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true">
			<rect width="18" height="18" x="3" y="4" rx="3" fill="currentColor" />
			<path
				d="M8 2v3M16 2v3"
				stroke="var(--nav-icon-cutout, var(--paper))"
				stroke-width="2"
				stroke-linecap="round"
			/>
			<path d="M3 9.5h18" stroke="var(--nav-icon-cutout, var(--paper))" stroke-width="1.8" />
			<path
				d="M21.29 14.7a2.43 2.43 0 0 0-2.65-.52c-.3.12-.57.3-.8.53l-.34.34-.35-.34a2.43 2.43 0 0 0-2.65-.53c-.3.12-.56.3-.79.53-.95.94-1 2.53.2 3.74L17.5 21l3.6-3.55c1.2-1.21 1.14-2.8.19-3.75z"
				fill="var(--nav-icon-cutout, var(--paper))"
			/>
		</svg>
	{:else if name === 'info'}
		<svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true">
			<rect width="18" height="18" x="3" y="3" rx="3" fill="currentColor" />
			<path
				d="M8 16.5v-4M12 16.5v-9M16 16.5v-6"
				stroke="var(--nav-icon-cutout, var(--paper))"
				stroke-width="2.2"
				stroke-linecap="round"
			/>
		</svg>
	{:else if name === 'unified'}
		<svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true">
			<rect width="18" height="18" x="3" y="3" rx="3" fill="currentColor" />
			<path d="M3 9h18" stroke="var(--nav-icon-cutout, var(--paper))" stroke-width="2" />
			<path d="M9 21V9" stroke="var(--nav-icon-cutout, var(--paper))" stroke-width="2" />
		</svg>
	{:else if name === 'fulfilment'}
		<svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true">
			<path
				d="M21 10V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l2-1.14"
				fill="currentColor"
			/>
			<path
				d="m7.5 4.27 9 5.15"
				stroke="var(--nav-icon-cutout, var(--paper))"
				stroke-width="1.8"
				stroke-linecap="round"
			/>
			<polyline
				points="3.29 7 12 12 20.71 7"
				fill="none"
				stroke="var(--nav-icon-cutout, var(--paper))"
				stroke-width="1.8"
				stroke-linecap="round"
				stroke-linejoin="round"
			/>
			<line
				x1="12"
				y1="12"
				x2="12"
				y2="22"
				stroke="var(--nav-icon-cutout, var(--paper))"
				stroke-width="1.8"
				stroke-linecap="round"
			/>
			<circle
				cx="17.5"
				cy="17"
				r="4.5"
				fill="currentColor"
				stroke="var(--nav-icon-cutout, var(--paper))"
				stroke-width="1.2"
			/>
			<path
				d="m15.5 17 1.5 1.5 3-3"
				fill="none"
				stroke="var(--nav-icon-cutout, var(--paper))"
				stroke-width="1.8"
				stroke-linecap="round"
				stroke-linejoin="round"
			/>
		</svg>
	{/if}
{/snippet}

<div class="dashboard-viewport" class:admin-mode={adminPage}>
	<aside class="dashboard-sidebar">
		<nav class="sidebar-nav" aria-label="Dashboard" onscroll={hideRailTip}>
			{#each makerNav as item (item.href)}
				<a
					class="nav-item"
					class:active={isActive(item.href)}
					href={item.href}
					data-label={item.label}
					onmouseenter={showRailTip}
					onmouseleave={hideRailTip}
					onfocus={showRailTip}
					onblur={hideRailTip}
					onclick={hideRailTip}
					aria-current={isActive(item.href) ? 'page' : undefined}
				>
					{@render icon(item.icon)}<span class="nav-label">{item.label}</span>
				</a>
			{/each}
			{#if viewer.isAdmin}
				<div class="admin-nav-group">
					<div class="sidebar-section-label">Admin</div>
					{#each adminNav as item (item.href)}
						<a
							class="nav-item"
							class:active={isActive(item.href)}
							href={item.href}
							data-label={item.label}
							onmouseenter={showRailTip}
							onmouseleave={hideRailTip}
							onfocus={showRailTip}
							onblur={hideRailTip}
							onclick={hideRailTip}
							aria-current={isActive(item.href) ? 'page' : undefined}
						>
							{@render icon(item.icon)}<span class="nav-label">{item.label}</span>
						</a>
					{/each}
				</div>
			{/if}
		</nav>

		<!-- The whole pill opens settings (.user-pill-open stretches over it); the theme toggle
		     sits above that so it can be clicked on its own. -->
		<div class="user-profile-pill">
			<button
				type="button"
				class="user-pill-open"
				onclick={() => (settingsOpen = true)}
				aria-label="Open account settings"
			>
				<img src={viewer.avatarUrl} class="user-pill-avatar" alt="" />
				<span class="user-pill-info">
					<span class="user-pill-name">{viewer.nickname || viewer.name}</span>
					<span class="user-pill-currency">
						<img src="/images/paw-print-icon.png" alt="" />
						<span>{viewer.paws}</span> paws
					</span>
				</span>
			</button>
			<ThemeToggle variant="plain" class="user-pill-theme" />
			<span class="settings-btn" aria-hidden="true">
				<img src="/images/dash-icons/gear-icon.png" alt="" />
			</span>
		</div>
	</aside>

	<div class="dashboard-stage">
		{#if !adminPage}
			<div class="dashboard-frame" aria-hidden="true"></div>
			<div class="dashboard-arms" aria-hidden="true"></div>
			<div class="dash-heading-card">
				<div class="dash-heading-card-bg" aria-hidden="true"></div>
				<span class="dash-heading-card-label">{heading}</span>
			</div>
			{#if path === '/dashboard'}
				<img src="/images/rex-studious.png" class="home-fox" alt="" aria-hidden="true" />
			{/if}
		{/if}

		<main class="dashboard-card">
			{#if viewer.hackatime.banned}
				<div class="warn-box" role="alert">
					<span>
						Your Hackatime account has been flagged, so you can't ship projects or order prizes
						here.
						<a href="https://fraud.hackclub.com" target="_blank" rel="noopener">
							Learn more at fraud.hackclub.com
						</a>
					</span>
				</div>
			{:else if data.event.readOnly && !adminPage}
				<!-- Makers only: admins keep working in read-only mode and switch it on Event controls. -->
				<div class="notice-banner" role="status">
					Tailon is read-only for now. You can look around, but projects, the shop and orders are
					paused.{#if data.event.announcement}&nbsp;{data.event.announcement}{/if}
				</div>
			{:else if data.event.announcement}
				<div class="notice-banner">{data.event.announcement}</div>
			{/if}
			{#if hackatimeNotice}
				<div class={hackatimeNotice.ok ? 'notice-banner' : 'warn-box'} role="status">
					{hackatimeNotice.text}
				</div>
			{/if}
			<section class="tab-pane active">
				{@render children()}
			</section>
		</main>
	</div>
</div>

{#if railTip}
	<div class="rail-tip" role="tooltip" style:left="{railTip.x}px" style:top="{railTip.y}px">
		{railTip.label}
	</div>
{/if}

<Modal open={settingsOpen} onclose={closeSettings} title="Your account">
	<div class="acct-head">
		<img src={viewer.avatarUrl} class="acct-avatar" alt="" />
		<div style="flex: 1; min-width: 0;">
			<div class="acct-name">{viewer.name}</div>
			<div class="acct-email">{viewer.email}</div>
			<div class="acct-chips">
				{#if viewer.isAdmin}<span class="tag-chip">Admin</span>{/if}
				{#if viewer.slackHandle}
					<span class="tag-chip">@{viewer.slackHandle.replace(/^@/, '')}</span>
				{/if}
				<span class="tag-chip" class:bad={verification.tone === 'bad'}>{verification.label}</span>
			</div>
		</div>
	</div>

	{#if viewer.eligibilityProblem && !(viewer.hackatime.expired && !viewer.hackatime.banned)}
		<p class="warn-box">{viewer.eligibilityProblem}</p>
	{/if}

	<div class="form-group">
		<span class="form-label">Email</span>
		<div class="acct-readonly">{viewer.email}</div>
	</div>

	<div class="form-group">
		<span class="form-label">Shipping address</span>
		<div class="acct-readonly" style="white-space: pre-line;">
			{viewer.shippingAddress || 'No address on your Hack Club account yet.'}
		</div>
	</div>

	<p class="acct-help">
		Your email and address come from Hack Club Auth, and prizes ship to that address. To change
		either, update it at
		<a href="https://auth.hackclub.com/" target="_blank" rel="noopener">auth.hackclub.com</a>, then
		log in here again.
	</p>

	<div class="form-group">
		<span class="form-label">Appearance</span>
		<div class="acct-theme">
			<ThemePicker />
			<span class="acct-email">Auto is dark from 6pm to 8am. System follows your device.</span>
		</div>
	</div>

	<div class="form-group">
		<span class="form-label">Hackatime</span>
		<div class="acct-box">
			{#if viewer.hackatime.connected}
				<div>
					<div style="font-weight: 600;">Connected</div>
					<div class="acct-email">
						{Math.round(viewer.hackatime.hours)}h tracked since {data.event.startDate}
					</div>
				</div>
				<form
					method="POST"
					action="/dashboard/hackatime?/disconnect"
					use:enhance={() => async () => {
						await invalidateAll();
					}}
				>
					<button class="btn btn-secondary btn-small" type="submit">Disconnect</button>
				</form>
			{:else if viewer.hackatime.expired}
				<div>
					<div style="font-weight: 600;">Your Hackatime login expired</div>
					<div class="acct-email">Reconnect it so we can keep counting your hours.</div>
				</div>
				<a href={resolve('/auth/hackatime')} class="btn btn-primary btn-small">
					Reconnect Hackatime
				</a>
			{:else}
				<div class="acct-email">Not connected yet, so we can't count your hours.</div>
				<a href={resolve('/auth/hackatime')} class="btn btn-primary btn-small">Connect Hackatime</a>
			{/if}
		</div>
	</div>

	{#snippet footer()}
		<span></span>
		<form method="POST" action="/logout">
			<button type="submit" class="btn btn-secondary">Log out</button>
		</form>
	{/snippet}
</Modal>

<style>
	.notice-banner {
		background: var(--fill-warm);
		border: 2px solid var(--ink);
		border-radius: 14px;
		padding: 10px 14px;
		font-size: 13px;
		font-weight: 600;
		color: var(--text-2);
		margin-bottom: 8px;
	}
	.user-profile-pill {
		border: none;
		font: inherit;
		text-align: left;
	}
	.form-label {
		display: block;
		font-size: 13px;
		font-weight: 600;
	}
	.acct-head {
		display: flex;
		align-items: center;
		gap: 12px;
		padding-bottom: 12px;
		border-bottom: 2px solid rgba(var(--ink-rgb), 0.1);
	}
	.acct-avatar {
		width: 52px;
		height: 52px;
		border-radius: 50%;
		border: 2px solid var(--ink);
		object-fit: cover;
		background: var(--paper);
		padding: 2px;
	}
	.acct-name {
		font-weight: 600;
		font-size: 16px;
	}
	.acct-email {
		font-size: 12.5px;
		color: var(--text-3);
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.acct-chips {
		display: flex;
		gap: 6px;
		margin-top: 6px;
		flex-wrap: wrap;
	}
	.acct-readonly {
		background: var(--fill);
		border: 2px solid light-dark(#e3d5c6, #483d35);
		border-radius: 10px;
		padding: 8px 12px;
		font-size: 13px;
		color: var(--text-2);
		line-height: 1.4;
	}
	.acct-help {
		margin: -4px 0 0;
		font-size: 12.5px;
		color: var(--text-3);
		line-height: 1.45;
	}
	.acct-help a {
		color: var(--ink);
		font-weight: 600;
		text-decoration: underline;
	}
	.acct-theme {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 6px 12px;
		margin-top: 4px;
	}
	.acct-box {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		border: 2px solid var(--ink);
		border-radius: 12px;
		padding: 10px 12px;
		font-size: 13px;
	}
</style>
