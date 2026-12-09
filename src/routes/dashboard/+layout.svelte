<script lang="ts">
	import '#lib/styles/dashboard.css';
	import { enhance } from '$app/forms';
	import { goto, invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import Modal from '#lib/components/Modal.svelte';
	import { resolve } from '$app/paths';
	import type { ResolvedPathname } from '$app/types';
	import { textOr } from '#lib/forms.ts';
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
		{ href: resolve('/dashboard/orders'), label: 'Orders', heading: 'Your Orders', icon: 'orders' }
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
			label: 'Event Controls',
			heading: 'Event Controls',
			icon: 'event'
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
			heading: 'Shop Items',
			icon: 'shop'
		},
		{
			href: resolve('/dashboard/admin/fulfilment'),
			label: 'Fulfilment',
			heading: 'Fulfilment',
			icon: 'fulfilment'
		},
		{ href: resolve('/dashboard/admin/paws'), label: 'Paws', heading: 'Paws Ledger', icon: 'paws' },
		{ href: resolve('/dashboard/admin/people'), label: 'People', heading: 'People', icon: 'people' }
	];

	const path = $derived(page.url.pathname);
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
		if (!matchMedia(RAIL_QUERY).matches) return;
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

	let settingsMessage = $state<{ ok: boolean; text: string } | null>(null);

	const HACKATIME_MESSAGES: Record<string, string> = {
		connected: 'Hackatime is connected.',
		account_already_linked:
			'That Hackatime account is already connected to another Pawgrammed account. Each Hackatime account can only be used by one person.',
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
			return { label: 'Verification Pending', tone: 'wait' };
		return { label: 'Needs Verification', tone: 'bad' };
	});
	const tones = {
		good: { bg: '#eaf8ee', fg: '#1e592f' },
		wait: { bg: '#fff4ea', fg: '#8c5200' },
		bad: { bg: '#fff0f0', fg: '#a33' }
	} as const;
</script>

<svelte:head>
	<title>{heading} · Pawgrammed</title>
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
		<svg
			class="nav-icon"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			stroke-width="2"
			stroke-linecap="round"
			stroke-linejoin="round"
			aria-hidden="true"
		>
			<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z" /><path d="M3 6h18" /><path
				d="M16 10a4 4 0 0 1-8 0"
			/>
		</svg>
	{:else if name === 'submissions'}
		<svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true">
			<path
				d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"
				fill="currentColor"
			/>
			<rect width="8" height="4" x="8" y="2" rx="1" fill="var(--nav-icon-cutout, #fff8f0)" />
			<path
				d="m9 14 2 2 4-4"
				fill="none"
				stroke="var(--nav-icon-cutout, #fff8f0)"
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
				stroke="var(--nav-icon-cutout, #fff8f0)"
				stroke-width="2"
				stroke-linecap="round"
			/>
			<path d="M3 9.5h18" stroke="var(--nav-icon-cutout, #fff8f0)" stroke-width="1.8" />
			<path
				d="M21.29 14.7a2.43 2.43 0 0 0-2.65-.52c-.3.12-.57.3-.8.53l-.34.34-.35-.34a2.43 2.43 0 0 0-2.65-.53c-.3.12-.56.3-.79.53-.95.94-1 2.53.2 3.74L17.5 21l3.6-3.55c1.2-1.21 1.14-2.8.19-3.75z"
				fill="var(--nav-icon-cutout, #fff8f0)"
			/>
		</svg>
	{:else if name === 'unified'}
		<svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true">
			<rect width="18" height="18" x="3" y="3" rx="3" fill="currentColor" />
			<path d="M3 9h18" stroke="var(--nav-icon-cutout, #fff8f0)" stroke-width="2" />
			<path d="M9 21V9" stroke="var(--nav-icon-cutout, #fff8f0)" stroke-width="2" />
		</svg>
	{:else if name === 'fulfilment'}
		<svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true">
			<path
				d="M21 10V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l2-1.14"
				fill="currentColor"
			/>
			<path
				d="m7.5 4.27 9 5.15"
				stroke="var(--nav-icon-cutout, #fff8f0)"
				stroke-width="1.8"
				stroke-linecap="round"
			/>
			<polyline
				points="3.29 7 12 12 20.71 7"
				fill="none"
				stroke="var(--nav-icon-cutout, #fff8f0)"
				stroke-width="1.8"
				stroke-linecap="round"
				stroke-linejoin="round"
			/>
			<line
				x1="12"
				y1="12"
				x2="12"
				y2="22"
				stroke="var(--nav-icon-cutout, #fff8f0)"
				stroke-width="1.8"
				stroke-linecap="round"
			/>
			<circle
				cx="17.5"
				cy="17"
				r="4.5"
				fill="currentColor"
				stroke="var(--nav-icon-cutout, #fff8f0)"
				stroke-width="1.2"
			/>
			<path
				d="m15.5 17 1.5 1.5 3-3"
				fill="none"
				stroke="var(--nav-icon-cutout, #fff8f0)"
				stroke-width="1.8"
				stroke-linecap="round"
				stroke-linejoin="round"
			/>
		</svg>
	{/if}
{/snippet}

<div class="dashboard-viewport">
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

		<button
			type="button"
			class="user-profile-pill"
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
			<span class="settings-btn" aria-hidden="true">
				<img src="/images/dash-icons/gear-icon.png" alt="" />
			</span>
		</button>
	</aside>

	<div class="dashboard-stage">
		<img src="/images/final-final-dash.png" class="dashboard-frame" alt="" aria-hidden="true" />
		<div class="dashboard-arms" aria-hidden="true"></div>
		<div class="dash-heading-card">
			<img
				src="/images/dash-heading-card.png"
				class="dash-heading-card-bg"
				alt=""
				aria-hidden="true"
			/>
			<span class="dash-heading-card-label">{heading}</span>
		</div>

		<main class="dashboard-card">
			{#if viewer.hackatime.banned}
				<div class="notice-banner notice-bad" role="alert">
					Your Hackatime account has been flagged, so you can't ship projects or order prizes here.
					<a href="https://fraud.hackclub.com" target="_blank" rel="noopener">
						Learn more at fraud.hackclub.com
					</a>
				</div>
			{:else if data.event.announcement}
				<div class="notice-banner">{data.event.announcement}</div>
			{/if}
			{#if hackatimeNotice}
				<div class="notice-banner" class:notice-bad={!hackatimeNotice.ok} role="status">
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

<Modal open={settingsOpen} onclose={closeSettings} title="Account & Settings">
	<div
		style="display: flex; align-items: center; gap: 12px; padding-bottom: 10px; border-bottom: 2px dashed #cca98b;"
	>
		<img
			src={viewer.avatarUrl}
			style="width: 52px; height: 52px; border-radius: 50%; border: 2px solid #211d1b; object-fit: cover; background: #fff8f0; padding: 2px;"
			alt=""
		/>
		<div style="flex: 1; min-width: 0;">
			<div style="font-weight: 700; font-size: 15px; color: #211d1b;">{viewer.name}</div>
			<div
				style="font-size: 12px; color: #666; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;"
			>
				{viewer.email}
			</div>
			<div style="display: flex; gap: 6px; align-items: center; margin-top: 4px; flex-wrap: wrap;">
				<span class="role-badge" class:admin={viewer.isAdmin} class:maker={!viewer.isAdmin}>
					{viewer.isAdmin ? 'Admin' : 'Maker'}
				</span>
				{#if viewer.slackHandle}
					<span
						style="font-size: 11px; background: #f0e6dc; padding: 2px 8px; border-radius: 8px; color: #5a4e46; font-weight: 600;"
					>
						@{viewer.slackHandle.replace(/^@/, '')}
					</span>
				{/if}
				<span
					style="font-size: 11px; padding: 2px 8px; border-radius: 8px; font-weight: 600;"
					style:background={tones[verification.tone as keyof typeof tones].bg}
					style:color={tones[verification.tone as keyof typeof tones].fg}
				>
					{verification.label}
				</span>
			</div>
		</div>
	</div>

	{#if viewer.eligibilityProblem}
		<div class="notice-banner notice-bad" style="margin-top: 10px;">
			{viewer.eligibilityProblem}
		</div>
	{/if}

	<div class="form-group">
		<label for="inputEmail">Email</label>
		<input
			type="email"
			id="inputEmail"
			class="form-control"
			readonly
			tabindex="-1"
			value={viewer.email}
			style="background: #f7f0e7; border-color: #d8c6b5; color: #5a4e46; cursor: not-allowed;"
		/>
		<div style="font-size: 11.5px; color: #7a6e66; line-height: 1.4; margin-top: 3px;">
			This comes from your Hack Club account. Change it there and it changes here.
			<a
				href="https://auth.hackclub.com/"
				target="_blank"
				rel="noopener"
				style="color: #ec3750; font-weight: 700; text-decoration: underline;"
			>
				open Hack Club account
			</a>
		</div>
	</div>

	<form
		class="form-group"
		style="margin-top: 4px;"
		method="POST"
		action="/dashboard/settings?/address"
		use:enhance={() =>
			async ({ result, update }) => {
				settingsMessage =
					result.type === 'success'
						? { ok: true, text: 'Address saved.' }
						: {
								ok: false,
								text:
									result.type === 'failure'
										? textOr(result.data?.message, 'Could not save.')
										: 'Could not save.'
							};
				await update({ reset: false });
			}}
	>
		<div
			style="background: #fff4ea; border: 2px solid #211d1b; border-radius: 16px; padding: 14px 16px;"
		>
			<div
				style="font-family: 'Fredoka', sans-serif; font-weight: 700; font-size: 11.5px; letter-spacing: 0.8px; text-transform: uppercase; color: #211d1b; margin-bottom: 3px;"
			>
				Where grants go
			</div>
			<div style="font-size: 12px; color: #7a6e66; line-height: 1.35; margin-bottom: 12px;">
				Fill this in once and checkout is one click. Only organizers packing your grant can see it.
			</div>
			<div style="display: flex; flex-direction: column; gap: 10px;">
				{#each [['name', 'Name for the parcel', 'Full name'], ['line1', 'Address', 'street and number'], ['line2', 'Address line 2', 'flat, building, optional']] as [field, label, placeholder] (field)}
					<div>
						<label for="addr-{field}" class="mini-label">{label}</label>
						<input
							id="addr-{field}"
							name={field}
							class="form-control"
							{placeholder}
							value={viewer.address?.[field as 'name'] ?? ''}
							autocomplete="off"
						/>
					</div>
				{/each}
				<div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px;">
					{#each [['city', 'City'], ['state', 'State or province'], ['postalCode', 'Postcode'], ['country', 'Country']] as [field, label] (field)}
						<div>
							<label for="addr-{field}" class="mini-label">{label}</label>
							<input
								id="addr-{field}"
								name={field}
								class="form-control"
								value={viewer.address?.[field as 'city'] ?? ''}
								autocomplete="off"
							/>
						</div>
					{/each}
				</div>
				<div style="margin-top: 4px; display: flex; align-items: center; gap: 10px;">
					<button type="submit" class="btn btn-primary">Save Address</button>
					{#if settingsMessage}<span
							role="status"
							style:color={settingsMessage.ok ? '#1e592f' : '#a33'}
							style="font-size: 12px; font-weight: 600;"
						>
							{settingsMessage.text}
						</span>{/if}
				</div>
			</div>
		</div>
	</form>

	<div class="form-group">
		<span class="form-label">Hackatime</span>
		{#if viewer.hackatime.connected}
			<div
				style="display: flex; background: #fff8f0; border: 2px solid #211d1b; border-radius: 16px; padding: 12px 14px; align-items: center; justify-content: space-between; gap: 8px;"
			>
				<div style="display: flex; align-items: center; gap: 10px;">
					<span
						style="display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; background: #2f8546; color: white; border-radius: 50%; font-size: 13px; font-weight: 700; flex-shrink: 0;"
					>
						&#10003;
					</span>
					<div>
						<div style="font-weight: 700; font-size: 13px; color: #211d1b;">
							Hackatime connected
						</div>
						<div style="font-size: 11.5px; color: #6a5e56;">
							{viewer.hackatime.hours}h tracked since {data.event.startDate}
						</div>
					</div>
				</div>
				<form
					method="POST"
					action="/dashboard/hackatime?/disconnect"
					use:enhance={() => async () => {
						await invalidateAll();
					}}
				>
					<button
						class="btn btn-secondary"
						type="submit"
						style="font-size: 11.5px; padding: 4px 10px; color: #a33;"
					>
						Disconnect
					</button>
				</form>
			</div>
		{:else}
			<div
				style="background: #fffaf2; border: 2px dashed #cca98b; border-radius: 12px; padding: 12px; display: flex; flex-direction: column; gap: 8px;"
			>
				<div style="font-size: 13px; color: #4f4742; line-height: 1.35;">
					Connect Hackatime so Pawgrammed can count your coding hours.
				</div>
				<div>
					<a
						href={resolve('/auth/hackatime')}
						class="btn btn-orange"
						style="font-size: 12px; padding: 6px 14px;"
					>
						Connect Hackatime &rarr;
					</a>
				</div>
			</div>
		{/if}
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
		background: #fff4ea;
		border: 2px solid #211d1b;
		border-radius: 14px;
		padding: 10px 14px;
		font-size: 13px;
		font-weight: 600;
		color: #4f4742;
		margin-bottom: 8px;
	}
	.notice-bad {
		background: #fff0f0;
		color: #a33;
	}
	.notice-banner a {
		color: inherit;
		text-decoration: underline;
		font-weight: 700;
		margin-left: 4px;
	}
	.user-profile-pill {
		border: none;
		font: inherit;
		text-align: left;
	}
	.mini-label {
		font-size: 11px;
		font-weight: 700;
		letter-spacing: 0.5px;
		text-transform: uppercase;
		color: #4f4742;
		display: block;
		margin-bottom: 4px;
	}
	.form-label {
		display: block;
		font-weight: 700;
		margin-bottom: 6px;
	}
</style>
