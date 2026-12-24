<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const info = $derived(data.info);

	let refreshing = $state(false);
	async function refresh() {
		refreshing = true;
		await invalidateAll();
		refreshing = false;
	}

	const GOAL_HOURS = 1000;
	const num = (n: number) => n.toLocaleString('en-US');
	const share = (part: number, whole: number) =>
		whole ? `${Math.round((part / whole) * 100)}% of ${num(whole)}` : '';
	function duration(seconds: number) {
		if (seconds < 60) return `${seconds}s`;
		const minutes = Math.floor(seconds / 60);
		if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
		return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
	}

	type Card = { label: string; value: string; sub?: string };
	const sections = $derived<{ title: string; cards: Card[] }[]>([
		{
			title: 'People',
			cards: [
				{
					label: 'Signed up',
					value: num(info.people.signedUp),
					sub: `${num(info.people.signedUpLastDay)} in the last 24 hours`
				},
				{
					label: 'Linked Hackatime',
					value: num(info.people.hackatime),
					sub: share(info.people.hackatime, info.people.signedUp)
				},
				{
					label: 'Created a project',
					value: num(info.people.madeProject),
					sub: share(info.people.madeProject, info.people.signedUp)
				},
				{
					label: 'Shipped a project',
					value: num(info.people.shipped),
					sub: share(info.people.shipped, info.people.signedUp)
				},
				{
					label: 'Had a project approved',
					value: num(info.people.approved),
					sub: share(info.people.approved, info.people.signedUp)
				}
			]
		},
		{
			title: 'Projects',
			cards: [
				{ label: 'Projects', value: num(info.projects.total), sub: 'drafts included' },
				{
					label: 'With Hackatime linked',
					value: num(info.projects.linked),
					sub: share(info.projects.linked, info.projects.total)
				},
				{
					label: 'With tracked time',
					value: num(info.projects.tracked),
					sub: 'more than 0 on Hackatime'
				},
				{
					label: 'Shipped',
					value: num(info.projects.shipped),
					sub: `${num(info.projects.inReview)} waiting for review`
				},
				{
					label: 'Approved',
					value: num(info.projects.approved),
					sub: share(info.projects.approved, info.projects.shipped)
				}
			]
		},
		{
			title: 'Hours',
			cards: [
				{
					label: 'Across all projects',
					value: num(info.hours.logged),
					sub: 'tracked on Hackatime'
				},
				{ label: 'Shipped', value: num(info.hours.shipped), sub: 'tracked on shipped projects' },
				{
					label: 'Approved',
					value: num(info.hours.approved),
					sub: `${Math.round((info.hours.approved / GOAL_HOURS) * 1000) / 10}% of the ${num(GOAL_HOURS)}-hour goal`
				}
			]
		},
		{
			title: 'Idea machine',
			cards: [
				{
					label: 'Ideas rolled',
					value: num(info.ideas.rolled),
					sub: `by ${num(info.ideas.rollers)} ${info.ideas.rollers === 1 ? 'maker' : 'makers'}`
				},
				{ label: 'Projects started from an idea', value: num(info.ideas.projects) },
				{
					label: 'Of those, with tracked time',
					value: num(info.ideas.tracked),
					sub: share(info.ideas.tracked, info.ideas.projects)
				},
				{
					label: 'Of those, shipped',
					value: num(info.ideas.shipped),
					sub: share(info.ideas.shipped, info.ideas.projects)
				},
				{
					label: 'Of those, approved',
					value: num(info.ideas.approved),
					sub: share(info.ideas.approved, info.ideas.projects)
				}
			]
		},
		{
			title: 'Page visits',
			cards: [
				{
					label: 'Last 24 hours',
					value: num(info.visits.lastDay),
					sub: `${num(info.visits.visitorsLastDay)} signed-in ${info.visits.visitorsLastDay === 1 ? 'maker' : 'makers'}`
				},
				{ label: 'All time', value: num(info.visits.total), sub: 'since counting began' }
			]
		}
	]);
</script>

<svelte:head><title>Event info · Tailon</title></svelte:head>

<div class="info">
	<div class="top">
		<p class="note">
			Counted from Tailon's own database. Page visits and idea rolls leave out admins.
		</p>
		<button type="button" class="btn btn-secondary" onclick={refresh} disabled={refreshing}>
			{refreshing ? 'Refreshing…' : 'Refresh'}
		</button>
	</div>

	{#each sections as section (section.title)}
		<section>
			<h2>{section.title}</h2>
			<div class="metrics">
				{#each section.cards as card (card.label)}
					<div class="metric">
						<div class="metric-label">{card.label}</div>
						<div class="metric-value">{card.value}</div>
						{#if card.sub}<div class="metric-sub">{card.sub}</div>{/if}
					</div>
				{/each}
			</div>
		</section>
	{/each}

	<section>
		<h2>Time on each page</h2>
		{#if info.pages.length}
			<div class="people-table-wrap">
				<table class="people-table">
					<thead>
						<tr>
							<th>Page</th>
							<th class="n">Visits</th>
							<th class="n">Last 24 hours</th>
							<th class="n">Average stay</th>
							<th class="n">Total time</th>
						</tr>
					</thead>
					<tbody>
						{#each info.pages as row (row.name)}
							<tr>
								<td>{row.name}</td>
								<td class="n">{num(row.visits)}</td>
								<td class="n">{num(row.visitsLastDay)}</td>
								<td class="n">{duration(row.averageSeconds)}</td>
								<td class="n">{duration(row.seconds)}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			<p class="note">Only time with the tab in view counts, up to 30 minutes a visit.</p>
		{:else}
			<p class="note">No visits counted yet.</p>
		{/if}
	</section>
</div>

<style>
	.info {
		display: flex;
		flex-direction: column;
		gap: 22px;
		width: 100%;
	}
	.top {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 12px;
		flex-wrap: wrap;
	}
	.note {
		margin: 0;
		font-size: 13px;
		color: var(--text-3b);
	}
	h2 {
		margin: 0 0 8px;
		font-size: 17px;
		color: var(--ink);
	}
	.metrics {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
		gap: 10px;
	}
	.metric {
		background: var(--paper);
		border: 2px solid var(--ink);
		border-radius: 14px;
		box-shadow: 0 3px 0 rgba(var(--shadow-rgb), 0.12);
		padding: 10px 14px;
	}
	.metric-label {
		font-size: 12.5px;
		font-weight: 700;
		color: var(--text-3b);
	}
	.metric-value {
		font-size: 30px;
		font-weight: 700;
		line-height: 1.15;
		color: var(--ink);
	}
	.metric-sub {
		font-size: 12px;
		color: var(--text-3b);
	}
	.n {
		text-align: right;
		font-variant-numeric: tabular-nums;
	}
	section .note {
		margin-top: 8px;
	}
</style>
