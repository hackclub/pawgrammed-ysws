<script lang="ts">
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	let query = $state('');
	let refreshing = $state(false);

	const shown = $derived.by(() => {
		const q = query.trim().toLowerCase();
		if (!q) return data.people;
		return data.people.filter((p) =>
			[p.name, p.email, p.slackHandle].some((v) => v.toLowerCase().includes(q))
		);
	});

	function status(p: (typeof data.people)[number]) {
		if (p.hackatimeFlagged) return { label: 'Hackatime flagged', tone: 'bad' };
		if (p.yswsEligible) return { label: 'Eligible', tone: 'good' };
		if (p.verificationStatus === 'verified_but_over_18' || p.verificationStatus === 'verified')
			return { label: 'Over 18', tone: 'bad' };
		if (p.verificationStatus === 'pending') return { label: 'Pending', tone: 'wait' };
		return {
			label: p.verificationStatus ? p.verificationStatus.replace(/_/g, ' ') : 'Unverified',
			tone: 'bad'
		};
	}

	const day = (iso: string | null) =>
		iso
			? new Date(iso).toLocaleDateString(undefined, {
					month: 'short',
					day: 'numeric',
					year: 'numeric'
				})
			: 'Never';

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
			<h2 class="pane-heading">People</h2>
			<p class="admin-summary">{data.people.length} signed in with Hack Club Auth.</p>
		</div>
		<div style="display: flex; gap: 8px; align-items: center;">
			<label for="peopleSearch" class="visually-hidden">Search people</label>
			<input
				id="peopleSearch"
				type="search"
				class="form-control"
				placeholder="Search name, email, Slack"
				style="font-size: 12px; padding: 5px 10px; width: 200px;"
				bind:value={query}
			/>
			<button class="btn btn-secondary" type="button" onclick={refresh} disabled={refreshing}>
				Refresh
			</button>
		</div>
	</div>
	{#if form?.message}
		<div class="people-notice" role="status">{form.message}</div>
	{/if}
	<div class="people-table-wrap">
		<table class="people-table">
			<thead>
				<tr>
					<th>Maker</th>
					<th>Email</th>
					<th>Role</th>
					<th>Paws</th>
					<th>Hours</th>
					<th>Status</th>
					<th>Joined / Last login</th>
				</tr>
			</thead>
			<tbody>
				{#each shown as p (p.id)}
					{@const st = status(p)}
					<tr>
						<td>
							<div style="display: flex; align-items: center; gap: 8px;">
								<img src={p.avatarUrl || '/images/rex_main_front.png'} class="avatar" alt="" />
								<div>
									<div style="font-weight: 600;">{p.name}</div>
									{#if p.slackHandle}
										<div style="font-size: 10.5px; color: var(--muted);">
											@{p.slackHandle.replace(/^@/, '')}
										</div>
									{/if}
								</div>
							</div>
						</td>
						<td>{p.email || '—'}</td>
						<td>
							<span class="tag-chip">
								{p.isAdmin ? 'Admin' : 'Maker'}
							</span>
						</td>
						<td style="font-weight: 700; white-space: nowrap;">
							<img src="/images/paw-print-icon.png" class="paw-icon" alt="" />
							{p.paws}
						</td>
						<td>
							{#if p.hackatimeConnected}{p.hackatimeHours.toFixed(1)}h{:else}<span
									style="color: var(--faint);"
								>
									not connected
								</span>{/if}
							{#if p.hackatimeLinked && !p.hackatimeFlagged}
								<form
									method="POST"
									action="?/resetHackatime"
									use:enhance={({ cancel }) => {
										if (
											!confirm(
												`Reset the Hackatime link for ${p.name}? They will have to connect Hackatime again, and can then use a different account.`
											)
										)
											cancel();
									}}
								>
									<input type="hidden" name="userId" value={p.id} />
									<button class="link-reset" type="submit">Reset link</button>
								</form>
							{/if}
						</td>
						<td><span class="tone {st.tone}">{st.label}</span></td>
						<td style="font-size: 11.5px; color: var(--text-3c);">
							{day(p.createdAt)}
							<div style="font-size: 10.5px; color: var(--faint);">last: {day(p.lastLoginAt)}</div>
						</td>
					</tr>
				{:else}
					<tr>
						<td colspan="7" style="text-align: center; color: var(--grey); padding: 20px;">
							{query ? 'Nobody matches that search.' : 'No registered makers yet.'}
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
</div>

<style>
	.people-notice {
		border: 2px solid var(--ink);
		border-radius: 8px;
		background: light-dark(#fff8e8, #382e1c);
		padding: 8px 12px;
		font-size: 12.5px;
	}
	.link-reset {
		display: block;
		margin-top: 2px;
		padding: 0;
		border: 0;
		background: none;
		color: light-dark(#8a5a2b, #e0aa73);
		font-size: 10.5px;
		text-decoration: underline;
		cursor: pointer;
	}
	.avatar {
		width: 26px;
		height: 26px;
		border-radius: 50%;
		border: 1.5px solid var(--ink);
		object-fit: contain;
		background: var(--paper);
		flex-shrink: 0;
	}
	.tone {
		font-size: 11px;
		padding: 2px 8px;
		border-radius: 8px;
		font-weight: 600;
		text-transform: capitalize;
		white-space: nowrap;
	}
	.tone.good {
		background: var(--ok-bg);
		color: var(--ok-3);
	}
	.tone.wait {
		background: var(--fill-warm);
		color: light-dark(#8c5200, #f4b25c);
	}
	.tone.bad {
		background: var(--danger-bg);
		color: var(--danger);
	}
	.visually-hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}
</style>
