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
		name: string;
		title: string;
		desc: string;
		action: { href: string; label: string } | null;
		done: boolean;
	};

	const raw: Step[] = $derived([
		{
			id: 1,
			name: 'Log in',
			title: "You're in",
			desc: "You're logged in with your Hack Club account.",
			action: null,
			done: true
		},
		viewer.hackatime.expired
			? {
					id: 2,
					name: 'Hackatime',
					title: 'Your Hackatime login expired',
					desc: 'Reconnect it so we can keep counting your hours.',
					action: { href: resolve('/auth/hackatime'), label: 'Reconnect Hackatime' },
					done: false
				}
			: {
					id: 2,
					name: 'Hackatime',
					title: 'Set up Hackatime',
					desc: 'Install the Hackatime extension in your code editor, then connect it here so we can count your hours.',
					action: { href: resolve('/auth/hackatime'), label: 'Connect Hackatime' },
					done: viewer.hackatime.connected
				},
		{
			id: 3,
			name: 'Start a project',
			title: 'Start a project',
			desc: 'Anything with an animal in it counts: a web toy, a bot, a game, a gadget for your tail.',
			action: { href: resolve('/dashboard/projects'), label: 'New project' },
			done: progress.projectCount > 0
		},
		{
			id: 4,
			name: 'Code',
			title: 'Get coding',
			desc: 'Work on it with Hackatime running. Your time shows up on your project after a few minutes, and you can ship once it reaches an hour.',
			action: { href: resolve('/dashboard/projects'), label: 'Your projects' },
			done: progress.hasTrackedTime
		},
		{
			id: 5,
			name: 'Ship it',
			title: 'Ship it',
			desc: 'Send it in for review. Approved hours turn into paws for the shop.',
			action: { href: resolve('/dashboard/projects'), label: 'Ship a project' },
			done: progress.shippedCount > 0
		}
	]);

	/** The steps are a path: one only counts as done once every step before it is done too. */
	const steps = $derived.by(() => {
		let walked = true;
		return raw.map((s) => {
			walked = walked && s.done;
			return { ...s, done: walked };
		});
	});
	const current = $derived(steps.find((s) => !s.done) ?? null);
	/** Only the shipping step is blocked outright; earlier steps can still be done. */
	// Read-only mode pauses starting and shipping projects: those steps keep their button, disabled.
	const pausedStep = $derived(data.event.readOnly && (current?.id === 3 || current?.id === 5));
	const blocked = $derived(Boolean(viewer.eligibilityProblem) && current?.id === 5);
	// An expired Hackatime login is already the step above, with its own button.
	const otherProblem = $derived(
		viewer.hackatime.expired && !viewer.hackatime.banned ? null : viewer.eligibilityProblem
	);
	const unread = $derived(data.notifications.filter((n) => !n.read).length);

	let markingRead = $state(false);

	// Slack's link to one message: the channel, then the message's timestamp without the dot.
	const slackLink = (channel: string, ts: string) =>
		`https://hackclub.enterprise.slack.com/archives/${channel}/p${ts.replace('.', '')}`;
	const fmtDate = (iso: string) =>
		new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
	const pad = (n: number) => String(n).padStart(2, '0');
</script>

<section class="stepper-card" aria-labelledby="step-title">
	<ol class="step-trail" aria-label="Your progress">
		{#each steps as step, i (step.id)}
			{#if i > 0}
				<li class="step-paws" class:walked={steps[i - 1]?.done} aria-hidden="true">
					<span></span><span></span><span></span>
				</li>
			{/if}
			<li
				class="step-stop"
				class:done={step.done}
				class:current={step.id === current?.id}
				aria-current={step.id === current?.id ? 'step' : undefined}
			>
				<span class="step-num" aria-hidden="true">
					{#if step.done}
						<svg viewBox="0 0 20 20"><path d="M4.5 10.5l3.5 3.5 7.5-8" /></svg>
					{:else}
						{pad(step.id)}
					{/if}
				</span>
				<span class="step-name">
					{step.name}<span class="visually-hidden">{step.done ? ', done' : ''}</span>
				</span>
			</li>
		{/each}
	</ol>

	<div class="step-now">
		<div class="step-info-block">
			{#if blocked}
				<h2 class="step-heading" id="step-title">You can't ship yet</h2>
				<p class="step-subtext">{viewer.eligibilityProblem}</p>
			{:else if current}
				<h2 class="step-heading" id="step-title">{current.title}</h2>
				<p class="step-subtext">{current.desc}</p>
			{:else}
				<h2 class="step-heading" id="step-title">You've shipped!</h2>
				<p class="step-subtext">
					Keep going: every approved hour is more paws. Start another project whenever you like.
				</p>
			{/if}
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
						Why was I flagged?
					</a>
				{:else}
					<a
						href="https://auth.hackclub.com/"
						target="_blank"
						rel="noopener"
						class="btn btn-secondary"
					>
						Open Hack Club Auth
					</a>
				{/if}
			{:else if current?.action && pausedStep}
				<button type="button" class="btn btn-primary" disabled>{current.action.label}</button>
			{:else if current?.action}
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- hrefs are built with resolve() above -->
				<a href={current.action.href} class="btn btn-primary">{current.action.label}</a>
			{:else if !current}
				<a href={resolve('/dashboard/shop')} class="btn btn-primary">Spend paws</a>
			{/if}
		</div>
	</div>

	{#if (!blocked && otherProblem) || missing.length}
		<div class="warn-list">
			{#if !blocked && otherProblem}
				<p class="warn-box">
					<span>
						{#each otherProblem.split('auth.hackclub.com') as part, i (i)}{#if i > 0}<a
									href="https://auth.hackclub.com"
									target="_blank"
									rel="noopener"
								>
									auth.hackclub.com
								</a>{/if}{part}{/each}
					</span>
				</p>
			{/if}
			{#if missing.length}
				<p class="warn-box">
					<span>
						We still need your {missing.join(' and ')} from Hack Club Auth.
						<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- relogin is built with resolve() above -->
						<a href={relogin}>Log in again</a> to share {them}, or add {them} at
						<a href="https://auth.hackclub.com" target="_blank" rel="noopener">
							auth.hackclub.com
						</a>.
					</span>
				</p>
			{/if}
		</div>
	{/if}
</section>

<div class="home-lower-grid">
	<section class="info-card" aria-labelledby="notif-title">
		<div class="info-card-header">
			<h2 class="card-title" id="notif-title">Notifications</h2>
			{#if unread > 0}
				<span class="unread-count">{unread} new</span>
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
					<button type="submit" class="btn btn-secondary btn-small" disabled={markingRead}>
						Mark all read
					</button>
				</form>
			{/if}
		</div>
		<div class="info-card-body notif-list">
			{#each data.notifications as n (n.id)}
				<div class="notif" class:unread={!n.read} class:bad={n.type === 'order_cancelled'}>
					<div class="notif-top">
						<strong>{n.title || 'Notice'}</strong>
						<time datetime={n.createdAt}>{fmtDate(n.createdAt)}</time>
					</div>
					<div>{n.message}</div>
				</div>
			{:else}
				<p class="quiet">Nothing yet. Reviews, paws and order updates land here.</p>
			{/each}
		</div>
		{#if data.notifications.length}
			<div class="notif-end">
				<img src="/images/rex-tired.png" alt="" />
				<span>That's everything.</span>
			</div>
		{/if}
	</section>

	<div class="right-stack">
		<section class="info-card" aria-labelledby="help-title">
			<div class="info-card-header"><h2 class="card-title" id="help-title">Need any help?</h2></div>
			<p class="info-card-body">
				Ask in <a href={HELP} target="_blank" rel="noopener">#tailon-help</a> on Slack. No question is
				too small, promise.
			</p>
			<div>
				<a href={HELP} target="_blank" rel="noopener" class="btn btn-secondary">Open Slack ↗</a>
			</div>
		</section>

		<section class="info-card" aria-labelledby="news-title">
			<div class="info-card-header"><h2 class="card-title" id="news-title">Announcements</h2></div>
			{#if data.bulletin.length}
				<div class="info-card-body bulletin-list">
					{#each data.bulletin as post (post.ts)}
						<article class="bulletin-post">
							<div class="bulletin-top">
								{#if post.authorAvatar}
									<img class="bulletin-avatar" src={post.authorAvatar} alt="" loading="lazy" />
								{/if}
								<strong>{post.author || 'Tailon'}</strong>
								<!-- eslint-disable svelte/no-navigation-without-resolve -->
								<a
									class="bulletin-time"
									href={slackLink(post.channel, post.ts)}
									target="_blank"
									rel="noopener"
									title="Open in Slack"
								>
									<time datetime={post.postedAt}>{fmtDate(post.postedAt)}</time>
								</a>
								<!-- eslint-enable svelte/no-navigation-without-resolve -->
							</div>
							<!-- Built and escaped on the server from the Slack message (slack-mrkdwn.ts). -->
							<!-- eslint-disable-next-line svelte/no-at-html-tags -->
							<div class="bulletin-text">{@html post.html}</div>
							{#if post.edited}<span class="bulletin-edited">(edited)</span>{/if}
						</article>
					{/each}
				</div>
			{:else}
				<p class="info-card-body">
					Welcome to Tailon!! Make something related to animals, ship it, and earn cool prizes like
					cat ears, and coffee grants!
				</p>
			{/if}
		</section>
	</div>
</div>

<style>
	.bulletin-list {
		max-height: 320px;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: 8px;
		margin-top: 0;
	}
	.bulletin-post {
		padding: 8px 10px 8px 12px;
		border: 1.5px solid rgba(var(--ink-rgb), 0.18);
		border-radius: 10px;
		font-size: 13px;
		color: var(--text-1);
		line-height: 1.45;
		overflow-wrap: anywhere;
	}
	.bulletin-top {
		display: flex;
		align-items: center;
		gap: 6px;
		margin-bottom: 3px;
		color: var(--ink);
	}
	.bulletin-avatar {
		width: 20px;
		height: 20px;
		border-radius: 6px;
		object-fit: cover;
	}
	.info-card-body .bulletin-time {
		margin-left: auto;
		font-size: 11.5px;
		font-weight: normal;
		color: var(--text-3);
		text-decoration: none;
		flex-shrink: 0;
	}
	.info-card-body .bulletin-time:hover {
		text-decoration: underline;
	}
	.bulletin-edited {
		font-size: 11px;
		color: var(--text-3);
	}
	.bulletin-text :global(blockquote) {
		margin: 2px 0;
		padding-left: 8px;
		border-left: 3px solid rgba(var(--ink-rgb), 0.25);
	}
	.bulletin-text :global(pre) {
		margin: 4px 0;
		padding: 6px 8px;
		background: rgba(var(--ink-rgb), 0.06);
		border-radius: 6px;
		white-space: pre-wrap;
		font-size: 12px;
	}
	.bulletin-text :global(code) {
		padding: 0 3px;
		background: rgba(var(--ink-rgb), 0.07);
		border-radius: 4px;
		font-size: 12px;
	}
	.bulletin-text :global(.mention) {
		font-weight: 600;
		color: light-dark(#c25e10, #ffa862);
	}
	.bulletin-text :global(img.emoji) {
		width: 1.25em;
		height: 1.25em;
		vertical-align: -0.25em;
		object-fit: contain;
	}

	.card-title {
		font: inherit;
		margin: 0;
	}
	.notif-list {
		max-height: 260px;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.notif {
		padding: 8px 10px 8px 12px;
		border: 1.5px solid rgba(var(--ink-rgb), 0.18);
		border-radius: 10px;
		font-size: 13px;
		color: var(--text-1);
		line-height: 1.4;
	}
	.notif.unread {
		border-color: var(--ink);
		box-shadow: inset 4px 0 0 var(--accent);
	}
	.notif-top {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		gap: 6px;
		margin-bottom: 2px;
		color: var(--ink);
	}
	.notif.bad .notif-top strong {
		color: var(--danger);
	}
	.notif time {
		font-size: 11.5px;
		color: var(--text-3);
		flex-shrink: 0;
	}
	.unread-count {
		font-family: 'Fredoka', sans-serif;
		font-size: 13px;
		font-weight: 600;
		color: light-dark(#c25e10, #ffa862);
	}
	/* Sits right under the last notification and says the list is done. */
	.notif-end {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		padding-top: 10px;
		font-size: 12.5px;
		color: var(--text-3);
	}
	.notif-end img {
		width: 44px;
		height: auto;
	}
	@media (max-width: 820px) {
		.notif-end {
			display: none;
		}
	}
	.quiet {
		margin: 0;
		color: var(--text-3);
		font-style: italic;
	}
</style>
