<script lang="ts">
	import { resolve } from '$app/paths';
	import { applyAction, enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import type { SubmitFunction } from './$types';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const STATE: Record<string, { label: string; cls: string; style?: string }> = {
		queued: { label: 'Queued', cls: 'submitted' },
		blocked: { label: 'Blocked', cls: 'rejected' },
		sent: { label: 'In Airtable', cls: 'approved' },
		unified_synced: {
			label: 'Unified Synced',
			cls: 'approved',
			style: 'background: #e6f6ff; color: #0b69a3; border-color: #bee3f8;'
		},
		error: { label: 'Error', cls: 'rejected' },
		needs_manual_fix: { label: 'Fix by hand', cls: 'rejected' },
		revoked: { label: 'Removed', cls: 'draft' }
	};

	const pending = $derived(data.counts.queued + data.counts.error + data.counts.blocked);

	let busy = $state<string | null>(null);
	let message = $state<{ ok: boolean; text: string } | null>(null);
	let refreshing = $state(false);

	const fmt = (iso: string | null) =>
		iso
			? new Date(iso).toLocaleString(undefined, {
					month: 'short',
					day: 'numeric',
					hour: '2-digit',
					minute: '2-digit'
				})
			: 'Never';

	function run(key: string): SubmitFunction {
		return () => {
			busy = key;
			message = null;
			return async ({ result }) => {
				busy = null;
				if (result.type === 'success') {
					await invalidateAll();
					message = {
						ok: result.data?.ok !== false,
						text: String(result.data?.message ?? 'Done.')
					};
				} else if (result.type === 'failure') {
					message = {
						ok: false,
						text: String(result.data?.message ?? 'Something went wrong.')
					};
				} else {
					await applyAction(result);
				}
			};
		};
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
			<h2 class="pane-heading">Unified Dashboard</h2>
			<p style="font-size: 13px; color: #6a5e56; margin: 2px 0 0;">
				Approved projects are sent to the Tailon Airtable base. Hack Club's own automation forwards
				them to Unified YSWS; nothing here writes to Unified directly.
			</p>
		</div>
		<div style="display: flex; gap: 8px; flex-wrap: wrap;">
			<form method="POST" action="?/sync" use:enhance={run('sync')}>
				<button
					class="btn btn-secondary"
					type="submit"
					disabled={busy !== null || !data.airtableConfigured}
					title={data.airtableConfigured ? undefined : 'Airtable is not configured'}
				>
					{busy === 'sync' ? 'Syncing…' : 'Read back from Tailon Airtable'}
				</button>
			</form>
			<button class="btn btn-secondary" type="button" onclick={refresh} disabled={refreshing}>
				Refresh
			</button>
			<form method="POST" action="?/pushAll" use:enhance={run('pushAll')}>
				<button class="btn btn-primary" type="submit" disabled={busy !== null || pending === 0}>
					{busy === 'pushAll' ? 'Sending…' : `Send All Pending to Tailon Airtable (${pending})`}
				</button>
			</form>
		</div>
	</div>

	{#if message}
		<div role="status" class="form-message" class:bad={!message.ok}>{message.text}</div>
	{/if}

	<div class="fulfil-stats-row unified-stats">
		<div class="fulfil-stat-card">
			<span
				class="fulfil-stat-num"
				style="font-size: 14px;"
				style:color={data.airtableConfigured ? '#1e7e34' : '#b06200'}
			>
				{data.airtableConfigured ? 'Airtable connected' : 'Airtable not configured'}
			</span>
			<span
				style="font-size: 11px; font-weight: 600;"
				style:color={data.unifiedConfigured ? '#1e7e34' : '#b06200'}
			>
				Duplicate check: {data.unifiedConfigured ? 'on' : 'not configured'}
			</span>
			<span class="fulfil-stat-label">Bridge Status</span>
		</div>
		<div class="fulfil-stat-card">
			<span class="fulfil-stat-num" style="color: #1e7e34;">{data.counts.sent}</span>
			<span class="fulfil-stat-label">Sent to Tailon Airtable</span>
		</div>
		<div class="fulfil-stat-card">
			<span class="fulfil-stat-num" style="color: #2b6cb0;">{data.counts.unified_synced}</span>
			<span class="fulfil-stat-label">Seen by Unified (read-only)</span>
		</div>
		<div class="fulfil-stat-card">
			<span class="fulfil-stat-num" style="color: #b06200;">{data.counts.queued}</span>
			<span class="fulfil-stat-label">Queued</span>
		</div>
		<div class="fulfil-stat-card">
			<span class="fulfil-stat-num" style="color: #c53030;">{data.counts.blocked}</span>
			<span class="fulfil-stat-label">Blocked</span>
		</div>
		<div class="fulfil-stat-card">
			<span class="fulfil-stat-num" style="color: #c53030;">
				{data.counts.error + data.counts.needs_manual_fix}
			</span>
			<span class="fulfil-stat-label">
				Errors{#if data.counts.needs_manual_fix}&nbsp;({data.counts.needs_manual_fix} by hand){/if}
			</span>
		</div>
		<div class="fulfil-stat-card">
			<span class="fulfil-stat-num" style="color: #665b53;">{data.counts.revoked}</span>
			<span class="fulfil-stat-label">Removed</span>
		</div>
	</div>

	<div class="people-table-wrap">
		<table class="people-table">
			<thead>
				<tr>
					<th>Project &amp; Maker</th>
					<th>Hours</th>
					<th>Gate Check</th>
					<th>State</th>
					<th>Airtable / YSWS ID</th>
					<th>Last Attempt</th>
					<th>Actions</th>
				</tr>
			</thead>
			<tbody>
				{#each data.submissions as s (s.id)}
					{@const st = STATE[s.state] ?? STATE.queued!}
					<tr>
						<td>
							<a
								href={resolve('/dashboard/admin/submissions/[id]', { id: s.projectId })}
								class="title-link"
							>
								{s.projectTitle || 'Untitled'}
							</a>
							{#if s.ship > 1}<span class="ship-tag">Update {s.ship}</span>{/if}
							<div style="font-size: 11px; color: #7a6e66;">{s.makerName}</div>
						</td>
						<td style="font-weight: 600;">
							{s.approvedHours}h
							{#if s.pushedHours !== null && s.pushedHours !== s.approvedHours}
								<div style="font-size: 10.5px; color: #c53030;">sent as {s.pushedHours}h</div>
							{/if}
						</td>
						<td>
							{#if !s.validation}
								<span class="status-pill draft" style="font-size: 11px;">Not checked yet</span>
							{:else if s.validation.valid}
								<span class="status-pill approved" style="font-size: 11px;">✓ Ready</span>
							{:else}
								<span class="status-pill rejected" style="font-size: 11px;">⚠ Incomplete</span>
								{#if s.state === 'blocked'}
									<ul class="errors">
										{#each s.validation.errors as err (err)}<li>{err}</li>{/each}
									</ul>
								{/if}
							{/if}
						</td>
						<td><span class="status-pill {st.cls}" style={st.style}>{st.label}</span></td>
						<td>
							<div style="font-family: monospace; font-size: 11px;">{s.recordId || '—'}</div>
							{#if s.yswsRecordId}
								<div
									style="font-family: monospace; font-size: 10px; color: #1e7e34; font-weight: 700;"
								>
									YSWS: {s.yswsRecordId}
								</div>
							{/if}
							{#if s.error && s.state !== 'blocked'}
								<div class="err">{s.error}</div>
							{/if}
						</td>
						<td style="font-size: 11.5px; color: #666;">
							{fmt(s.lastAttemptAt)}
							{#if s.attempts}<div style="font-size: 10.5px;">{s.attempts} tries</div>{/if}
						</td>
						<td>
							<form method="POST" action="?/push" use:enhance={run(s.id)}>
								<input type="hidden" name="submissionId" value={s.id} />
								<button
									class="btn btn-primary"
									type="submit"
									style="font-size: 11px; padding: 3px 8px; white-space: nowrap;"
									disabled={busy !== null || s.state === 'revoked'}
								>
									{busy === s.id ? 'Sending…' : 'Send to Tailon Airtable'}
								</button>
							</form>
						</td>
					</tr>
				{:else}
					<tr>
						<td colspan="7" style="text-align: center; color: #888; padding: 24px;">
							No approved projects in the outbox yet. Approved projects appear here and are sent to
							Airtable automatically.
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
</div>

<style>
	.unified-stats {
		grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
		margin-bottom: 0;
	}
	.title-link {
		font-weight: 700;
		font-size: 13px;
		color: #211d1b;
		text-decoration: underline;
		text-decoration-color: #cca98b;
	}
	.ship-tag {
		margin-left: 6px;
		font-size: 10.5px;
		font-weight: 700;
		color: #6b4f3a;
	}
	.errors {
		margin: 4px 0 0;
		padding-left: 16px;
		font-size: 10.5px;
		color: #a33;
		white-space: normal;
		min-width: 180px;
	}
	.err {
		font-size: 10.5px;
		color: #c53030;
		max-width: 260px;
		white-space: normal;
	}
	.form-message {
		font-size: 12.5px;
		font-weight: 600;
		color: #1e592f;
		background: #eaf8ee;
		border-radius: 10px;
		padding: 8px 10px;
	}
	.form-message.bad {
		color: #a33;
		background: #fff0f0;
	}
</style>
