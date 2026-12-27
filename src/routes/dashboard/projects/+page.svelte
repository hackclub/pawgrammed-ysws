<script lang="ts">
	import { applyAction, deserialize, enhance } from '$app/forms';
	import { invalidate, invalidateAll } from '$app/navigation';
	import IdeaMachine from '#lib/components/IdeaMachine.svelte';
	import Modal from '#lib/components/Modal.svelte';
	import type { ProjectView, VersionView } from '#lib/types.ts';
	import { resolve } from '$app/paths';
	import { onDestroy, tick } from 'svelte';
	import { fmtHours, textOr } from '#lib/forms.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const viewer = $derived(data.viewer);

	const STATUS: Record<ProjectView['status'], { label: string; cls: string }> = {
		draft: { label: 'Draft', cls: 'draft' },
		submitted: { label: 'In review', cls: 'submitted' },
		approved: { label: 'Approved', cls: 'approved' },
		changes_requested: { label: 'Changes requested', cls: 'changes_requested' },
		rejected: { label: 'Rejected', cls: 'rejected' }
	};

	// --- project popup state ---
	let open = $state(false);
	let editing = $state<ProjectView | null>(null);
	// Shipping an update to an approved project, rather than viewing it.
	let updating = $state(false);
	let screenshotUrl = $state('');
	let selectedTags = $state<string[]>([]);
	let isPrior = $state(false);
	let track = $state<ProjectView['track']>('software');
	let uploading = $state(false);
	let dragging = $state(false);
	let busy = $state(false);
	let message = $state<{ ok: boolean; text: string } | null>(null);
	let fileInput = $state<HTMLInputElement>();
	let messageEl = $state<HTMLElement>();

	// Which field a "missing X" error is about, so it can be outlined.
	const FIELD_FOR: [RegExp, string][] = [
		[/a title/i, 'title'],
		[/a description/i, 'desc'],
		[/screenshot/i, 'shot'],
		[/code link|README/i, 'repo'],
		[/playable link|demo video/i, 'demo'],
		[/hackatime project/i, 'tags'],
		[/what you added|what's new/i, 'update']
	];
	const badField = $derived(
		message && !message.ok ? (FIELD_FOR.find(([re]) => re.test(message!.text))?.[1] ?? null) : null
	);
	// A problem found before sending (an empty title, a link that isn't a link) or one the server
	// sent back about a particular field. Either way it shows in red under that field.
	let checkError = $state<{ field: string; text: string } | null>(null);
	const fieldError = $derived(
		checkError ?? (badField && message ? { field: badField, text: message.text } : null)
	);
	const errField = $derived(fieldError?.field ?? null);
	const INPUT_FOR: Record<string, string> = {
		title: 'p-title',
		repo: 'p-repo',
		demo: 'p-demo',
		update: 'p-update'
	};
	const isLink = (v: string) => /^https?:\/\/[^\s.]+\.\S+$/i.test(v);

	/** The browser's own required/url checks are off (novalidate), so check here instead. */
	function checkForm(form: FormData): { field: string; text: string } | null {
		const get = (k: string) => {
			const v = form.get(k);
			return typeof v === 'string' ? v.trim() : '';
		};
		if (!get('title')) return { field: 'title', text: 'Give your project a title.' };
		for (const [key, field] of [
			['repoUrl', 'repo'],
			['demoUrl', 'demo']
		] as const) {
			const v = get(key);
			if (v && !isLink(v)) return { field, text: 'Use a full link, starting with https://' };
		}
		if (form.has('updateDescription') && !get('updateDescription') && (isPrior || isUpdate))
			return {
				field: 'update',
				text: isUpdate ? "Say what's new since the last ship." : 'Say what you added.'
			};
		return null;
	}

	// Keep the Hackatime list fresh while the page is open: re-runs only the dashboard layout
	// load (which pulls from Hackatime at most once a minute), so a half-filled form is untouched.
	$effect(() => {
		if (!viewer.hackatime.connected) return;
		const timer = setInterval(() => {
			if (document.visibilityState === 'visible') void invalidate('app:hackatime');
		}, 60_000);
		return () => clearInterval(timer);
	});

	// Bring an error into view: under its field, or at the bottom of the popup.
	$effect(() => {
		if (errField)
			document
				.querySelector('.field-error')
				?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
		else if (message && !message.ok && messageEl)
			messageEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
	});

	// Read-only mode (Event controls) pauses every change, so projects can be looked at but not
	// started, edited, shipped, withdrawn or deleted: those buttons stay in view but disabled.
	// The server refuses those changes anyway.
	const paused = $derived(data.event.readOnly);
	const readOnly = $derived(
		editing !== null &&
			!updating &&
			(paused || ['submitted', 'approved', 'rejected'].includes(editing.status))
	);
	// An update is reviewed on the same Hackatime projects as the ship before it.
	const isUpdate = $derived(updating || (editing?.ship ?? 1) > 1);
	const canShip = $derived(
		editing !== null && ['draft', 'changes_requested'].includes(editing.status)
	);

	/** Tracked projects to pick from, plus any already attached that Hackatime no longer lists. */
	const tagOptions = $derived.by(() => {
		const list = [...viewer.hackatime.projects];
		const known = new Set(list.map((p) => p.name.toLowerCase()));
		for (const tag of selectedTags) {
			if (!known.has(tag.toLowerCase())) list.unshift({ name: tag, hours: 0, seconds: 0 });
		}
		return list;
	});
	const selectedHours = $derived(
		Math.round(
			(tagOptions
				.filter((p) => selectedTags.some((t) => t.toLowerCase() === p.name.toLowerCase()))
				.reduce((sum, p) => sum + p.seconds, 0) /
				3600) *
				10
		) / 10
	);

	const RESHIP_SECONDS = 3600;
	const shippedCount = $derived(data.projects.filter((p) => p.status !== 'draft').length);
	const trackedLine = (p: ProjectView) =>
		`${p.hackatimeProjects.join(', ') || 'None attached'}, ${fmtHours(p.hoursLogged)} tracked on this project`;
	const canShipUpdate = (p: ProjectView) =>
		p.status === 'approved' && p.newSeconds >= RESHIP_SECONDS && data.event.features.updateShips;
	const newHours = (p: ProjectView) => fmtHours(Math.floor(p.newSeconds / 360) / 10);
	function approvedNote(p: ProjectView) {
		const missed = notApproved(p);
		const kept = missed
			? `Update v${missed.ship} wasn't approved, so the project stays as it was last approved.`
			: 'This project was approved, so it stays as it was shipped.';
		if (paused || !data.event.features.updateShips) return kept;
		if (canShipUpdate(p))
			return `${kept} You've logged ${newHours(p)} of new work since then, so you can ship an update.`;
		return p.newSeconds >= 60
			? `${kept} You've logged ${newHours(p)} of new work since then. Once it reaches an hour, you can ship an update.`
			: `${kept} Once you've logged an hour of new work on it, you can ship an update.`;
	}
	const canDelete = (p: ProjectView) => p.status !== 'approved' && p.status !== 'submitted';

	// --- versions: v1 is the first ship, each update is the next one ---
	type Shown = Omit<VersionView, 'outcome'> & { outcome: VersionView['outcome'] | 'review' };
	/** The newest decided version, when it is an update that wasn't approved. */
	const notApproved = (p: ProjectView | null) =>
		p?.status === 'approved' && p.versions[0]?.outcome === 'rejected' ? p.versions[0] : null;
	/** The number the next update would get. */
	const nextVersion = (p: ProjectView) => p.ship + 1;
	/**
	 * What the popup lists, newest first: an update still in review (taken from the project
	 * itself), then every decided version.
	 */
	function versionsOf(p: ProjectView): Shown[] {
		const waiting: Shown[] =
			p.status === 'submitted' && p.ship > 1
				? [
						{
							...p,
							outcome: 'review',
							live: false,
							note: '',
							hours: 0,
							decidedAt: p.submittedAt ?? ''
						}
					]
				: [];
		return [...waiting, ...p.versions];
	}
	const VERSION_LABEL: Record<Shown['outcome'], { label: string; cls: string }> = {
		approved: { label: 'Approved', cls: 'approved' },
		rejected: { label: 'Not approved', cls: 'rejected' },
		review: { label: 'In review', cls: 'submitted' }
	};
	const shortDate = (iso: string) =>
		iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '';
	// Shipping an update after one wasn't approved starts from that update, so nothing is retyped.
	const retry = $derived(updating ? notApproved(editing) : null);
	const source = $derived(retry ?? editing);
	const history = $derived(editing ? versionsOf(editing) : []);
	const liveVersion = $derived(history.find((v) => v.live)?.ship ?? null);

	function openProject(project: ProjectView | null, update = false) {
		if (paused && (!project || update)) return;
		editing = project;
		updating = update;
		screenshotUrl = ((update && notApproved(project)) || project)?.screenshotUrl ?? '';
		selectedTags = [...(project?.hackatimeProjects ?? [])];
		isPrior = project?.isPriorProject ?? false;
		track = project?.track ?? 'software';
		message = null;
		checkError = null;
		open = true;
	}

	function toggleTag(name: string, checked: boolean) {
		selectedTags = selectedTags.filter((t) => t.toLowerCase() !== name.toLowerCase());
		if (checked) selectedTags.push(name);
	}

	async function upload(file: File | undefined | null) {
		if (!file || readOnly) return;
		uploading = true;
		message = null;
		const body = new FormData();
		body.append('screenshot', file);
		try {
			const res = await fetch('?/upload', {
				method: 'POST',
				body,
				headers: { 'x-sveltekit-action': 'true' }
			});
			const result = deserialize(await res.text());
			if (result.type === 'success' && typeof result.data?.url === 'string')
				screenshotUrl = result.data.url;
			else if (result.type === 'failure')
				message = { ok: false, text: textOr(result.data?.message, 'Upload failed.') };
			else message = { ok: false, text: 'Upload failed.' };
		} catch {
			message = { ok: false, text: 'Upload failed. Check your connection.' };
		} finally {
			uploading = false;
		}
	}

	function onpaste(event: ClipboardEvent) {
		if (!open) return;
		const file = [...(event.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'));
		if (file) {
			event.preventDefault();
			void upload(file);
		}
	}

	/** Shared result handling for the project forms. */
	function handled(success: (data: Record<string, unknown> | undefined) => string) {
		busy = true;
		message = null;
		checkError = null;
		return async ({ result }: { result: Parameters<typeof applyAction>[0] }) => {
			busy = false;
			if (result.type === 'success') {
				await invalidateAll();
				message = { ok: true, text: success(result.data) };
			} else if (result.type === 'failure') {
				message = { ok: false, text: textOr(result.data?.message, 'Something went wrong.') };
			} else {
				await applyAction(result);
			}
		};
	}

	/** After saving, point the popup at the saved project, so reopening it shows the latest. */
	function afterSave(result: Record<string, unknown> | undefined) {
		const id = typeof result?.id === 'string' ? result.id : editing?.id;
		editing = data.projects.find((p) => p.id === id) ?? editing;
		return 'Project saved.';
	}

	// --- idea machine: a card while there are no projects, a button and popup after that ---
	// With projects, it is a tile in the grid that grows sideways into a panel across the grid.
	// Both edges take the same time, so the one with further to go moves faster.
	type IdeaPhase = 'closed' | 'growing' | 'open' | 'shrinking';
	const IDEA_GROW_MS = 380;
	let ideaPhase = $state<IdeaPhase>('closed');
	let ideaBox = $state({ top: 0, left: 0, right: 0, height: 0 });
	let gridEl = $state<HTMLElement>();
	let tileEl = $state<HTMLElement>();
	let panelEl = $state<HTMLElement>();
	let ideaTimer: ReturnType<typeof setTimeout> | undefined;

	/** Where the tile sits in the grid, which is where the panel starts and ends. */
	function tileBox() {
		if (!gridEl || !tileEl) return { top: 0, left: 0, right: 0, height: 0 };
		return {
			top: tileEl.offsetTop,
			left: tileEl.offsetLeft,
			right: gridEl.clientWidth - tileEl.offsetLeft - tileEl.offsetWidth,
			height: tileEl.offsetHeight
		};
	}
	const stillMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

	async function openIdeas() {
		if (ideaPhase !== 'closed') return;
		clearTimeout(ideaTimer);
		ideaBox = tileBox();
		const settle = () => {
			ideaPhase = 'open';
			panelEl?.focus({ preventScroll: true });
		};
		if (stillMotion() || (ideaBox.left === 0 && ideaBox.right === 0)) {
			ideaBox = { ...ideaBox, left: 0, right: 0 };
			ideaPhase = 'growing';
			await tick();
			return settle();
		}
		ideaPhase = 'growing';
		await tick();
		// Let the browser draw the panel at the tile's size first, or there is nothing to animate from.
		void panelEl?.offsetWidth;
		ideaBox = { ...ideaBox, left: 0, right: 0 };
		ideaTimer = setTimeout(settle, IDEA_GROW_MS);
	}

	function closeIdeas(animate = true) {
		if (ideaPhase === 'closed') return;
		clearTimeout(ideaTimer);
		const done = () => {
			ideaPhase = 'closed';
		};
		const box = tileBox();
		if (!animate || stillMotion() || (box.left === 0 && box.right === 0)) return done();
		ideaPhase = 'shrinking';
		ideaBox = box;
		ideaTimer = setTimeout(done, IDEA_GROW_MS);
	}

	function onkeydown(event: KeyboardEvent) {
		if (event.key === 'Escape' && ideaPhase === 'open' && !open) closeIdeas();
	}
	const startIdea: NonNullable<Parameters<typeof enhance>[1]> = () => {
		busy = true;
		message = null;
		return async ({ result }) => {
			busy = false;
			closeIdeas(false);
			if (result.type === 'success') {
				await invalidateAll();
				const title = textOr(result.data?.title, 'your project');
				const firstHour = textOr(result.data?.firstHour, '');
				message = {
					ok: true,
					text: `Started “${title}”.${firstHour ? ` First hour: ${firstHour}` : ''}`
				};
			} else if (result.type === 'failure') {
				message = { ok: false, text: textOr(result.data?.message, 'Something went wrong.') };
			} else {
				await applyAction(result);
			}
		};
	};

	onDestroy(() => clearTimeout(ideaTimer));

	function confirmWithdraw(event: SubmitEvent) {
		if (!confirm('Take this out of review? You can ship it again whenever you like.'))
			event.preventDefault();
	}

	function confirmDelete(event: SubmitEvent) {
		if (!confirm('Delete this project? This can not be undone.')) event.preventDefault();
	}
</script>

<svelte:window {onpaste} {onkeydown} />

<div style="display: flex; flex-direction: column; gap: 14px; width: 100%;">
	{#if data.projects.length}
		<div class="pane-actions">
			<p class="grow">
				{data.projects.length}
				{data.projects.length === 1 ? 'project' : 'projects'}, {shippedCount} shipped
			</p>
			<button
				type="button"
				class="btn btn-primary"
				disabled={paused}
				onclick={() => openProject(null)}
			>
				New project
			</button>
		</div>
	{/if}

	{#if message && !open}
		<div role={message.ok ? 'status' : 'alert'} class="form-message" class:bad={!message.ok}>
			{message.text}
		</div>
	{/if}

	<div class="project-grid grid-anchor" bind:this={gridEl}>
		{#each data.projects as p (p.id)}
			{@const st =
				p.ship > 1 && p.status === 'submitted'
					? { ...STATUS.submitted, label: 'Update in review' }
					: STATUS[p.status]}
			{@const editable = !paused && (p.status === 'draft' || p.status === 'changes_requested')}
			{@const missed = notApproved(p)}
			<article class="project-card">
				<button
					type="button"
					class="shot"
					class:shot-empty={!p.screenshotUrl}
					onclick={() => openProject(p)}
					aria-label="Open {p.title}"
				>
					{#if p.screenshotUrl}
						<img src={p.screenshotUrl} alt="" loading="lazy" />
					{:else}
						<span class="shot-letter" aria-hidden="true">{(p.title || '?').trim().charAt(0)}</span>
					{/if}
				</button>
				<div class="card-body">
					<div class="card-head">
						<h3 class="card-title">{p.title}</h3>
						<span class="status-pill {st.cls}">{st.label}</span>
					</div>
					<p class="clamp" class:muted={!p.description}>
						{p.description || 'No description yet.'}
					</p>
					<div class="card-meta">
						<span>
							{p.hoursLogged > 0 ? `${fmtHours(p.hoursLogged)} tracked` : 'No time tracked yet'}
						</span>
						{#if p.status === 'approved' && p.paws > 0}<span>{p.paws} paws earned</span>{/if}
						{#if p.status === 'approved' && p.newSeconds >= 60}
							<span>{newHours(p)} new since approval</span>
						{/if}
						{#each p.hackatimeProjects as tag (tag)}<span>{tag}</span>{/each}
					</div>
				</div>
				{#if missed}
					<div class="feedback">
						<strong>Update v{missed.ship} wasn't approved:</strong>
						{missed.note || 'open the project to see it.'}
						<span class="feedback-more">
							v{p.versions.find((v) => v.live)?.ship ?? 1} is still live.
						</span>
					</div>
				{:else if p.noteToMaker && p.status !== 'draft'}
					<div class="feedback"><strong>From the reviewers:</strong> {p.noteToMaker}</div>
				{/if}
				<div class="card-foot">
					<div style="display: flex; gap: 12px;">
						{#if p.repoUrl}<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- external link --><a
								href={p.repoUrl}
								target="_blank"
								rel="noopener noreferrer"
								class="link"
							>
								Code ↗
							</a>{/if}
						{#if p.demoUrl}<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- external link --><a
								href={p.demoUrl}
								target="_blank"
								rel="noopener noreferrer"
								class="link"
							>
								Demo ↗
							</a>{/if}
					</div>
					<div style="display: flex; gap: 6px;">
						<button
							type="button"
							class="btn btn-secondary btn-small"
							onclick={() => openProject(p)}
						>
							{editable ? 'Edit' : 'View'}
						</button>
						{#if canShipUpdate(p)}
							<button
								type="button"
								class="btn btn-primary btn-small"
								disabled={paused}
								onclick={() => openProject(p, true)}
							>
								Ship an update
							</button>
						{/if}
						{#if p.status === 'submitted'}
							<form
								method="POST"
								action="?/withdraw"
								use:enhance={() =>
									handled(() =>
										p.ship > 1
											? 'Update withdrawn. Your project is back to how it was approved.'
											: 'Withdrawn. It is a draft again, so you can keep working on it.'
									)}
								onsubmit={confirmWithdraw}
							>
								<input type="hidden" name="id" value={p.id} />
								<button type="submit" class="btn btn-secondary btn-small" disabled={paused}>
									Withdraw
								</button>
							</form>
						{/if}
					</div>
				</div>
			</article>
		{:else}
			<!-- No projects yet: a "start one" tile, with the idea tile beside it. -->
			<article class="project-card idea-tile start-tile">
				<img src="/images/rex-tired.png" alt="" />
				<h3>no projects yet</h3>
				<p>Start one now and add the details as you go.</p>
				<button
					type="button"
					class="btn btn-secondary"
					disabled={paused}
					onclick={() => openProject(null)}
				>
					Start a project
				</button>
			</article>
		{/each}
		<article
			class="project-card idea-tile"
			class:away={ideaPhase !== 'closed'}
			bind:this={tileEl}
			aria-hidden={ideaPhase !== 'closed'}
		>
			<img src="/images/rex-studious.png" alt="" />
			<h3>need an idea?</h3>
			<p>Roll for an animal, something to build and a twist.</p>
			<button
				type="button"
				class="btn btn-primary"
				tabindex={ideaPhase === 'closed' ? 0 : -1}
				onclick={openIdeas}
			>
				YESSS!
			</button>
		</article>
		{#if ideaPhase !== 'closed'}
			<div
				class="idea-panel"
				class:open={ideaPhase === 'open'}
				bind:this={panelEl}
				role="region"
				aria-label="Idea machine"
				tabindex="-1"
				style:top="{ideaBox.top}px"
				style:left="{ideaBox.left}px"
				style:right="{ideaBox.right}px"
				style:--tile-h="{ideaBox.height}px"
				style:--grow="{IDEA_GROW_MS}ms"
			>
				<button
					type="button"
					class="idea-close"
					aria-label="Close the idea machine"
					onclick={() => closeIdeas()}
				>
					&times;
				</button>
				<div class="idea-panel-body">
					<IdeaMachine {...data.ideas} autoRoll disabled={paused} {busy} onstart={startIdea} />
				</div>
			</div>
		{/if}
	</div>
</div>

<Modal
	{open}
	onclose={() => (open = false)}
	title={editing
		? updating
			? `Ship v${nextVersion(editing)} of ${editing.title}`
			: readOnly
				? editing.title
				: 'Edit project'
		: 'New project'}
	maxWidth="540px"
>
	{#if readOnly && editing}
		<div class="project-view">
			<p class="readonly-note">
				{paused
					? "Tailon is read-only for now, so projects can't be changed."
					: editing.status === 'submitted'
						? "This project is in review, so it can't be changed right now. To change something, withdraw it from review first."
						: editing.status === 'approved'
							? approvedNote(editing)
							: "This project was rejected, so it can't be changed."}
			</p>
			{#if history.length > 1 || history[0]?.outcome === 'rejected'}
				<ol class="versions" aria-label="Versions of {editing.title}, newest first">
					{#each history as v (v.ship)}
						{@const label = VERSION_LABEL[v.outcome]}
						<li class="version {v.outcome}" class:live={v.live}>
							<div class="v-rail" aria-hidden="true"><span class="v-badge">v{v.ship}</span></div>
							<section class="v-card" aria-label="Version {v.ship}, {label.label}">
								<header class="v-head">
									<span class="status-pill {label.cls}">{label.label}</span>
									{#if v.live}<span class="v-live">Live now</span>{/if}
									<time class="v-date" datetime={v.decidedAt}>{shortDate(v.decidedAt)}</time>
								</header>
								{#if v.outcome === 'rejected'}
									<div class="feedback">
										<strong>From the reviewers:</strong>
										{v.note || 'This update was not approved.'}
									</div>
									<p class="v-saved">
										Your work on this update is saved here. Everyone else still sees
										{liveVersion ? `v${liveVersion}` : 'the approved version'}.
									</p>
								{:else if v.note && v.outcome === 'approved'}
									<p class="v-note">“{v.note}”</p>
								{/if}
								<h4 class="v-title">{v.title}</h4>
								{#if v.screenshotUrl}
									<img
										class="readonly-shot"
										src={v.screenshotUrl}
										alt="Screenshot of version {v.ship}"
										loading="lazy"
									/>
								{/if}
								{#if v.description}<p class="view-text">{v.description}</p>{/if}
								{#if v.repoUrl || v.demoUrl}
									<div class="view-links">
										<!-- eslint-disable svelte/no-navigation-without-resolve -- external links -->
										{#if v.repoUrl}<a href={v.repoUrl} target="_blank" rel="noopener noreferrer">
												Code ↗
											</a>{/if}
										{#if v.demoUrl}<a href={v.demoUrl} target="_blank" rel="noopener noreferrer">
												Try it ↗
											</a>{/if}
										<!-- eslint-enable svelte/no-navigation-without-resolve -->
									</div>
								{/if}
								<dl class="view-facts">
									{#if v.updateDescription && (v.ship > 1 || editing.isPriorProject)}
										<dt>{v.ship > 1 ? "What's new" : 'What was added'}</dt>
										<dd class="long">{v.updateDescription}</dd>
									{/if}
									{#if v.outcome === 'approved' && v.hours > 0}
										<dt>Approved</dt>
										<dd>{fmtHours(v.hours)}</dd>
									{/if}
									{#if v.aiDeclaration}
										<dt>AI use</dt>
										<dd class="long">{v.aiDeclaration}</dd>
									{/if}
									{#if v.reviewerNote}
										<dt>Notes for reviewers</dt>
										<dd class="long">{v.reviewerNote}</dd>
									{/if}
								</dl>
							</section>
						</li>
					{/each}
				</ol>
				<dl class="view-facts totals">
					<dt>Hackatime</dt>
					<dd>{trackedLine(editing)}</dd>
					{#if editing.hoursApproved}
						<dt>Approved in total</dt>
						<dd>
							{fmtHours(editing.hoursApproved)}{editing.paws > 0 ? `, ${editing.paws} paws` : ''}
						</dd>
					{/if}
				</dl>
			{:else}
				{#if editing.screenshotUrl}
					<img
						class="readonly-shot"
						src={editing.screenshotUrl}
						alt="Screenshot of {editing.title}"
					/>
				{/if}
				{#if editing.description}<p class="view-text">{editing.description}</p>{/if}
				{#if editing.repoUrl || editing.demoUrl}
					<div class="view-links">
						<!-- eslint-disable svelte/no-navigation-without-resolve -- external links -->
						{#if editing.repoUrl}<a
								href={editing.repoUrl}
								target="_blank"
								rel="noopener noreferrer"
							>
								Code ↗
							</a>{/if}
						{#if editing.demoUrl}<a
								href={editing.demoUrl}
								target="_blank"
								rel="noopener noreferrer"
							>
								Try it ↗
							</a>{/if}
						<!-- eslint-enable svelte/no-navigation-without-resolve -->
					</div>
				{/if}
				<dl class="view-facts">
					<dt>Hackatime</dt>
					<dd>{trackedLine(editing)}</dd>
					{#if editing.status === 'approved' && editing.hoursApproved}
						<dt>Approved</dt>
						<dd>
							{fmtHours(editing.hoursApproved)}{editing.paws > 0
								? `, ${editing.paws} paws`
								: ' (no paws were added for it)'}
						</dd>
					{/if}
					{#if editing.aiDeclaration}
						<dt>AI use</dt>
						<dd class="long">{editing.aiDeclaration}</dd>
					{/if}
					{#if editing.updateDescription && (editing.isPriorProject || editing.ship > 1)}
						<dt>{editing.ship > 1 ? "What's new" : 'What was added'}</dt>
						<dd class="long">{editing.updateDescription}</dd>
					{/if}
					{#if editing.reviewerNote}
						<dt>Notes for reviewers</dt>
						<dd class="long">{editing.reviewerNote}</dd>
					{/if}
				</dl>
			{/if}
		</div>
	{:else}
		<form
			id="project-form"
			method="POST"
			action={updating ? '?/shipUpdate' : '?/save'}
			novalidate
			use:enhance={({ formData, cancel }) => {
				const problem = checkForm(formData);
				if (problem) {
					cancel();
					message = null;
					checkError = problem;
					const id = INPUT_FOR[problem.field];
					if (id) document.getElementById(id)?.focus();
					return;
				}
				return handled((result) => {
					// Creating, saving or shipping an update closes the popup.
					open = false;
					return updating
						? 'Update shipped! Reviewers will look at the new work.'
						: afterSave(result);
				});
			}}
		>
			<input type="hidden" name="id" value={editing?.id ?? ''} />
			<input type="hidden" name="screenshotUrl" value={screenshotUrl} />
			{#each selectedTags as tag (tag)}<input
					type="hidden"
					name="hackatimeProjects"
					value={tag}
				/>{/each}
			<fieldset
				disabled={readOnly || busy}
				style="border: none; padding: 0; margin: 0; display: contents;"
			>
				{#if updating && editing}
					{#if retry}
						<div class="retry-note">
							<span class="v-badge small">v{nextVersion(editing)}</span>
							<p>
								<strong>Picking up from v{retry.ship}, which wasn't approved.</strong>
								Everything you wrote for it is filled in below. Change what's needed and ship it again.
								{#if retry.note}<span class="retry-quote">“{retry.note}”</span>{/if}
							</p>
						</div>
					{/if}
					<p class="readonly-note">
						You've logged {fmtHours(Math.floor(editing.newSeconds / 360) / 10)} since this was approved.
						Reviewers look at the new work only, and the hours approved before still count.
					</p>
				{/if}

				<div class="form-group">
					<span class="label">Screenshot</span>
					{#if readOnly}
						{#if screenshotUrl}
							<img class="readonly-shot" src={screenshotUrl} alt="Screenshot of {editing?.title}" />
						{:else}
							<p class="hint">No screenshot.</p>
						{/if}
					{:else}
						<div
							class="screenshot-dropzone"
							class:field-bad={errField === 'shot'}
							class:dragover={dragging}
							class:drop-empty={!screenshotUrl}
							role="button"
							tabindex="0"
							aria-label="Upload a screenshot"
							onclick={() => fileInput?.click()}
							onkeydown={(e) => (e.key === 'Enter' || e.key === ' ') && fileInput?.click()}
							ondragenter={(e) => {
								e.preventDefault();
								dragging = true;
							}}
							ondragover={(e) => {
								e.preventDefault();
								dragging = true;
							}}
							ondragleave={() => (dragging = false)}
							ondrop={(e) => {
								e.preventDefault();
								dragging = false;
								void upload(e.dataTransfer?.files[0]);
							}}
						>
							<input
								bind:this={fileInput}
								type="file"
								accept="image/png,image/jpeg,image/webp"
								hidden
								onchange={(e) => void upload(e.currentTarget.files?.[0])}
							/>
							{#if screenshotUrl}
								<div style="position: relative; width: 100%; text-align: center;">
									<img class="preview" src={screenshotUrl} alt="Screenshot preview" />
									{#if !readOnly}
										<button
											type="button"
											class="btn btn-secondary remove"
											onclick={(e) => {
												e.stopPropagation();
												screenshotUrl = '';
											}}
										>
											Remove
										</button>
									{/if}
								</div>
							{:else}
								<div
									style="display: flex; flex-direction: column; align-items: center; gap: 6px; pointer-events: none;"
								>
									<img class="drop-icon" src="/images/gallery-plus.png" alt="" />
									<div
										style="font-family: 'Fredoka', sans-serif; font-weight: 700; font-size: 14px; color: var(--ink);"
									>
										{uploading ? 'Uploading…' : 'Add a screenshot'}
									</div>
									<div style="font-size: 11.5px; color: var(--brown-ink);">
										Click, drop a file here, or paste one. A still PNG, JPG or WebP, up to 5 MB.
									</div>
								</div>
							{/if}
						</div>
					{/if}
					{#if errField === 'shot'}<p class="field-error">{fieldError?.text}</p>{/if}
				</div>

				<div class="form-group">
					<label for="p-title">Title <span class="req">*</span></label>
					<input
						id="p-title"
						aria-invalid={errField === 'title' || undefined}
						name="title"
						class="form-control"
						placeholder="e.g. Protogen Visor Firmware"
						required
						maxlength="200"
						value={source?.title ?? ''}
					/>
					{#if errField === 'title'}<p class="field-error">{fieldError?.text}</p>{/if}
				</div>
				<div class="form-group">
					<label for="p-desc">Description</label>
					<textarea
						id="p-desc"
						aria-invalid={errField === 'desc' || undefined}
						name="description"
						class="form-control"
						rows="3"
						maxlength="5000"
						placeholder="What does your project do? How does it connect to the animal theme?"
						>{source?.description ?? ''}</textarea
					>
					{#if errField === 'desc'}<p class="field-error">{fieldError?.text}</p>{/if}
				</div>
				{#if isUpdate}
					<!-- An update is the same kind of project its earlier ships were. -->
					<input type="hidden" name="track" value={track} />
				{:else}
					<div class="form-group">
						<label for="p-track">Project type</label>
						<select id="p-track" name="track" class="form-control" bind:value={track}>
							<option value="software">Software (a site, game, bot, app or tool)</option>
							<option value="hardware">Hardware (a gadget, PCB or CAD model)</option>
						</select>
						{#if track === 'hardware'}
							<p class="hint">
								People can't try hardware through a link, so your demo can be a video of it working.
							</p>
						{/if}
					</div>
				{/if}
				<div class="link-fields">
					<div class="form-group">
						<label for="p-repo">Code link</label>
						<input
							id="p-repo"
							aria-invalid={errField === 'repo' || undefined}
							name="repoUrl"
							type="url"
							class="form-control"
							placeholder="https://github.com/..."
							value={source?.repoUrl ?? ''}
						/>
						{#if errField === 'repo'}<p class="field-error">{fieldError?.text}</p>{/if}
					</div>
					<div class="form-group">
						<label for="p-demo">{track === 'hardware' ? 'Demo video link' : 'Playable link'}</label>
						<input
							id="p-demo"
							aria-invalid={errField === 'demo' || undefined}
							name="demoUrl"
							type="url"
							class="form-control"
							placeholder={track === 'hardware'
								? 'A video of it working'
								: 'A site or download people can try'}
							value={source?.demoUrl ?? ''}
						/>
						{#if errField === 'demo'}<p class="field-error">{fieldError?.text}</p>{/if}
					</div>
				</div>

				<div class="form-group">
					<div class="tags-head">
						<span class="label">Hackatime projects</span>
						{#if viewer.hackatime.connected || selectedTags.length}
							<span class="hours-total">{fmtHours(selectedHours)} tracked in total</span>
						{/if}
					</div>
					{#if !viewer.hackatime.connected && !tagOptions.length}
						<div class="connect-box">
							<span>Connect Hackatime to pick which tracked projects count toward this one.</span>
							{#if !readOnly}
								<a href={resolve('/auth/hackatime')} class="btn btn-primary btn-small">
									Connect Hackatime
								</a>
							{/if}
						</div>
					{:else}
						<div class="tag-list" class:field-bad={errField === 'tags'}>
							{#each tagOptions as option (option.name)}
								<label class="tag-row">
									<span style="display: flex; align-items: center; gap: 8px; min-width: 0;">
										<input
											type="checkbox"
											disabled={isUpdate}
											checked={selectedTags.some(
												(t) => t.toLowerCase() === option.name.toLowerCase()
											)}
											onchange={(e) => toggleTag(option.name, e.currentTarget.checked)}
										/>
										<span class="tag-name">{option.name}</span>
									</span>
									<span class="tag-hours">{fmtHours(option.hours)}</span>
								</label>
							{:else}
								<div class="hint" style="padding: 6px; text-align: center;">
									No tracked time since {data.event.startDate} yet.
								</div>
							{/each}
						</div>
						<p class="hint">
							{isUpdate
								? 'An update is counted on the same Hackatime projects as before.'
								: `Only time tracked since ${data.event.startDate} counts.`}
						</p>
					{/if}
					{#if errField === 'tags'}<p class="field-error">{fieldError?.text}</p>{/if}
				</div>

				<div class="form-group">
					<label for="p-ai">How did you use AI?</label>
					<textarea
						id="p-ai"
						name="aiDeclaration"
						class="form-control"
						rows="2"
						maxlength="5000"
						placeholder="Write &quot;none&quot; if you didn't."
						>{source?.aiDeclaration ?? ''}</textarea
					>
					{#if !isUpdate}
						<label class="check-row">
							<input type="checkbox" name="isPriorProject" bind:checked={isPrior} />
							<span>
								This project was started before the event, or was <strong>
									previously shipped
								</strong> to a Hack Club event.
							</span>
						</label>
						{#if isPrior}
							<div class="form-group" style="margin-top: 8px;">
								<label for="p-update">What did you add? <span class="req">*</span></label>
								<textarea
									id="p-update"
									aria-invalid={errField === 'update' || undefined}
									name="updateDescription"
									class="form-control"
									rows="2"
									maxlength="5000"
									required
									placeholder="What did you update and why?"
									>{editing?.updateDescription ?? ''}</textarea
								>
								{#if errField === 'update'}<p class="field-error">{fieldError?.text}</p>{/if}
							</div>
						{/if}
					{/if}
				</div>
				{#if isUpdate}
					<input type="hidden" name="isPriorProject" value={isPrior ? 'on' : ''} />
					<div class="form-group">
						<label for="p-update">What's new since the last ship? <span class="req">*</span></label>
						<textarea
							id="p-update"
							aria-invalid={errField === 'update' || undefined}
							name="updateDescription"
							class="form-control"
							rows="3"
							maxlength="5000"
							required
							placeholder="What did you add or change?"
							>{updating
								? (retry?.updateDescription ?? '')
								: (editing?.updateDescription ?? '')}</textarea
						>
						{#if errField === 'update'}<p class="field-error">{fieldError?.text}</p>{/if}
					</div>
				{/if}

				<div class="form-group">
					<label for="p-note">
						Notes for reviewers <span style="font-weight: 400; color: var(--text-5);">
							(optional)
						</span>
					</label>
					<textarea
						id="p-note"
						name="reviewerNote"
						class="form-control"
						rows="2"
						maxlength="2000"
						placeholder="Test logins, how to run it, what to try first"
						>{source?.reviewerNote ?? ''}</textarea
					>
				</div>
			</fieldset>
		</form>
	{/if}

	{#if message && !(errField && !message.ok)}
		<div
			bind:this={messageEl}
			role={message.ok ? 'status' : 'alert'}
			class="form-message"
			class:bad={!message.ok}
		>
			{#if !message.ok}<svg viewBox="0 0 20 20" aria-hidden="true">
					<path
						fill="currentColor"
						d="M10 1.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17Zm-.9 4.2h1.8v5.6H9.1V5.7Zm0 7h1.8v1.8H9.1v-1.8Z"
					/>
				</svg>{/if}{message.text}
		</div>
	{/if}

	{#snippet footer()}
		{#if editing && !updating && canDelete(editing)}
			<form
				method="POST"
				action="?/delete"
				use:enhance={() =>
					handled(() => {
						open = false;
						return 'Project deleted.';
					})}
				onsubmit={confirmDelete}
			>
				<input type="hidden" name="id" value={editing.id} />
				<button type="submit" class="btn-text danger-text" disabled={busy || paused}>
					Delete project
				</button>
			</form>
		{:else}
			<span></span>
		{/if}
		<div class="footer-actions">
			<button class="btn btn-secondary" type="button" onclick={() => (open = false)}>
				{readOnly ? 'Close' : 'Cancel'}
			</button>
			{#if updating}
				<button
					class="btn btn-primary"
					type="submit"
					form="project-form"
					disabled={busy ||
						uploading ||
						paused ||
						!data.event.submissionsOpen ||
						Boolean(viewer.eligibilityProblem)}
					title={viewer.eligibilityProblem ?? undefined}
				>
					Ship update
				</button>
			{:else if readOnly && editing && canShipUpdate(editing)}
				{@const project = editing}
				<button class="btn btn-primary" type="button" onclick={() => openProject(project, true)}>
					{notApproved(project) ? `Rework it as v${nextVersion(project)}` : 'Ship an update'}
				</button>
			{:else if !readOnly}
				<button
					class="btn {canShip ? 'btn-secondary' : 'btn-primary'}"
					type="submit"
					form="project-form"
					disabled={busy || uploading}
				>
					{editing ? 'Save' : 'Create project'}
				</button>
			{/if}
			{#if canShip && editing && !updating}
				<form
					method="POST"
					action="?/submit"
					use:enhance={() => handled(() => 'Shipped! Reviewers will take a look soon.')}
				>
					<input type="hidden" name="id" value={editing.id} />
					<button
						class="btn btn-primary"
						type="submit"
						disabled={busy ||
							paused ||
							!data.event.submissionsOpen ||
							Boolean(viewer.eligibilityProblem)}
						title={viewer.eligibilityProblem ?? undefined}
					>
						Ship it
					</button>
				</form>
			{/if}
		</div>
	{/snippet}
</Modal>

<style>
	/* The idea machine as a tile among the projects, and the panel it grows into. */
	.grid-anchor {
		position: relative;
	}
	.idea-tile {
		align-items: center;
		justify-content: center;
		text-align: center;
		gap: 8px;
		min-height: 260px;
	}
	.idea-tile.away {
		visibility: hidden;
	}
	/* A square box, so the two Rex pictures (different shapes) leave the headings level. */
	.idea-tile img {
		width: clamp(90px, 9cqw, 130px);
		aspect-ratio: 1;
		object-fit: contain;
		margin-bottom: 4px;
	}
	.idea-tile h3 {
		font-family: 'main', cursive, sans-serif;
		font-weight: normal;
		letter-spacing: 0.5px;
		font-size: clamp(20px, 1.9cqw, 26px);
		margin: 0;
	}
	.idea-tile p {
		margin: 0 0 6px;
		max-width: 30ch;
		font-size: 14px;
		color: var(--text-2);
	}
	.idea-panel {
		position: absolute;
		z-index: 2;
		height: var(--tile-h);
		overflow: hidden;
		background-color: var(--paper);
		border: 2px solid var(--ink);
		border-radius: 15px;
		box-shadow: 0 4px 0 rgba(var(--shadow-rgb), 0.12);
		transition:
			left var(--grow) cubic-bezier(0.3, 0.7, 0.2, 1),
			right var(--grow) cubic-bezier(0.3, 0.7, 0.2, 1);
		container: idea / inline-size;
	}
	.idea-panel:focus {
		outline: none;
	}
	.idea-panel.open {
		height: auto;
		min-height: var(--tile-h);
		overflow: visible;
	}
	.idea-panel-body {
		padding: 18px 20px 20px;
		opacity: 0;
		transition: opacity 0.2s ease;
	}
	/* Keep the two headings clear of the cross. */
	.idea-panel-body :global(header),
	.idea-panel-body :global(.result h4) {
		padding-right: 30px;
	}
	.idea-panel.open .idea-panel-body {
		opacity: 1;
	}
	/* The same plain cross as the popups. */
	.idea-close {
		position: absolute;
		top: 12px;
		right: 14px;
		z-index: 1;
		padding: 4px;
		border: none;
		background: transparent;
		color: var(--ink);
		font-size: 22px;
		font-weight: 700;
		line-height: 1;
		cursor: pointer;
	}
	.idea-close:focus-visible {
		outline: 3px solid var(--accent);
		outline-offset: 2px;
	}
	@media (prefers-reduced-motion: reduce) {
		.idea-panel,
		.idea-panel-body {
			transition: none;
		}
	}

	/* The idea machine under "no projects yet". */
	.project-view {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	.view-text {
		margin: 0;
		white-space: pre-wrap;
		font-size: 14px;
		line-height: 1.5;
		color: var(--text-1b);
	}
	.view-links {
		display: flex;
		gap: 14px;
		font-weight: 700;
		font-size: 14px;
	}
	.view-links a {
		color: var(--ink);
	}
	.view-facts {
		display: grid;
		grid-template-columns: max-content 1fr;
		gap: 6px 14px;
		margin: 0;
		font-size: 13.5px;
	}
	.view-facts dt {
		font-weight: 700;
		color: var(--ink);
	}
	.view-facts dd {
		margin: 0;
		color: var(--text-2);
	}
	.view-facts dd.long {
		white-space: pre-wrap;
	}
	/* Versions: a rail of numbered badges down the left, one card per version, newest first. */
	.versions {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.version {
		position: relative;
		display: grid;
		grid-template-columns: 40px minmax(0, 1fr);
		gap: 10px;
	}
	/* The line that joins one badge to the next. */
	.version:not(:last-child) .v-rail::after {
		content: '';
		position: absolute;
		left: 19px;
		top: 34px;
		bottom: -14px;
		border-left: 2px dashed light-dark(#cdbba9, #56483d);
	}
	.v-badge {
		position: relative;
		z-index: 1;
		display: flex;
		align-items: center;
		justify-content: center;
		width: 40px;
		height: 30px;
		border: 2px solid var(--ink);
		border-radius: 999px;
		background: var(--paper);
		font-family: 'Fredoka', sans-serif;
		font-weight: 700;
		font-size: 13px;
		line-height: 1;
		color: var(--ink);
	}
	.version.live .v-badge {
		background: var(--ink);
		color: var(--paper);
	}
	.version.rejected .v-badge {
		border-color: var(--danger);
		color: var(--danger);
	}
	.v-badge.small {
		flex: none;
		width: 36px;
		height: 26px;
		font-size: 12px;
	}
	.v-card {
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 10px;
		border: 2px solid var(--ink);
		border-radius: 12px;
		background: var(--surface-3);
		padding: 12px;
	}
	.version.rejected .v-card {
		border-color: var(--danger);
		background: light-dark(#fffaf7, #302823);
	}
	/* Older versions step back, so the live one and the newest one stand out. */
	.version.approved:not(.live) .v-card {
		border-color: light-dark(#cdbba9, #56483d);
		background: light-dark(#fbf6ef, #2d2621);
	}
	.v-head {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 6px;
	}
	.v-live {
		font-size: 12px;
		font-weight: 700;
		color: light-dark(#2f6b3a, #93dba2);
	}
	.v-live::before {
		content: '';
		display: inline-block;
		width: 7px;
		height: 7px;
		margin-right: 5px;
		border-radius: 50%;
		background: light-dark(#3d8a4b, #86d394);
	}
	.v-date {
		margin-left: auto;
		font-size: 12px;
		font-weight: 600;
		color: light-dark(#8a7d72, #a59789);
	}
	.v-title {
		margin: 0;
		font-family: 'main', cursive, sans-serif;
		font-weight: normal;
		letter-spacing: 0.5px;
		font-size: 18px;
		line-height: 1.2;
		color: var(--ink);
		overflow-wrap: anywhere;
	}
	.v-saved,
	.v-note {
		margin: 0;
		font-size: 12.5px;
		line-height: 1.4;
		color: var(--text-3);
	}
	.v-note {
		font-style: italic;
	}
	.view-facts.totals {
		border-top: 2px solid rgba(var(--ink-rgb), 0.08);
		padding-top: 10px;
	}
	.view-facts:empty {
		display: none;
	}
	.feedback-more {
		display: block;
		margin-top: 2px;
		font-size: 12px;
		font-weight: 600;
		color: var(--text-3);
	}
	.retry-note {
		display: flex;
		align-items: flex-start;
		gap: 10px;
		border: 2px solid var(--danger);
		border-radius: 10px;
		background: light-dark(#fffaf7, #302823);
		padding: 10px 12px;
		font-size: 13px;
		line-height: 1.4;
		color: var(--ink);
	}
	.retry-note p {
		margin: 0;
	}
	.retry-quote {
		display: block;
		margin-top: 4px;
		font-style: italic;
		color: var(--text-3);
	}
	@media (max-width: 480px) {
		.version {
			grid-template-columns: 34px minmax(0, 1fr);
			gap: 8px;
		}
		.v-badge {
			width: 34px;
			height: 26px;
			font-size: 12px;
		}
		.version:not(:last-child) .v-rail::after {
			left: 16px;
			top: 30px;
		}
		.v-card {
			padding: 10px;
		}
	}
	.footer-actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 8px;
	}
	.btn-text {
		background: none;
		border: none;
		padding: 6px 2px;
		font: inherit;
		font-size: 13px;
		font-weight: 600;
		cursor: pointer;
		text-decoration: underline;
		text-underline-offset: 3px;
	}
	.danger-text {
		color: var(--danger);
	}
	.danger-text:hover:not(:disabled) {
		color: light-dark(#7a1f1f, #ffb0a8);
	}
	.btn-text:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
	#project-form {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	.shot {
		width: 100%;
		aspect-ratio: 16 / 9;
		border-radius: 10px;
		overflow: hidden;
		border: 2px solid var(--ink);
		background: var(--paper);
		display: flex;
		align-items: center;
		justify-content: center;
		cursor: pointer;
		padding: 0;
	}
	.shot img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	/* No screenshot: the site's leopard print with the project's initial on a tag, so it reads
	   as a cover rather than a missing image. */
	.shot-empty {
		background: var(--paper) var(--spots) center / 320px auto;
	}
	.shot-letter {
		width: 58px;
		height: 58px;
		border-radius: 50%;
		border: 2px solid var(--ink);
		background: var(--paper);
		box-shadow: 0 3px 0 rgba(var(--shadow-rgb), 0.15);
		display: flex;
		align-items: center;
		justify-content: center;
		font-family: 'main', cursive, sans-serif;
		font-size: 28px;
		line-height: 1;
		color: var(--ink);
		text-transform: uppercase;
	}
	.card-body {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.card-head {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 12px;
	}
	.card-title {
		font-family: 'main', cursive, sans-serif;
		font-weight: normal;
		letter-spacing: 0.5px;
		font-size: 21px;
		line-height: 1.2;
		color: var(--ink);
		margin: 0;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.clamp {
		font-size: 13.5px;
		color: var(--text-2);
		margin: 0;
		line-height: 1.5;
		display: -webkit-box;
		line-clamp: 3;
		-webkit-line-clamp: 3;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.clamp.muted {
		color: light-dark(#8a7d72, #a59789);
		font-style: italic;
	}
	.card-meta {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 0;
		font-size: 13px;
		font-weight: 600;
		color: var(--text-3);
	}
	.card-meta span + span::before {
		content: '·';
		margin: 0 8px;
	}
	.card-foot {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 6px;
		margin-top: auto;
		padding-top: 8px;
		border-top: 2px solid rgba(var(--ink-rgb), 0.08);
	}
	.feedback {
		font-size: 13px;
		line-height: 1.4;
		border: 2px solid var(--ink);
		box-shadow: inset 4px 0 0 var(--accent);
		padding: 8px 10px 8px 14px;
		border-radius: 10px;
		color: var(--ink);
	}
	.link {
		font-size: 13px;
		font-weight: 600;
		color: var(--ink);
		text-decoration: underline;
		text-underline-offset: 2px;
	}
	.label {
		font-weight: 600;
		font-size: 13px;
		color: var(--ink);
	}
	.hint {
		font-size: 12.5px;
		color: var(--text-3);
		margin: 0;
	}
	.readonly-note {
		margin: 0;
		font-size: 13px;
		line-height: 1.4;
		border: 2px solid var(--ink);
		border-radius: 10px;
		padding: 8px 12px;
		background: var(--fill);
	}
	.readonly-shot {
		width: 100%;
		max-height: 220px;
		object-fit: contain;
		border: 2px solid var(--ink);
		border-radius: 10px;
		background: var(--paper);
	}
	.req {
		color: var(--danger);
	}
	#project-form fieldset:disabled .req {
		display: none;
	}
	#project-form fieldset:disabled .form-control::placeholder {
		color: transparent;
	}
	#project-form fieldset:disabled .form-control {
		background: var(--fill);
		border-color: light-dark(#e3d5c6, #483d35);
		color: var(--text-2);
		resize: none;
	}
	.tags-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 12px;
	}
	.hours-total {
		font-size: 13px;
		font-weight: 600;
		color: var(--text-2);
		font-variant-numeric: tabular-nums;
	}
	.connect-box {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		font-size: 13px;
		line-height: 1.4;
		color: var(--text-2);
		border: 2px solid var(--ink);
		border-radius: 12px;
		padding: 10px 12px;
	}
	.tag-list {
		background: var(--surface-3);
		border: 2px solid var(--ink);
		border-radius: 12px;
		padding: 8px 10px;
		max-height: 150px;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.tag-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 6px 10px;
		background: var(--paper);
		border: 1.5px solid light-dark(#d9c7b8, #52463c);
		border-radius: 8px;
		cursor: pointer;
		user-select: none;
	}
	.tag-row input,
	.check-row input {
		accent-color: var(--ink);
		width: 16px;
		height: 16px;
		flex-shrink: 0;
	}
	.tag-name {
		font-weight: 600;
		font-size: 13px;
		color: var(--ink);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.tag-hours {
		font-weight: 600;
		font-size: 13px;
		white-space: nowrap;
	}
	.check-row {
		display: flex;
		align-items: flex-start;
		gap: 8px;
		margin-top: 10px;
		font-size: 13px;
		font-weight: 400 !important;
		line-height: 1.4;
		cursor: pointer;
	}
	.check-row input {
		margin-top: 2px;
	}
	.remove {
		position: absolute;
		top: 6px;
		right: 6px;
		font-size: 11px;
		padding: 3px 8px;
		background: rgba(var(--paper-rgb), 0.92);
	}
	.form-message {
		display: flex;
		align-items: flex-start;
		gap: 6px;
		margin-top: 10px;
		font-size: 13px;
		font-weight: 600;
		line-height: 1.4;
		color: var(--ink);
		scroll-margin-bottom: 12px;
	}
	.form-message.bad {
		color: var(--danger);
	}
	.form-message svg {
		flex: none;
		width: 15px;
		height: 15px;
		margin-top: 1px;
	}
	[aria-invalid='true'],
	.field-bad {
		border-color: var(--danger) !important;
		box-shadow: 0 0 0 3px rgba(var(--danger-rgb), 0.14);
	}
	/* Phones show one card per row, so a 16:9 cover was ~180px tall and the feed was mostly
	   leopard print. A flatter cover keeps it to ~120px. */
	@media (max-width: 820px) {
		.shot {
			aspect-ratio: 3 / 1;
		}
	}
	.link-fields {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		gap: 10px;
	}
	/* Side by side, each field is ~155px on a phone and cuts the URL off. */
	@media (max-width: 560px) {
		.link-fields {
			grid-template-columns: minmax(0, 1fr);
			gap: 16px;
		}
	}
	.field-error {
		margin: 2px 0 0;
		font-size: 12.5px;
		font-weight: 600;
		color: var(--danger);
	}
</style>
