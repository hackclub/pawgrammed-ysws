<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { SvelteSet } from 'svelte/reactivity';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let query = $state('');
	let refreshing = $state(false);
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
	const totalPaws = $derived(data.projects.reduce((sum, p) => sum + p.paws, 0));

	/** Links come from makers, so only allow real web links. */
	const safeUrl = (url: string) => (/^https?:\/\//i.test(url) ? url : '');

	async function refresh() {
		refreshing = true;
		await invalidateAll();
		refreshing = false;
	}
</script>

<div style="display: flex; flex-direction: column; gap: 12px; width: 100%;">
	<div
		style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;"
	>
		<div>
			<h2 class="pane-heading">Explore Community Projects</h2>
			<p style="font-size: 13px; color: #6a5e56; margin: 2px 0 0;">
				Discover animal software, games, hardware, and bots built by makers across Hack Club.
			</p>
		</div>
		<div style="display: flex; gap: 8px; align-items: center;">
			<input
				type="search"
				bind:value={query}
				placeholder="Search projects or makers..."
				aria-label="Search projects or makers"
				class="form-control"
				style="font-size: 12px; padding: 6px 12px; width: 220px;"
			/>
			<button
				type="button"
				class="btn btn-secondary"
				onclick={refresh}
				disabled={refreshing}
				aria-label="Refresh"
				title="Refresh"
			>
				↻
			</button>
		</div>
	</div>

	<div class="fulfil-stats-row" style="margin-bottom: 2px;">
		<div class="fulfil-stat-card">
			<span class="fulfil-stat-num">{data.projects.length}</span>
			<span class="fulfil-stat-label">Shipped Projects</span>
		</div>
		<div class="fulfil-stat-card">
			<span class="fulfil-stat-num" style="color: #1e7e34;">{totalHours.toFixed(1)}h</span>
			<span class="fulfil-stat-label">Total Hours Coded</span>
		</div>
		<div class="fulfil-stat-card">
			<span class="fulfil-stat-num" style="color: #ff8c37;">
				<img src="/images/paw-print-icon.png" class="paw-icon" alt="" />
				{totalPaws}
			</span>
			<span class="fulfil-stat-label">Paws Earned</span>
		</div>
	</div>

	<div class="project-grid">
		{#each filtered as p (p.id)}
			<div class="project-card">
				<div class="shot" class:shot-empty={!p.screenshotUrl || brokenShots.has(p.id)}>
					{#if p.screenshotUrl && !brokenShots.has(p.id)}
						<img
							src={p.screenshotUrl}
							style="width: 100%; height: 100%; object-fit: cover;"
							alt="Screenshot of {p.title}"
							loading="lazy"
							onerror={() => brokenShots.add(p.id)}
						/>
					{:else}
						<img src="/images/gallery-plus.png" alt="" />
					{/if}
				</div>
				<div style="display: flex; align-items: center; gap: 8px; margin-bottom: 2px;">
					<img
						src={p.makerAvatar}
						style="width: 24px; height: 24px; border-radius: 50%; border: 1.5px solid #211d1b; object-fit: contain; background: #fff8f0;"
						alt=""
					/>
					<span style="font-size: 12px; font-weight: 700; color: #211d1b;">{p.makerName}</span>
				</div>
				<div
					style="font-family: 'Fredoka', sans-serif; font-weight: 700; font-size: 18px; color: #211d1b; line-height: 1.25;"
				>
					{p.title || 'Untitled'}
				</div>
				<p class="desc">{p.description || 'Community creation.'}</p>
				<div
					style="display: flex; justify-content: space-between; align-items: center; margin-top: auto; padding-top: 6px; border-top: 1px dashed #e2d2c3;"
				>
					<span
						style="font-size: 11.5px; color: #7a6e66; display: inline-flex; align-items: center; gap: 4px;"
						title={p.hackatimeProjects.length
							? `Hackatime: ${p.hackatimeProjects.join(', ')}`
							: undefined}
					>
						<svg
							width="11"
							height="11"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="2"
							aria-hidden="true"
						>
							<circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" />
						</svg>
						{p.hoursApproved.toFixed(1)}h approved
					</span>
					<!-- eslint-disable svelte/no-navigation-without-resolve -- external maker links -->
					<div style="display: flex; gap: 8px;">
						{#if safeUrl(p.repoUrl)}
							<a
								href={safeUrl(p.repoUrl)}
								target="_blank"
								rel="noopener"
								class="btn btn-secondary"
								style="font-size: 11px; padding: 3px 8px; text-decoration: none;"
							>
								Repo
							</a>
						{/if}
						{#if safeUrl(p.demoUrl)}
							<a
								href={safeUrl(p.demoUrl)}
								target="_blank"
								rel="noopener"
								class="btn btn-primary"
								style="font-size: 11px; padding: 3px 8px; text-decoration: none;"
							>
								Demo &rarr;
							</a>
						{/if}
					</div>
					<!-- eslint-enable svelte/no-navigation-without-resolve -->
				</div>
			</div>
		{:else}
			<div style="text-align: center; color: #888; padding: 36px; grid-column: 1 / -1;">
				{data.projects.length
					? 'No projects match your search yet!'
					: 'No shipped projects yet. Be the first!'}
			</div>
		{/each}
	</div>
</div>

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
	.desc {
		font-size: 12.5px;
		color: #6a5e56;
		margin: 0;
		line-height: 1.4;
		display: -webkit-box;
		-webkit-line-clamp: 3;
		line-clamp: 3;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
</style>
