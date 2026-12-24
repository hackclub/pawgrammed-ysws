<script lang="ts">
	import { SvelteSet } from 'svelte/reactivity';
	import { fmtHours } from '#lib/forms.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let query = $state('');
	const brokenShots = new SvelteSet<string>();

	const filtered = $derived.by(() => {
		const q = query.toLowerCase().trim();
		if (!q) return data.projects;
		return data.projects.filter(
			(p) =>
				p.title.toLowerCase().includes(q) ||
				p.description.toLowerCase().includes(q) ||
				p.makerName.toLowerCase().includes(q)
		);
	});

	const totalHours = $derived(data.projects.reduce((sum, p) => sum + p.hoursApproved, 0));

	/** Links come from makers, so only allow real web links. */
	const safeUrl = (url: string) => (/^https?:\/\//i.test(url) ? url : '');
</script>

<div style="display: flex; flex-direction: column; gap: 14px; width: 100%;">
	<div class="pane-actions">
		<p class="grow">
			{#if data.projects.length}
				{data.projects.length}
				{data.projects.length === 1 ? 'project' : 'projects'} shipped so far, {fmtHours(totalHours)} of
				code between them.
			{:else}
				Shipped projects from everyone show up here.
			{/if}
		</p>
		<input
			type="search"
			bind:value={query}
			placeholder="Search projects or makers"
			aria-label="Search projects or makers"
			class="form-control explore-search"
		/>
	</div>

	<div class="project-grid">
		{#each filtered as p (p.id)}
			<article class="project-card">
				<div class="shot" class:shot-empty={!p.screenshotUrl || brokenShots.has(p.id)}>
					{#if p.screenshotUrl && !brokenShots.has(p.id)}
						<img
							src={p.screenshotUrl}
							alt="Screenshot of {p.title}"
							loading="lazy"
							onerror={() => brokenShots.add(p.id)}
						/>
					{:else}
						<span class="shot-letter" aria-hidden="true">{(p.title || '?').trim().charAt(0)}</span>
					{/if}
				</div>
				<h3 class="card-title">{p.title || 'Untitled'}</h3>
				<div class="maker">
					<img src={p.makerAvatar} alt="" />
					<span>by {p.makerName}</span>
				</div>
				{#if p.description}<p class="desc">{p.description}</p>{/if}
				<div class="card-foot">
					<span
						class="hours"
						title={p.hackatimeProjects.length
							? `Hackatime: ${p.hackatimeProjects.join(', ')}`
							: undefined}
					>
						{fmtHours(p.hoursApproved)} approved
					</span>
					<!-- eslint-disable svelte/no-navigation-without-resolve -- external maker links -->
					<div style="display: flex; gap: 6px;">
						{#if safeUrl(p.repoUrl)}
							<a
								href={safeUrl(p.repoUrl)}
								target="_blank"
								rel="noopener"
								class="btn btn-secondary btn-small"
							>
								Code ↗
							</a>
						{/if}
						{#if safeUrl(p.demoUrl)}
							<a
								href={safeUrl(p.demoUrl)}
								target="_blank"
								rel="noopener"
								class="btn btn-primary btn-small"
							>
								Try it ↗
							</a>
						{/if}
					</div>
					<!-- eslint-enable svelte/no-navigation-without-resolve -->
				</div>
			</article>
		{:else}
			<div class="empty-state">
				<img src="/images/rex-tired.png" alt="" />
				{#if data.closed}
					<h3>explore is closed</h3>
					<p>Approved projects will show up here again soon.</p>
				{:else if data.projects.length}
					<h3>no matches</h3>
					<p>Nothing matches “{query}”. Try a project name or a maker.</p>
				{:else}
					<h3>nothing shipped yet</h3>
					<p>Ship the first project and it'll sit right here for everyone to see.</p>
				{/if}
			</div>
		{/each}
	</div>
</div>

<style>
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
	.card-title {
		font-family: 'main', cursive, sans-serif;
		font-weight: normal;
		letter-spacing: 0.5px;
		font-size: 21px;
		line-height: 1.2;
		margin: 4px 0 0;
		color: var(--ink);
		overflow-wrap: anywhere;
	}
	.maker {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 13px;
		color: var(--text-2);
	}
	.maker img {
		width: 22px;
		height: 22px;
		border-radius: 50%;
		border: 1.5px solid var(--ink);
		object-fit: contain;
		background: var(--paper);
	}
	.desc {
		font-size: 13.5px;
		color: var(--text-2);
		margin: 0;
		line-height: 1.45;
		display: -webkit-box;
		-webkit-line-clamp: 3;
		line-clamp: 3;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.card-foot {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 8px;
		margin-top: auto;
		padding-top: 8px;
		border-top: 2px solid rgba(var(--ink-rgb), 0.08);
	}
	.hours {
		font-size: 13px;
		font-weight: 600;
		color: var(--text-2);
	}
	/* Phones show one card per row, so a 16:9 cover was ~180px tall and the feed was mostly
	   leopard print. A flatter cover keeps it to ~120px. */
	@media (max-width: 820px) {
		.shot {
			aspect-ratio: 3 / 1;
		}
	}
	.explore-search {
		width: 220px;
	}
	@media (max-width: 820px) {
		.explore-search {
			width: 100%;
		}
	}
</style>
