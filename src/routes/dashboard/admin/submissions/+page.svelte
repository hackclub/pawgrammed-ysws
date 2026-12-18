<script lang="ts">
	import { resolve } from '$app/paths';
	import { invalidateAll } from '$app/navigation';
	import type { ProjectView } from '#lib/types.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const FILTERS = [
		['all', 'All statuses'],
		['submitted', 'In review'],
		['approved', 'Approved'],
		['changes_requested', 'Changes requested'],
		['rejected', 'Rejected'],
		['draft', 'Drafts']
	] as const;

	const STATUS_LABEL: Record<ProjectView['status'], string> = {
		draft: 'Draft',
		submitted: 'In review',
		approved: 'Approved',
		changes_requested: 'Changes requested',
		rejected: 'Rejected'
	};

	let refreshing = $state(false);

	/** The filter is a GET form; SvelteKit turns its submission into a client-side navigation. */
	function filter(event: Event) {
		(event.currentTarget as HTMLSelectElement).form?.requestSubmit();
	}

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
			<h2 class="pane-heading">Submissions</h2>
		</div>
		<form method="GET" style="display: flex; gap: 8px; align-items: center;">
			<label for="submissionStatusFilter" class="visually-hidden">Filter by status</label>
			<select
				id="submissionStatusFilter"
				name="status"
				class="form-control"
				style="font-size: 12px; padding: 5px 10px;"
				value={data.status}
				onchange={filter}
			>
				{#each FILTERS as [value, label] (value)}
					<option {value}>{label}</option>
				{/each}
			</select>
			<noscript><button class="btn btn-secondary" type="submit">Filter</button></noscript>
			<button class="btn btn-secondary" type="button" onclick={refresh} disabled={refreshing}>
				Refresh
			</button>
		</form>
	</div>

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
				{#each data.submissions as { project: p, maker: m } (p.id)}
					<tr>
						<td>
							<div style="font-weight: 700; font-size: 13px;">{p.title || 'Untitled'}</div>
							<div
								style="font-size: 11px; color: #7a6e66; max-width: 220px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;"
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
									<div style="font-size: 10.5px; color: #777;">{m.email || '—'}</div>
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
									<span style="color: #aaa; font-size: 11px;">—</span>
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
								<div style="font-size: 10.5px; color: #7a6e66;">
									{p.hackatimeProjects.join(', ')}
								</div>
							{/if}
						</td>
						<td>
							<span class="status-pill {p.status}">{STATUS_LABEL[p.status]}</span>
							{#if p.status === 'approved'}
								<div style="font-size: 10.5px; color: #7a6e66; margin-top: 2px;">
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
						<td colspan="6" style="text-align: center; color: #888; padding: 24px;">
							No submissions found for this filter.
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
</div>

<style>
	.avatar {
		width: 24px;
		height: 24px;
		border-radius: 50%;
		border: 1.5px solid #211d1b;
		object-fit: contain;
		background: #fff8f0;
		flex-shrink: 0;
	}
	.tlink {
		font-size: 11.5px;
		text-decoration: underline;
		color: #211d1b;
	}
	.flag {
		display: inline-block;
		margin-left: 4px;
		font-size: 9.5px;
		font-weight: 700;
		text-transform: uppercase;
		background: #f8d7da;
		color: #721c24;
		border-radius: 6px;
		padding: 0 5px;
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
			border-bottom: 1.5px solid #e4d4bf;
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
