<script lang="ts">
	import { resolve } from '$app/paths';
	import { invalidateAll, replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import type { ProjectView } from '#lib/types.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	type Status = typeof data.status;

	const FILTERS: [Status, string][] = [
		['all', 'All'],
		['submitted', 'In review'],
		['changes_requested', 'Changes requested'],
		['approved', 'Approved'],
		['rejected', 'Rejected'],
		['draft', 'Drafts']
	];

	const STATUS_LABEL: Record<ProjectView['status'], string> = {
		draft: 'Draft',
		submitted: 'In review',
		approved: 'Approved',
		changes_requested: 'Changes requested',
		rejected: 'Rejected'
	};

	let refreshing = $state(false);

	async function refresh() {
		refreshing = true;
		await invalidateAll();
		refreshing = false;
	}

	// --- filters ---
	// svelte-ignore state_referenced_locally
	let statusFilter = $state<Status>(data.status);
	let shipFilter = $state<'all' | 'first' | 'update'>('all');
	let flagFilter = $state<'all' | 'flagged' | 'ineligible' | 'clean'>('all');
	let sort = $state<'oldest' | 'newest' | 'most-hours' | 'fewest-hours' | 'maker'>('oldest');
	let search = $state('');

	type Row = (typeof data.submissions)[number];

	const matchesStatus = (r: Row, s: Status) =>
		s === 'all' ? r.project.status !== 'draft' : r.project.status === s;

	// Ship, flag and search narrow the counts on the status buttons too.
	const scoped = $derived.by(() => {
		const q = search.trim().toLowerCase();
		return data.submissions.filter(({ project: p, maker: m }) => {
			if (shipFilter === 'first' && p.ship > 1) return false;
			if (shipFilter === 'update' && p.ship <= 1) return false;
			if (flagFilter === 'flagged' && !m.hackatimeFlagged) return false;
			if (flagFilter === 'ineligible' && m.yswsEligible) return false;
			if (flagFilter === 'clean' && (m.hackatimeFlagged || !m.yswsEligible)) return false;
			if (!q) return true;
			return [
				p.id,
				p.title,
				p.description,
				p.repoUrl,
				p.demoUrl,
				...p.hackatimeProjects,
				m.name,
				m.email,
				m.slackHandle ?? ''
			]
				.join(' ')
				.toLowerCase()
				.includes(q);
		});
	});

	const counts = $derived(
		Object.fromEntries(
			FILTERS.map(([s]) => [s, scoped.filter((r) => matchesStatus(r, s)).length])
		) as Record<Status, number>
	);

	const time = (iso: string | null) => (iso ? Date.parse(iso) : 0);

	const filtered = $derived.by(() => {
		const rows = scoped.filter((r) => matchesStatus(r, statusFilter));
		switch (sort) {
			case 'newest':
				return rows.toReversed();
			case 'most-hours':
				return rows.toSorted((a, b) => b.project.hoursLogged - a.project.hoursLogged);
			case 'fewest-hours':
				return rows.toSorted((a, b) => a.project.hoursLogged - b.project.hoursLogged);
			case 'maker':
				return rows.toSorted((a, b) => a.maker.name.localeCompare(b.maker.name));
			default:
				// Oldest submission first, so the queue is worked in order; drafts have no date.
				return rows.toSorted(
					(a, b) =>
						(time(a.project.submittedAt) || Infinity) - (time(b.project.submittedAt) || Infinity)
				);
		}
	});

	const filtering = $derived(shipFilter !== 'all' || flagFilter !== 'all' || search.trim() !== '');

	function setStatus(s: Status) {
		statusFilter = s;
		// Keep the status in the address so a reload or a shared link opens the same list.
		const url = new URL(page.url.href);
		if (s === 'submitted') url.searchParams.delete('status');
		else url.searchParams.set('status', s);
		// Same page, only the query string changes, so there is nothing to resolve.
		// eslint-disable-next-line svelte/no-navigation-without-resolve
		void replaceState(url, {});
	}

	function clearFilters() {
		shipFilter = 'all';
		flagFilter = 'all';
		search = '';
	}
</script>

<div style="display: flex; flex-direction: column; gap: 12px; width: 100%;">
	<div
		style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;"
	>
		<div>
			<h2 class="pane-heading">Submissions</h2>
		</div>
		<button class="btn btn-secondary" type="button" onclick={refresh} disabled={refreshing}>
			{refreshing ? 'Refreshing…' : 'Refresh'}
		</button>
	</div>

	<div class="filter-pills" role="group" aria-label="Filter by status">
		{#each FILTERS as [value, text] (value)}
			<button
				type="button"
				class="btn btn-secondary pill"
				class:on={statusFilter === value}
				aria-pressed={statusFilter === value}
				onclick={() => setStatus(value)}
			>
				{text} ({counts[value]})
			</button>
		{/each}
	</div>

	<div class="filters">
		<div class="selects">
			<label>
				<span class="visually-hidden">Filter by ship</span>
				<select class="form-control" bind:value={shipFilter}>
					<option value="all">All ships</option>
					<option value="first">First ships</option>
					<option value="update">Updates</option>
				</select>
			</label>
			<label>
				<span class="visually-hidden">Filter by maker flags</span>
				<select class="form-control" bind:value={flagFilter}>
					<option value="all">All makers</option>
					<option value="flagged">Flagged on Hackatime</option>
					<option value="ineligible">Not eligible</option>
					<option value="clean">No flags</option>
				</select>
			</label>
			<label>
				<span class="visually-hidden">Sort</span>
				<select class="form-control" bind:value={sort}>
					<option value="oldest">Oldest submitted first</option>
					<option value="newest">Newest submitted first</option>
					<option value="most-hours">Most hours first</option>
					<option value="fewest-hours">Fewest hours first</option>
					<option value="maker">Maker A–Z</option>
				</select>
			</label>
		</div>
		<label class="search">
			<span class="visually-hidden">Search submissions</span>
			<input
				type="search"
				class="form-control"
				placeholder="Search project, maker, email, repo, Hackatime…"
				bind:value={search}
			/>
		</label>
	</div>

	{#if filtering}
		<p class="filter-summary">
			Showing {filtered.length}
			{filtered.length === 1 ? 'submission' : 'submissions'}.
			<button type="button" class="link-btn" onclick={clearFilters}>Clear filters</button>
		</p>
	{/if}

	<div class="people-table-wrap">
		<table class="people-table queue">
			<thead>
				<tr>
					<th>Project</th>
					<th>Maker</th>
					<th>Demo &amp; Repo</th>
					<th>Hackatime</th>
					<th>Status</th>
					<th>Action</th>
				</tr>
			</thead>
			<tbody>
				{#each filtered as { project: p, maker: m } (p.id)}
					<tr>
						<td>
							<div style="font-weight: 700; font-size: 13px;">{p.title || 'Untitled'}</div>
							<div
								style="font-size: 11px; color: var(--muted); max-width: 220px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;"
							>
								{p.description}
							</div>
						</td>
						<td>
							<div style="display: flex; align-items: center; gap: 8px;">
								<img src={m.avatarUrl || '/images/rex_main_front.png'} class="avatar" alt="" />
								<div>
									<div style="font-weight: 600; font-size: 12px;">
										{m.name}
										{#if m.hackatimeFlagged}<span class="flag" title="Flagged on Hackatime">
												flagged
											</span>{/if}
										{#if !m.yswsEligible}<span class="flag" title="Not YSWS-eligible">
												not eligible
											</span>{/if}
									</div>
									<div style="font-size: 10.5px; color: light-dark(#777, #a8a19c);">
										{m.email || '—'}
									</div>
								</div>
							</div>
						</td>
						<td>
							<div style="display: flex; gap: 6px; align-items: center;">
								{#if p.repoUrl}
									<a
										href={p.repoUrl}
										target="_blank"
										rel="external noopener noreferrer"
										class="tlink"
									>
										Repo
									</a>
								{:else}
									<span style="color: light-dark(#aaa, #77716d); font-size: 11px;">—</span>
								{/if}
								{#if p.demoUrl}
									&bull;
									<a
										href={p.demoUrl}
										target="_blank"
										rel="external noopener noreferrer"
										class="tlink"
									>
										Demo
									</a>
								{/if}
							</div>
						</td>
						<td>
							<div
								style="font-weight: 700; font-size: 12.5px; display: flex; align-items: center; gap: 4px;"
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
								</svg>{p.hoursLogged.toFixed(1)}h
							</div>
							{#if p.hackatimeProjects.length}
								<div style="font-size: 10.5px; color: var(--muted);">
									{p.hackatimeProjects.join(', ')}
								</div>
							{/if}
						</td>
						<td>
							<span class="status-pill {p.status}">{STATUS_LABEL[p.status]}</span>
							{#if p.status === 'approved'}
								<div style="font-size: 10.5px; color: var(--muted); margin-top: 2px;">
									{p.hoursApproved}h approved
								</div>
							{/if}
						</td>
						<td>
							<a
								class="btn btn-secondary"
								style="font-size: 11px; padding: 4px 8px; white-space: nowrap;"
								href={resolve('/dashboard/admin/submissions/[id]', { id: p.id })}
							>
								Review
							</a>
						</td>
					</tr>
				{:else}
					<tr>
						<td colspan="6" style="text-align: center; color: var(--grey); padding: 24px;">
							{filtering
								? 'No submissions match these filters.'
								: statusFilter === 'submitted'
									? 'Nothing waiting for review.'
									: 'No submissions here yet.'}
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
</div>

<style>
	/* Review colours: green approved, yellow in review, orange changes requested, red rejected. */
	.status-pill.approved {
		background: var(--paper);
		border-color: var(--ok);
		color: var(--ok);
	}
	.status-pill.submitted {
		background: var(--paper);
		border-color: var(--warn);
		color: var(--warn-2);
	}
	.status-pill.changes_requested {
		border-color: var(--accent-ink);
		color: var(--accent-ink);
	}
	.status-pill.rejected {
		border-color: var(--danger);
		color: var(--danger);
	}
	.avatar {
		width: 24px;
		height: 24px;
		border-radius: 50%;
		border: 1.5px solid var(--ink);
		object-fit: contain;
		background: var(--paper);
		flex-shrink: 0;
	}
	.tlink {
		font-size: 11.5px;
		text-decoration: underline;
		color: var(--ink);
	}
	.flag {
		display: inline-block;
		margin-left: 4px;
		font-size: 9.5px;
		font-weight: 700;
		text-transform: uppercase;
		background: light-dark(#f8d7da, #45242a);
		color: light-dark(#721c24, #ffb3ae);
		border-radius: 6px;
		padding: 0 5px;
	}
	.filters {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}
	.filter-pills,
	.selects {
		display: flex;
		gap: 6px;
		flex-wrap: wrap;
	}
	.pill {
		font-size: 12px;
		padding: 4px 12px;
	}
	.pill.on {
		background: var(--ink);
		color: var(--paper);
	}
	.selects select {
		font-size: 12.5px;
		padding: 5px 10px;
		width: auto;
	}
	.search {
		flex: 1 1 220px;
		max-width: 340px;
	}
	.search input {
		width: 100%;
	}
	.filter-summary {
		margin: 0;
		font-size: 12.5px;
		color: var(--text-2b);
	}
	.link-btn {
		background: none;
		border: 0;
		padding: 0;
		font: inherit;
		color: var(--ink);
		cursor: pointer;
		margin-left: 6px;
		text-decoration: underline;
		font-weight: 600;
	}
	.visually-hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}
	/* Phones: each submission becomes a short card (project, maker, links, Hackatime, then
	   status and the Review button side by side) instead of a table that runs off the screen. */
	@media (max-width: 820px) {
		.queue thead {
			display: none;
		}
		.queue,
		.queue tbody {
			display: block;
			min-width: 0 !important;
		}
		.queue tr {
			display: flex;
			flex-wrap: wrap;
			align-items: center;
			gap: 6px 10px;
			padding: 12px 2px;
			border-bottom: 1.5px solid var(--line);
		}
		.queue td {
			display: block;
			padding: 0 !important;
			border: none !important;
			flex: 1 1 100%;
			min-width: 0;
		}
		.queue td:nth-last-child(-n + 2) {
			flex: 0 0 auto;
		}
		.queue td:last-child {
			margin-left: auto;
		}
	}
</style>
