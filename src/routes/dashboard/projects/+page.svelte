<script lang="ts">
	import { applyAction, deserialize, enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import Modal from '#lib/components/Modal.svelte';
	import type { ProjectView } from '#lib/types.ts';
	import { resolve } from '$app/paths';
	import { textOr } from '#lib/forms.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const viewer = $derived(data.viewer);

	const STATUS: Record<ProjectView['status'], { label: string; cls: string }> = {
		draft: { label: 'Draft', cls: 'draft' },
		submitted: { label: 'Pending Review', cls: 'submitted' },
		approved: { label: 'Approved', cls: 'approved' },
		changes_requested: { label: 'Changes Requested', cls: 'changes_requested' },
		rejected: { label: 'Rejected', cls: 'rejected' }
	};

	// --- project popup state ---
	let open = $state(false);
	let editing = $state<ProjectView | null>(null);
	let screenshotUrl = $state('');
	let selectedTags = $state<string[]>([]);
	let isPrior = $state(false);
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
		[/code link/i, 'repo'],
		[/playable link/i, 'demo'],
		[/hackatime project/i, 'tags'],
		[/what you added/i, 'update']
	];
	const badField = $derived(
		message && !message.ok ? (FIELD_FOR.find(([re]) => re.test(message!.text))?.[1] ?? null) : null
	);

	// Errors show at the bottom of the popup, so bring them into view.
	$effect(() => {
		if (message && !message.ok && messageEl)
			messageEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
	});

	const readOnly = $derived(
		editing !== null && ['submitted', 'approved', 'rejected'].includes(editing.status)
	);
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

	function openProject(project: ProjectView | null) {
		editing = project;
		screenshotUrl = project?.screenshotUrl ?? '';
		selectedTags = [...(project?.hackatimeProjects ?? [])];
		isPrior = project?.isPriorProject ?? false;
		message = null;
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

	function confirmDelete(event: SubmitEvent) {
		if (!confirm('Delete this project? This can not be undone.')) event.preventDefault();
	}
</script>

<svelte:window {onpaste} />

<div style="display: flex; flex-direction: column; gap: 12px; width: 100%;">
	<div
		style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;"
	>
		<div>
			<h2 class="pane-heading">Your Projects</h2>
			<p style="font-size: 13px; color: #6a5e56; margin: 2px 0 0;">
				Build and ship animal-themed creations. Log your hours with Hackatime and ship them to earn
				paws.
			</p>
		</div>
		<button type="button" class="btn btn-primary" onclick={() => openProject(null)}>
			+ New Project
		</button>
	</div>

	<div class="project-grid">
		{#each data.projects as p (p.id)}
			{@const st = STATUS[p.status]}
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
						<img src="/images/gallery-plus.png" alt="" />
					{/if}
				</button>
				<div class="card-body">
					<div class="card-head">
						<h3 class="card-title">{p.title}</h3>
						<span class="card-status {st.cls}">
							{p.status === 'approved' ? `Approved · ${p.paws} paws` : st.label}
						</span>
					</div>
					<p class="clamp" class:muted={!p.description}>
						{p.description || 'No description yet.'}
					</p>
					<div class="card-meta">
						<span>{p.hoursLogged.toFixed(1)}h logged</span>
						{#each p.hackatimeProjects as tag (tag)}<span>{tag}</span>{/each}
					</div>
				</div>
				{#if p.noteToMaker && p.status !== 'draft'}
					<div class="feedback"><strong>Review feedback:</strong> {p.noteToMaker}</div>
				{/if}
				<div
					style="display: flex; justify-content: space-between; align-items: center; gap: 6px; margin-top: auto; padding-top: 6px; border-top: 1px dashed #e2d2c3;"
				>
					<div style="display: flex; gap: 8px;">
						{#if p.repoUrl}<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- external link --><a
								href={p.repoUrl}
								target="_blank"
								rel="noopener noreferrer"
								class="link"
							>
								Repo
							</a>{/if}
						{#if p.demoUrl}<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- external link --><a
								href={p.demoUrl}
								target="_blank"
								rel="noopener noreferrer"
								class="link"
							>
								Live Demo
							</a>{/if}
					</div>
					<div style="display: flex; gap: 6px;">
						<button type="button" class="btn btn-secondary small" onclick={() => openProject(p)}>
							{p.status === 'draft' || p.status === 'changes_requested' ? 'Edit' : 'View Details'}
						</button>
						{#if p.status !== 'approved' && p.status !== 'submitted'}
							<form
								method="POST"
								action="?/delete"
								use:enhance={() => handled(() => 'Project deleted.')}
								onsubmit={confirmDelete}
							>
								<input type="hidden" name="id" value={p.id} />
								<button
									type="submit"
									class="btn btn-secondary small"
									style="color: #a33;"
									aria-label="Delete {p.title}"
									title="Delete project"
								>
									✕
								</button>
							</form>
						{/if}
					</div>
				</div>
			</article>
		{:else}
			<div class="empty">
				<p style="font-size: 16px; font-weight: 700; color: #211d1b; margin: 0 0 6px;">
					No projects yet!
				</p>
				<p style="font-size: 13px; color: #7a6e66; margin: 0 0 14px;">
					Start by drafting your animal hack, bot, or costume electronics project.
				</p>
				<button type="button" class="btn btn-primary" onclick={() => openProject(null)}>
					+ Create Your First Project
				</button>
			</div>
		{/each}
	</div>
</div>

<Modal
	{open}
	onclose={() => (open = false)}
	title={editing ? (readOnly ? editing.title : 'Edit Project') : 'Create Project'}
	maxWidth="540px"
>
	<form
		id="project-form"
		method="POST"
		action="?/save"
		use:enhance={() =>
			handled((result) => {
				// Creating or saving closes the popup.
				open = false;
				return afterSave(result);
			})}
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
			<div class="form-group" style="margin-bottom: 2px;">
				<span class="label">Screenshot</span>
				<div
					class="screenshot-dropzone"
					class:field-bad={badField === 'shot'}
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
						accept="image/png,image/jpeg,image/gif,image/webp"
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
								style="font-family: 'Fredoka', sans-serif; font-weight: 700; font-size: 14px; color: #211d1b;"
							>
								{uploading ? 'Uploading…' : 'Upload screenshot'}
							</div>
							<div style="font-size: 11.5px; color: #5c4632;">
								Click to browse, drag &amp; drop, or paste (Ctrl+V). PNG, JPG, GIF or WebP, up to 5
								MB.
							</div>
						</div>
					{/if}
				</div>
			</div>

			<div class="form-group">
				<label for="p-title">Project Title <span style="color: #e53e3e;">*</span></label>
				<input
					id="p-title"
					aria-invalid={badField === 'title' || undefined}
					name="title"
					class="form-control"
					placeholder="e.g. Protogen Visor Firmware"
					required
					maxlength="200"
					value={editing?.title ?? ''}
				/>
			</div>
			<div class="form-group">
				<label for="p-desc">Description</label>
				<textarea
					id="p-desc"
					aria-invalid={badField === 'desc' || undefined}
					name="description"
					class="form-control"
					rows="3"
					maxlength="5000"
					placeholder="What does your project do? How does it connect to the animal theme?"
					>{editing?.description ?? ''}</textarea
				>
			</div>
			<div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px;">
				<div class="form-group">
					<label for="p-repo">GitHub Repo URL</label>
					<input
						id="p-repo"
						aria-invalid={badField === 'repo' || undefined}
						name="repoUrl"
						type="url"
						class="form-control"
						placeholder="https://github.com/..."
						value={editing?.repoUrl ?? ''}
					/>
				</div>
				<div class="form-group">
					<label for="p-demo">Live Demo / Video URL</label>
					<input
						id="p-demo"
						aria-invalid={badField === 'demo' || undefined}
						name="demoUrl"
						type="url"
						class="form-control"
						placeholder="https://..."
						value={editing?.demoUrl ?? ''}
					/>
				</div>
			</div>

			<div class="form-group" style="margin-top: 12px;">
				<div class="tags-head">
					<span class="label" style="margin: 0;">Hackatime Projects</span>
					<span class="hours-total" class:has-time={selectedHours > 0}>
						{selectedHours.toFixed(1)}h tracked
					</span>
				</div>
				{#if !viewer.hackatime.connected}
					<div class="connect-box">
						<div style="font-size: 12px; color: #5c4432; line-height: 1.4; margin-bottom: 6px;">
							Connect Hackatime to pull in the time you've tracked on this project.
						</div>
						<a
							href={resolve('/auth/hackatime')}
							class="btn btn-orange"
							style="font-size: 11.5px; padding: 4px 10px;"
						>
							Connect Hackatime &rarr;
						</a>
					</div>
				{/if}
				<div class="tag-list" class:field-bad={badField === 'tags'}>
					{#each tagOptions as option (option.name)}
						<label class="tag-row">
							<span style="display: flex; align-items: center; gap: 8px; min-width: 0;">
								<input
									type="checkbox"
									checked={selectedTags.some((t) => t.toLowerCase() === option.name.toLowerCase())}
									onchange={(e) => toggleTag(option.name, e.currentTarget.checked)}
								/>
								<span class="tag-name">{option.name}</span>
							</span>
							<span
								style="font-weight: 700; font-size: 12.5px; color: #3c824c; white-space: nowrap;"
							>
								{option.hours.toFixed(1)}h
							</span>
						</label>
					{:else}
						<div style="font-size: 12px; color: #7a6e66; padding: 6px; text-align: center;">
							{viewer.hackatime.connected
								? `No tracked time since ${data.event.startDate} yet.`
								: 'Connect Hackatime to see your projects.'}
						</div>
					{/each}
				</div>
				<div style="font-size: 11px; color: #887a70; margin-top: 4px;">
					Only time tracked since {data.event.startDate} counts.
				</div>
			</div>

			<div class="form-group" style="margin-top: 8px;">
				<label for="p-ai">AI usage declaration</label>
				<textarea
					id="p-ai"
					name="aiDeclaration"
					class="form-control"
					rows="2"
					maxlength="5000"
					placeholder="How did you use AI? Write &quot;None&quot; if you didn't."
					>{editing?.aiDeclaration ?? ''}</textarea
				>
				<label
					style="display: flex; align-items: flex-start; gap: 8px; margin-top: 10px; font-size: 12.5px; font-weight: 400; cursor: pointer;"
				>
					<input
						type="checkbox"
						name="isPriorProject"
						bind:checked={isPrior}
						style="accent-color: #ff8c37; width: 17px; height: 17px; margin-top: 2px;"
					/>
					<span>
						This project was started before the event, or was <strong>previously shipped</strong> to a
						Hack Club event.
					</span>
				</label>
				{#if isPrior}
					<div class="form-group" style="margin-top: 10px;">
						<label for="p-update">What did you add? <span style="color: #e53e3e;">*</span></label>
						<textarea
							id="p-update"
							aria-invalid={badField === 'update' || undefined}
							name="updateDescription"
							class="form-control"
							rows="2"
							maxlength="5000"
							required
							placeholder="What did you update and why?"
							>{editing?.updateDescription ?? ''}</textarea
						>
					</div>
				{/if}
			</div>

			<div class="form-group" style="margin-top: 8px;">
				<label for="p-note">
					Notes for reviewers <span style="font-weight: 400; color: #887a70;">(optional)</span>
				</label>
				<textarea
					id="p-note"
					name="reviewerNote"
					class="form-control"
					rows="2"
					maxlength="2000"
					placeholder="Anything reviewers should know: test logins, how to run it, what to try first."
					>{editing?.reviewerNote ?? ''}</textarea
				>
			</div>
		</fieldset>
	</form>

	{#if message}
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
		{#if canShip && editing}
			<form
				method="POST"
				action="?/submit"
				use:enhance={() => handled(() => 'Shipped! Reviewers will take a look soon.')}
			>
				<input type="hidden" name="id" value={editing.id} />
				<button
					class="btn btn-orange"
					type="submit"
					disabled={busy || !data.event.submissionsOpen || Boolean(viewer.eligibilityProblem)}
					style="font-weight: 700;"
					title={viewer.eligibilityProblem ?? undefined}
				>
					Ship Project &rarr;
				</button>
			</form>
		{:else}
			<span></span>
		{/if}
		<div style="display: flex; gap: 8px;">
			<button class="btn btn-secondary" type="button" onclick={() => (open = false)}>
				{readOnly ? 'Close' : 'Cancel'}
			</button>
			{#if !readOnly}
				<button
					class="btn btn-primary"
					type="submit"
					form="project-form"
					disabled={busy || uploading}
				>
					{editing ? 'Save Project' : 'Create'}
				</button>
			{/if}
		</div>
	{/snippet}
</Modal>

<style>
	.shot {
		width: 100%;
		height: 130px;
		border-radius: 10px;
		overflow: hidden;
		border: 1.5px solid #211d1b;
		background: #fff8f0;
		margin-bottom: 4px;
		display: flex;
		align-items: center;
		justify-content: center;
		color: #7a6e66;
		font-size: 12px;
		font-weight: 600;
		cursor: pointer;
		padding: 0;
	}
	.shot img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.shot-empty {
		background: #d9b895;
	}
	.shot-empty img {
		width: 46px;
		height: 46px;
		object-fit: contain;
		opacity: 0.75;
	}
	.card-body {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 4px 2px 0;
	}
	.card-head {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		gap: 12px;
	}
	.card-title {
		font-family: 'Fredoka', sans-serif;
		font-weight: 700;
		font-size: 20px;
		line-height: 1.2;
		color: #211d1b;
		margin: 0;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.card-status {
		flex-shrink: 0;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-family: 'Fredoka', sans-serif;
		font-size: 13px;
		font-weight: 600;
		color: #8a7d72;
		white-space: nowrap;
	}
	.card-status::before {
		content: '';
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: currentColor;
	}
	.card-status.submitted {
		color: #a06a00;
	}
	.card-status.approved {
		color: #2f7a3e;
	}
	.card-status.changes_requested {
		color: #5b3f8c;
	}
	.card-status.rejected {
		color: #a3343c;
	}
	.clamp {
		font-size: 13.5px;
		color: #5e534b;
		margin: 0;
		line-height: 1.5;
		display: -webkit-box;
		line-clamp: 3;
		-webkit-line-clamp: 3;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.clamp.muted {
		color: #a39488;
		font-style: italic;
	}
	.card-meta {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 0;
		margin-top: 4px;
		font-size: 12.5px;
		font-weight: 500;
		color: #8a7d72;
	}
	.card-meta span + span::before {
		content: '·';
		margin: 0 8px;
		color: #c4b4a6;
	}
	.feedback {
		font-size: 11.5px;
		background: #fff5e6;
		border-left: 3px solid #ff8c37;
		padding: 6px 8px;
		border-radius: 4px;
		color: #8c4500;
	}
	.link {
		font-size: 12px;
		color: #211d1b;
		text-decoration: underline;
	}
	.small {
		font-size: 11.5px;
		padding: 4px 8px;
	}
	.empty {
		text-align: center;
		color: #888;
		padding: 36px 16px;
		grid-column: 1 / -1;
		background: #fffaf2;
		border: 2px dashed #cca98b;
		border-radius: 16px;
	}
	.label {
		font-weight: 700;
		font-size: 13.5px;
		color: #211d1b;
		margin-bottom: 6px;
		display: block;
	}
	.tags-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 12px;
		margin-bottom: 8px;
	}
	.hours-total {
		font-family: 'Fredoka', sans-serif;
		font-size: 13px;
		font-weight: 600;
		color: #8a7d73;
		font-variant-numeric: tabular-nums;
	}
	.hours-total.has-time {
		color: #2f6b3d;
	}
	.connect-box {
		background: #fff4ea;
		border: 2px dashed #e89a58;
		border-radius: 12px;
		padding: 10px 12px;
		margin-bottom: 8px;
	}
	.tag-list {
		background: #fffdf9;
		border: 2px solid #211d1b;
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
		background: #fff8f0;
		border: 1.5px solid #d9c7b8;
		border-radius: 8px;
		cursor: pointer;
		user-select: none;
	}
	.tag-row input {
		accent-color: #ff8c37;
		width: 16px;
		height: 16px;
	}
	.tag-name {
		font-weight: 600;
		font-size: 13px;
		color: #211d1b;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.remove {
		position: absolute;
		top: 6px;
		right: 6px;
		font-size: 11px;
		padding: 3px 8px;
		background: rgba(255, 248, 240, 0.92);
	}
	.form-message {
		display: flex;
		align-items: flex-start;
		gap: 6px;
		margin-top: 10px;
		font-size: 13px;
		font-weight: 600;
		line-height: 1.4;
		color: #1e592f;
		scroll-margin-bottom: 12px;
	}
	.form-message.bad {
		color: #c0392b;
	}
	.form-message svg {
		flex: none;
		width: 15px;
		height: 15px;
		margin-top: 1px;
	}
	[aria-invalid='true'],
	.field-bad {
		border-color: #c0392b !important;
		box-shadow: 0 0 0 3px rgba(192, 57, 43, 0.12);
	}
	.tag-list.field-bad {
		border: 1px solid #c0392b;
		border-radius: 10px;
	}
</style>
