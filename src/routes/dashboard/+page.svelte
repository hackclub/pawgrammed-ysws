<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import type { PageProps } from './$types';

	const HELP = 'https://hackclub.enterprise.slack.com/archives/C0C95C9D52B';

	let { data }: PageProps = $props();
	const viewer = $derived(data.viewer);
	const missing = $derived(viewer.missingHcaDetails);
	const them = $derived(missing.length > 1 ? 'them' : 'it');
	// A fresh login asks Hack Club Auth for the new birthdate/address scopes.
	const relogin = `${resolve('/login')}?force=1&return_to=/dashboard`;
	const progress = $derived(data.progress);

	type Step = {
		id: number;
		title: string;
		desc: string;
		icon: string;
		action: { kind: 'done' } | { kind: 'link'; href: string; label: string; cls: string };
		done: boolean;
	};

	const steps: Step[] = $derived([
		{
			id: 1,
			title: 'Log in',
			desc: 'You are signed in! Your account is connected and ready to ship projects.',
			icon: '/images/dash-icons/home-icon.png',
			action: { kind: 'done' },
			done: true
		},
		{
			id: 2,
			title: 'Set up Hackatime',
			desc: 'Install the WakaTime extension in VS Code/editor and authorize Pawgrammed to track your coding hours.',
			icon: '/images/dash-icons/gear-icon.png',
			action: {
				kind: 'link',
				href: resolve('/auth/hackatime'),
				label: 'Connect Hackatime →',
				cls: 'btn-orange'
			},
			done: viewer.hackatime.connected
		},
		{
			id: 3,
			title: 'Create a Project',
			desc: 'Create your project card. Any animal-themed code: web toys, bots, games, or VR accessories count!',
			icon: '/images/dash-icons/projects-icon.png',
			action: {
				kind: 'link',
				href: resolve('/dashboard/projects'),
				label: 'Go to Projects',
				cls: 'btn-primary'
			},
			done: progress.projectCount > 0
		},
		{
			id: 4,
			title: 'Track time',
			desc: 'Work on your project with Hackatime running. Log at least 5 minutes in a selected Hackatime project.',
			icon: '/images/clock.png',
			action: {
				kind: 'link',
				href: resolve('/dashboard/projects'),
				label: 'View Projects →',
				cls: 'btn-primary'
			},
			done: progress.hasTrackedTime
		},
		{
			id: 5,
			title: 'Ship it',
			desc: 'Submit your completed project for review, earn Pawprints currency, and order custom animal gear!',
			icon: '/images/paw-prize.png',
			action: {
				kind: 'link',
				href: resolve('/dashboard/projects'),
				label: 'Ship Project →',
				cls: 'btn-orange'
			},
			done: progress.shippedCount > 0
		}
	]);

	const current = $derived(steps.find((s) => !s.done) ?? steps[steps.length - 1]!);
	/** Only the shipping step is blocked outright; earlier steps can still be done. */
	const blocked = $derived(Boolean(viewer.eligibilityProblem) && current.id === 5 && !current.done);
	const unread = $derived(data.notifications.filter((n) => !n.read).length);

	let markingRead = $state(false);

	const fmtDate = (iso: string) =>
		new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
</script>

<div class="stepper-card">
	<div class="stepper-bubbles-row" role="list" aria-label="Your progress">
		{#each steps as step (step.id)}
			<div
				class="step-bubble"
				class:completed={step.done}
				title={step.title}
				role="listitem"
				aria-label="{step.title}: {step.done ? 'done' : 'not done yet'}"
			>
				<img
					src={step.done ? '/images/tick-circular-icon.png' : '/images/circular-bg-3.png'}
					class="step-bubble-bg"
					alt=""
				/>
				{#if !step.done}<img src={step.icon} class="step-bubble-glyph" alt="" />{/if}
			</div>
		{/each}
	</div>

	<div class="step-card-content">
		<div class="step-card-main">
			<div class="step-large-icon-wrap">
				{#if current.done}
					<img src="/images/tick-circular-icon.png" class="step-large-bg" alt="" />
				{:else}
					<img src="/images/circular-bg-3.png" class="step-large-bg" alt="" />
					<img src={current.icon} class="step-large-icon" alt="" style="display: block;" />
				{/if}
			</div>
			<div class="step-info-block">
				{#if blocked}
					<div class="step-next-up-label" style="color: #a33;">Hold up...</div>
					<h3 class="step-heading">You can't ship yet</h3>
					<p class="step-subtext">{viewer.eligibilityProblem}</p>
				{:else}
					<div class="step-next-up-label" style:color={current.done ? '#1a5725' : '#8c6b4e'}>
						{current.done ? 'All caught up!' : 'Next up...'}
					</div>
					<h3 class="step-heading">{current.title}</h3>
					<p class="step-subtext">{current.desc}</p>
					{#if viewer.eligibilityProblem}
						<p class="step-subtext eligibility-note">
							Heads up: {viewer.eligibilityProblem} You can keep building, but you can't ship until this
							is sorted.
						</p>
					{/if}
					{#if missing.length}
						<p class="step-subtext eligibility-note">
							Heads up: we still need your {missing.join(' and ')} from Hack Club Auth before your shipped
							projects can be counted.
							<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- relogin is built with resolve() above -->
							<a href={relogin}>Log in again</a> to share {them}. If
							{missing.length > 1 ? "they're" : "it's"} still missing after that, add {them} at
							<a href="https://auth.hackclub.com" target="_blank" rel="noopener">
								auth.hackclub.com
							</a>.
						</p>
					{/if}
				{/if}
			</div>
		</div>
		<div class="step-action-wrap">
			{#if blocked}
				{#if viewer.hackatime.banned}
					<a
						href="https://fraud.hackclub.com"
						target="_blank"
						rel="noopener"
						class="btn btn-secondary"
					>
						Learn more &rarr;
					</a>
				{:else}
					<a
						href="https://auth.hackclub.com/"
						target="_blank"
						rel="noopener"
						class="btn btn-secondary"
					>
						Open Hack Club account &rarr;
					</a>
				{/if}
			{:else if current.done || current.action.kind === 'done'}
				<span style="font-weight: 700; color: #1a5725;">&#10003; Done</span>
			{:else}
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- hrefs are built with resolve() above -->
				<a href={current.action.href} class="btn {current.action.cls}">{current.action.label}</a>
			{/if}
		</div>
	</div>
</div>

<div class="home-lower-grid">
	<div class="info-card">
		<div class="info-card-header">
			<svg
				class="info-card-icon"
				viewBox="0 0 24 24"
				width="22"
				height="22"
				fill="none"
				stroke="#211d1b"
				stroke-width="2.2"
				stroke-linecap="round"
				stroke-linejoin="round"
				aria-hidden="true"
			>
				<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path>
				<path d="M13.73 21a2 2 0 0 1-3.46 0"></path>
			</svg>
			<span>Notifications</span>
			{#if unread > 0}
				<span class="unread-count" aria-label="{unread} unread">{unread}</span>
				<form
					method="POST"
					action="/dashboard/notifications?/read"
					style="margin-left: auto;"
					use:enhance={() => {
						markingRead = true;
						return async ({ update }) => {
							await update();
							markingRead = false;
						};
					}}
				>
					<button
						type="submit"
						class="btn btn-secondary"
						style="font-size: 11px; padding: 3px 8px;"
						disabled={markingRead}
					>
						Mark all read
					</button>
				</form>
			{/if}
		</div>
		<div class="info-card-subtitle">Hey, listen!</div>
		<div class="info-card-body notif-list">
			{#each data.notifications as n (n.id)}
				<div class="notif" class:unread={!n.read}>
					<div
						style="display: flex; justify-content: space-between; align-items: center; gap: 6px; margin-bottom: 3px;"
					>
						<span
							style="font-weight: 700; font-size: 12px;"
							style:color={n.type === 'order_cancelled' ? '#a33' : '#ff8c37'}
						>
							{n.title || 'Notice'}
						</span>
						<span style="font-size: 10px; color: #8c7f76;">{fmtDate(n.createdAt)}</span>
					</div>
					<div style="font-size: 12px; color: #3b322e; line-height: 1.35;">{n.message}</div>
				</div>
			{:else}
				Nothing yet. Ship reviews, paw grants, and order updates will show up here.
			{/each}
		</div>
	</div>

	<img src="/images/rex-studious.png" class="home-rex-mascot" alt="Rex mascot" />

	<div class="right-stack">
		<div class="info-card">
			<div class="info-card-header">
				<img src="/images/dash-icons/cloud-bubble-icon.png" class="info-card-icon" alt="" />
				<span>Need any help?</span>
			</div>
			<div class="info-card-body">
				Ask away at <strong>
					<a href={HELP} target="_blank" rel="noopener">#pawgrammed-help</a>
				</strong> on Slack! The costume isn't gonna fund itself.
			</div>
			<div style="margin-top: 4px;">
				<a href={HELP} target="_blank" rel="noopener" class="btn btn-secondary">
					Open Slack &rarr;
				</a>
			</div>
		</div>

		<div class="info-card">
			<div class="info-card-header">
				<img src="/images/dash-icons/newsletter-icon.png" class="info-card-icon" alt="" />
				<span>Announcements</span>
			</div>
			<div class="info-card-body">
				Welcome to Pawgrammed! Build and ship animal-themed projects, track your hours, and claim
				custom animal accessories.
			</div>
		</div>
	</div>
</div>

<style>
	.notif-list {
		max-height: 260px;
		overflow-y: auto;
	}
	.notif {
		padding: 8px 10px;
		background: #fffdf9;
		border: 1.5px solid #211d1b;
		border-radius: 12px;
		margin-bottom: 6px;
	}
	.notif.unread {
		background: #fff4ea;
		border-color: #ff8c37;
	}
	.unread-count {
		background: #ff8c37;
		color: #fff;
		border-radius: 999px;
		font-size: 11px;
		font-weight: 700;
		min-width: 20px;
		padding: 1px 6px;
		text-align: center;
	}
	.eligibility-note {
		color: #a33;
		font-weight: 600;
		font-size: 0.85em;
		margin-top: 4px;
	}

	.eligibility-note a {
		color: inherit;
		text-decoration: underline;
		font-weight: 700;
	}
</style>
