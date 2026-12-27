<script lang="ts">
	import { resolve } from '$app/paths';
	import { applyAction, enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import type { ProjectView } from '#lib/types.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const p = $derived(data.project);
	const m = $derived(data.maker);
	const dup = $derived(data.duplicates);

	const STATUS_LABEL: Record<ProjectView['status'], string> = {
		draft: 'Draft',
		submitted: 'In review',
		approved: 'Approved',
		changes_requested: 'Changes requested',
		rejected: 'Rejected'
	};
	const DECISION_DONE: Record<string, string> = {
		approved:
			'Approved and paws awarded. The Unified page shows whether it reached the Tailon Airtable.',
		changes_requested: 'Changes requested. The maker has been notified.',
		rejected: 'Rejected. The maker has been notified.'
	};
	const EVENT_LABEL: Record<string, string> = {
		created: 'Created',
		edited: 'Edited',
		submitted: 'Shipped for review',
		approved: 'Approved',
		changes_requested: 'Changes requested',
		rejected: 'Rejected',
		note: 'Internal note',
		sent_to_ari: 'Sent to Ari',
		ship_failed: 'Ship failed',
		ari_withdrawn: 'Withdrawn from Ari',
		ari_held: 'Ari approval on hold',
		ari_fraud: 'Ari fraud check',
		ari_updated: 'Corrected in Ari',
		withdrawn: 'Withdrawn by maker',
		reopened: 'Back under review'
	};

	// The latest after-approval fraud check, when it needs a look (failed, or time was removed).
	const fraudAlert = $derived.by(() => {
		const last = data.timeline.filter((e) => e.type === 'ari_fraud').at(-1);
		const d = last?.data as { verdict?: string; removedSeconds?: number } | undefined;
		return last && (d?.verdict === 'failed' || (d?.removedSeconds ?? 0) > 0) ? last : null;
	});

	// Prefill with approved hours if already decided, otherwise the logged hours.
	let hours = $state('');
	let noteToMaker = $state('');
	let internalNote = $state('');
	let deflationReason = $state('');
	let lastId = '';
	$effect.pre(() => {
		if (p.id !== lastId) {
			lastId = p.id;
			hours = String(
				p.status === 'approved' && p.hoursApproved
					? p.hoursApproved
					: (data.update?.newHours ?? p.hoursLogged)
			);
			noteToMaker = p.noteToMaker;
		}
	});

	// Same rule as the server: approving noticeably fewer hours than logged needs a reason.
	const deflating = $derived(
		(Number(hours) || 0) * 60 <
			(data.update?.newHours !== undefined && data.update.newHours !== null
				? data.update.newHours * 60
				: p.secondsLogged / 60) -
				3
	);

	const pawsPreview = $derived.by(() => {
		const h = Math.min(1000, Math.max(0.5, Number(hours) || 0));
		const minutes = Math.round(h * 60);
		if (minutes === data.rates.minutes) return data.rates.award;
		return Math.round((minutes / 60) * data.rates.perHour * data.rates.multiplier);
	});

	const verification = $derived.by(() => {
		if (m.hackatimeFlagged) return { label: 'Flagged on Hackatime', tone: 'bad' };
		if (m.yswsEligible) return { label: 'YSWS-eligible', tone: 'good' };
		if (m.verificationStatus === 'verified_but_over_18' || m.verificationStatus === 'verified')
			return { label: 'Not eligible (over 18)', tone: 'bad' };
		if (m.verificationStatus === 'pending') return { label: 'Verification pending', tone: 'wait' };
		return { label: 'Not verified', tone: 'bad' };
	});

	let busy = $state(false);
	let message = $state<{ ok: boolean; text: string } | null>(null);

	const fmt = (iso: string | null) =>
		iso
			? new Date(iso).toLocaleString(undefined, {
					month: 'short',
					day: 'numeric',
					year: 'numeric',
					hour: '2-digit',
					minute: '2-digit'
				})
			: '—';

	// The Ari actions (send to Ari, apply a held approval): same busy/message handling as reviews.
	function onAction() {
		busy = true;
		message = null;
		return async ({ result }: { result: Parameters<typeof applyAction>[0] }) => {
			busy = false;
			if (result.type === 'success') {
				await invalidateAll();
				message = { ok: true, text: String((result.data?.done as string | undefined) ?? 'Done.') };
			} else if (result.type === 'failure') {
				message = {
					ok: false,
					text: String((result.data?.message as string | undefined) ?? 'That did not work.')
				};
			} else {
				await applyAction(result);
			}
		};
	}

	function onReview({ submitter, cancel }: { submitter: HTMLElement | null; cancel: () => void }) {
		const decision = (submitter as HTMLButtonElement | null)?.value;
		if (decision !== 'approved' && !noteToMaker.trim()) {
			message = { ok: false, text: 'Tell the maker what to change or why it was not approved.' };
			cancel();
			return;
		}
		if (decision === 'approved' && deflating && !deflationReason.trim()) {
			message = { ok: false, text: 'Say why fewer hours than logged were approved.' };
			cancel();
			return;
		}
		busy = true;
		message = null;
		return async ({ result }: { result: Parameters<typeof applyAction>[0] }) => {
			busy = false;
			if (result.type === 'success') {
				internalNote = '';
				deflationReason = '';
				await invalidateAll();
				message = {
					ok: true,
					text: DECISION_DONE[String(result.data?.reviewed)] ?? 'Review saved.'
				};
			} else if (result.type === 'failure') {
				message = {
					ok: false,
					text: String((result.data?.message as string | undefined) ?? 'Could not save the review.')
				};
			} else {
				await applyAction(result);
			}
		};
	}
</script>

<div style="display: flex; flex-direction: column; gap: 12px; width: 100%;">
	<div>
		<a href={resolve('/dashboard/admin/submissions')} class="back">&larr; All submissions</a>
	</div>
	<div
		style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;"
	>
		<div style="min-width: 0;">
			<h2 class="pane-heading">{p.title || 'Untitled'}</h2>
			<p class="admin-summary">
				Shipped {fmt(p.submittedAt)}{#if p.decidedAt}, decided {fmt(p.decidedAt)}{/if}.
			</p>
		</div>
		<span class="status-pill {p.status}" style="font-size: 13px;">
			{p.status === 'approved'
				? `Approved (${p.hoursApproved}h, ${p.paws} paws)`
				: STATUS_LABEL[p.status]}
		</span>
	</div>

	{#if dup.status === 'found'}
		<div class="dup-banner" role="alert">
			<div style="font-family: 'Fredoka', sans-serif; font-size: 16px; font-weight: 700;">
				Already in Unified YSWS: {dup.matches.length}
				{dup.matches.length === 1 ? 'match' : 'matches'}
			</div>
			<p style="margin: 4px 0 8px; font-size: 12.5px;">
				This project's links were already paid out by another program. Only time after that grant
				can count, and approving needs a duplicate justification.
			</p>
			<ul class="dup-list">
				{#each dup.matches as match (match.recordId)}
					<li>
						<strong>{match.program}</strong>
						&middot; {match.hours !== null ? `${match.hours}h` : 'hours unknown'}
						{#if match.approvedAt}&middot; approved {match.approvedAt}{/if}
						&middot; matched on
						{match.matchedOn.map((x) => (x === 'code' ? 'code link' : 'playable link')).join(' + ')}
						<div style="font-size: 11.5px; word-break: break-all;">
							{#if match.codeUrl}<a
									href={match.codeUrl}
									target="_blank"
									rel="external noopener noreferrer"
								>
									{match.codeUrl}
								</a>{/if}
							{#if match.codeUrl && match.playableUrl}
								&middot;
							{/if}
							{#if match.playableUrl}<a
									href={match.playableUrl}
									target="_blank"
									rel="external noopener noreferrer"
								>
									{match.playableUrl}
								</a>{/if}
						</div>
					</li>
				{/each}
			</ul>
		</div>
	{/if}

	<div class="review-grid">
		<div class="col">
			<section class="card">
				{#if p.screenshotUrl}
					<img src={p.screenshotUrl} class="shot" alt="Screenshot of {p.title}" />
				{:else}
					<div class="shot empty">No screenshot</div>
				{/if}
				{#if fraudAlert}
					<p class="warn-box" role="alert">{fraudAlert.message}</p>
				{/if}
				<p style="font-size: 13px; color: var(--text-1b); margin: 4px 0; white-space: pre-wrap;">
					{p.description || 'No description.'}
				</p>
				{#if p.aiDeclaration}
					<div class="callout"><strong>AI use</strong>{p.aiDeclaration}</div>
				{:else}
					<div class="callout"><strong>AI use</strong>None given.</div>
				{/if}
				{#if p.reviewerNote}
					<div class="callout"><strong>Note from the maker</strong>{p.reviewerNote}</div>
				{/if}
				{#if data.update}
					<div class="callout">
						<strong>Update ship {data.update.ship}</strong>
						Earlier ships were approved for {data.update.earlierHours}h and stay approved.
						{#if data.update.newHours !== null}
							This ship is reviewed on the {data.update.newHours}h logged since the last approval.
						{/if}
						<strong>What's new</strong>
						{p.updateDescription || 'Not described.'}
					</div>
				{:else if p.isPriorProject}
					<div class="callout">
						<strong>Builds on an earlier project. What was added</strong>
						{p.updateDescription || 'Not described.'}
					</div>
				{/if}
				{#if p.track === 'hardware'}
					<div class="callout">
						<strong>Hardware project</strong>
						Its demo link can be a video of it working.
					</div>
				{/if}
				<div
					style="display: flex; flex-wrap: wrap; gap: 6px; font-size: 12px; color: var(--text-2c);"
				>
					<span class="chip"><strong>{p.hoursLogged.toFixed(1)}h</strong>&nbsp;logged</span>
					{#each p.hackatimeProjects as tag (tag)}<span class="chip">{tag}</span>{:else}<span
							class="chip"
						>
							No Hackatime projects
						</span>{/each}
				</div>
				<div style="display: flex; gap: 14px; font-size: 12.5px; flex-wrap: wrap;">
					{#if p.repoUrl}<a
							href={p.repoUrl}
							target="_blank"
							rel="external noopener noreferrer"
							class="tlink"
						>
							Code ↗
						</a>{:else}<span style="color: var(--danger);">No code link</span>{/if}
					{#if p.demoUrl}<a
							href={p.demoUrl}
							target="_blank"
							rel="external noopener noreferrer"
							class="tlink"
						>
							Playable ↗
						</a>{:else}<span style="color: var(--danger);">No playable link</span>{/if}
				</div>
			</section>

			<section class="card">
				<h3 class="card-title">Unified YSWS duplicate check</h3>
				{#if dup.status === 'found'}
					<div class="check bad">
						Found {dup.matches.length} earlier {dup.matches.length === 1 ? 'grant' : 'grants'} for these
						links (see the banner above).
					</div>
				{:else if dup.status === 'clear' && dup.hasLinks}
					<div class="check good">
						No matches for the code or playable link in Unified YSWS.
						{#if dup.exactOnly}
							Only whole links were compared, so a link that sits inside a longer one would be
							missed.
						{/if}
					</div>
				{:else if dup.status === 'clear'}
					<div class="check wait">
						Not checked: the project has no code or playable link to search for.
					</div>
				{:else}
					<div class="check wait">
						Could not check: Unified YSWS did not answer, or the links are too long to look up. This
						project was <strong>not</strong> checked; reload to try again or search by hand.
					</div>
				{/if}
			</section>

			<section class="card">
				<h3 class="card-title">Airtable payload preview</h3>
				{#if !data.payload}
					<div class="check wait">No payload could be built.</div>
				{:else}
					{#if data.payload.validation.valid}
						<div class="check good">
							Complete: this would be accepted if the project is approved.
						</div>
					{:else}
						<div class="check bad">
							<strong>Would be blocked from Airtable:</strong>
							<ul style="margin: 4px 0 0; padding-left: 18px;">
								{#each data.payload.validation.errors as err (err)}<li>{err}</li>{/each}
							</ul>
						</div>
					{/if}
					{#if data.payload.validation.warnings?.length}
						<div class="check wait">
							<strong>Check before approving:</strong>
							<ul style="margin: 4px 0 0; padding-left: 18px;">
								{#each data.payload.validation.warnings as w (w)}<li>{w}</li>{/each}
							</ul>
						</div>
					{/if}
					<p style="font-size: 11.5px; color: var(--muted); margin: 6px 0 0;">
						Built from the current data; approved hours use the saved value until you approve.
					</p>
					<form method="POST" action="?/nameNote" use:enhance={onAction} class="name-note">
						<label for="nameNote">Name note</label>
						<textarea
							id="nameNote"
							name="nameNote"
							rows="2"
							class="form-control"
							placeholder="e.g. Checked with them on Slack: they have no surname."
							value={data.nameNote}></textarea>
						<span class="hint">
							Only when the maker really has no last name, or it really is an initial: say how you
							checked. It clears the name check and goes into the Unified justification.
						</span>
						<button class="btn btn-secondary" type="submit" disabled={busy}>Save name note</button>
					</form>
					<details>
						<summary>Show fields</summary>
						<pre class="payload">{JSON.stringify(data.payload.fields, null, 2)}</pre>
					</details>
				{/if}
			</section>

			<section class="card">
				<h3 class="card-title">Timeline</h3>
				{#if data.timeline.length}
					<ol class="timeline">
						{#each data.timeline as ev (ev.id)}
							<li class:internal={ev.internal}>
								<div
									style="display: flex; justify-content: space-between; gap: 8px; flex-wrap: wrap;"
								>
									<span style="font-weight: 700;">
										{EVENT_LABEL[ev.type] ?? ev.type}
										{#if ev.internal}<span class="internal-tag">Internal</span>{/if}
									</span>
									<span style="color: var(--muted); font-size: 11px;">
										{ev.actorName || 'System'} &middot; {fmt(ev.createdAt)}
									</span>
								</div>
								{#if typeof ev.data.hours === 'number'}
									<div style="font-size: 11.5px; color: var(--text-3c);">
										{Math.round(ev.data.hours * 100) / 100}h{#if typeof ev.data.paws === 'number'}
											&middot; {ev.data.paws} paws{/if}
									</div>
								{/if}
								{#if ev.message}
									<div style="white-space: pre-wrap; font-size: 12px;">{ev.message}</div>
								{/if}
							</li>
						{/each}
					</ol>
				{:else}
					<p style="font-size: 12px; color: var(--grey);">No events yet.</p>
				{/if}
			</section>
		</div>

		<div class="col">
			<section class="card">
				<h3 class="card-title">Maker</h3>
				<div style="display: flex; align-items: center; gap: 10px;">
					<img src={m.avatarUrl || '/images/rex_main_front.png'} class="avatar" alt="" />
					<div style="min-width: 0;">
						<div style="font-weight: 700; font-size: 14px;">{m.name}</div>
						<div style="font-size: 12px; color: var(--grey-2); word-break: break-all;">
							{m.email}
						</div>
						{#if m.slackHandle}
							<div style="font-size: 11.5px; color: var(--text-2c);">
								@{m.slackHandle.replace(/^@/, '')}
							</div>
						{/if}
					</div>
				</div>
				<div style="display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px;">
					<span class="tone {verification.tone}">{verification.label}</span>
					<span class="tone wait">
						Hack Club Auth: {(m.verificationStatus ?? 'unknown').replaceAll('_', ' ')}
					</span>
					{#if m.hackatimeFlagged}
						<span class="tone bad">Hackatime flagged</span>
					{:else if m.hackatimeNeedsReconnect}
						<span class="tone bad">Hackatime login expired</span>
					{:else if m.hackatimeConnected}
						<span class="tone good">Hackatime ok ({m.hackatimeHours}h total)</span>
					{:else}
						<span class="tone wait">Hackatime not connected</span>
					{/if}
					{#if m.hackatimeSuspected && !m.hackatimeFlagged}
						<span class="tone bad" title="Hackatime trust level yellow: suspected, not convicted">
							Suspected on Hackatime: check the hours closely
						</span>
					{/if}
				</div>
			</section>

			<section class="card">
				{#if data.ari.enabled}
					<h3 class="card-title">Review (in Ari)</h3>
					<div class="check wait">
						Projects are reviewed in Ari. This page shows the result; decisions can't be made here.
					</div>
					<div
						class="check"
						class:good={p.status === 'approved'}
						class:bad={p.status === 'rejected'}
					>
						<strong>{STATUS_LABEL[p.status]}</strong>
						{#if p.status === 'submitted'}
							{#if data.ari.inQueue}
								· in Ari{data.ari.phase ? `: ${data.ari.phase.replace(/_/g, ' ')}` : ''}
							{:else}
								· not in Ari's queue
							{/if}
						{/if}
						{#if p.status === 'approved'}
							· {p.hoursApproved}h approved ({p.hoursLogged}h logged) · {p.paws} paws
						{/if}
						{#if data.reviewerName}<br />Reviewer: {data.reviewerName}{/if}
						{#if p.noteToMaker}<br />Note to maker: {p.noteToMaker}{/if}
					</div>
					{#if data.justification}
						<div class="check wait justification">
							<strong>
								{data.justification.source === 'ari' ? "Ari reviewer's write-up" : 'Hours write-up'}
							</strong>
							{#if data.justification.technicalFeatures}
								<p><b>Technical features:</b> {data.justification.technicalFeatures}</p>
							{/if}
							{#if data.justification.deflationReason}
								<p><b>Why hours were cut:</b> {data.justification.deflationReason}</p>
							{/if}
							{#if data.justification.hackatimeProjects}
								<p><b>Hackatime:</b> {data.justification.hackatimeProjects}</p>
							{/if}
							{#if data.justification.lapseLinks}
								<p><b>Timelapses:</b> {data.justification.lapseLinks}</p>
							{/if}
						</div>
					{/if}
					{#if data.ari.held}
						<form method="POST" action="?/applyHeld" use:enhance={onAction}>
							<p class="hint">
								Ari approved this, but it couldn't go through then (the timeline says why). Once
								that's fixed, apply it.
							</p>
							<div class="form-group dup-field">
								<label for="heldDupJustification">
									{dup.status === 'found'
										? 'Duplicate justification (required before it goes to Airtable)'
										: 'Duplicate justification (only if the hold asks for one)'}
								</label>
								<textarea
									id="heldDupJustification"
									name="duplicateJustification"
									class="form-control"
									rows="3"
									placeholder="What was built after the earlier grant, and why these hours are new"
									value={data.duplicateJustification}></textarea>
							</div>
							<button class="btn btn-primary" type="submit" disabled={busy}>
								Apply Ari's approval
							</button>
						</form>
					{/if}
					{#if p.status === 'submitted' && !data.ari.inQueue}
						<form method="POST" action="?/sendToAri" use:enhance={onAction}>
							<p class="hint">This ship never reached Ari (Ari was down or not set up yet).</p>
							<button class="btn btn-primary" type="submit" disabled={busy}>Send to Ari</button>
						</form>
					{/if}
					{#if message}
						<div role="status" class="form-message" class:bad={!message.ok}>{message.text}</div>
					{/if}
				{:else}
					<h3 class="card-title">Your review</h3>
					{#if data.isOwnProject}
						<div class="check bad">
							This is your own project. You can not review your own project; ask another organizer.
						</div>
					{:else if p.status === 'draft'}
						<div class="check wait">
							This project has not been shipped yet, so it can't be reviewed.
						</div>
					{/if}
					{#if p.status === 'approved' || p.status === 'rejected' || p.status === 'changes_requested'}
						<div class="check wait">
							Already decided ({STATUS_LABEL[p.status]}). Submitting again replaces the decision and
							adjusts paws to match.
						</div>
					{/if}
					<form method="POST" action="?/review" use:enhance={onReview}>
						<div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
							<div class="form-group">
								<label for="reviewApprovedHours">Approved hours</label>
								<input
									type="number"
									id="reviewApprovedHours"
									name="approvedHours"
									class="form-control"
									step="0.1"
									min="0.5"
									max="1000"
									bind:value={hours}
								/>
							</div>
							<div class="form-group">
								<span class="label">Paws for this ship</span>
								<div class="paws-box">
									<img src="/images/paw-print-icon.png" class="paw-icon" alt="" />
									{pawsPreview} paws
								</div>
							</div>
						</div>
						<p style="font-size: 11px; color: var(--muted); margin: -4px 0 6px;">
							{data.rates.perHour} paws per hour &times; {data.rates.multiplier} multiplier. Only used
							when approving.
						</p>

						{#if deflating}
							<div class="form-group dup-field">
								<label for="reviewDeflation">
									Why fewer hours than logged? (required to approve; goes to Airtable)
								</label>
								<textarea
									id="reviewDeflation"
									name="deflationReason"
									class="form-control"
									rows="2"
									placeholder="e.g. 2h of the logged time was on an unrelated project"
									bind:value={deflationReason}></textarea>
							</div>
						{/if}

						{#if dup.status === 'found'}
							<div class="form-group dup-field">
								<label for="reviewDupJustification">
									Duplicate justification (required before it goes to Airtable)
								</label>
								<textarea
									id="reviewDupJustification"
									name="duplicateJustification"
									class="form-control"
									rows="3"
									placeholder="What was built after the earlier grant, and why these hours are new"
									value={data.duplicateJustification}></textarea>
							</div>
						{/if}

						<div class="form-group">
							<label for="reviewNoteToMaker">Note to the maker</label>
							<textarea
								id="reviewNoteToMaker"
								name="noteToMaker"
								class="form-control"
								rows="3"
								placeholder="Praise great code, highlight cool features, or detail needed changes..."
								bind:value={noteToMaker}></textarea>
							<span style="font-size: 11px; color: var(--muted);">
								Required when requesting changes or rejecting. The maker sees this.
							</span>
						</div>

						<div class="form-group">
							<label for="reviewInternalNote">Internal note (admins only)</label>
							<textarea
								id="reviewInternalNote"
								name="internalNote"
								class="form-control"
								rows="2"
								placeholder="Anything other reviewers should know. Never shown to the maker."
								bind:value={internalNote}></textarea>
						</div>

						{#if dup.status !== 'found'}
							<details style="margin-bottom: 8px;">
								<summary style="font-size: 12px;">Duplicate justification</summary>
								<textarea
									name="duplicateJustification"
									class="form-control"
									rows="2"
									aria-label="Duplicate justification"
									placeholder="Only needed if this project was paid out by another program"
									value={data.duplicateJustification}></textarea>
							</details>
						{/if}

						{#if message}
							<div role="status" class="form-message" class:bad={!message.ok}>{message.text}</div>
						{/if}

						<div class="actions">
							<button
								class="btn btn-secondary"
								type="submit"
								name="decision"
								value="rejected"
								style="color: var(--danger);"
								title="Final: the maker can't resubmit this project. Use Request changes for fixable work."
								disabled={busy || data.isOwnProject || p.status === 'draft'}
								onclick={(e) => {
									if (
										!confirm(
											"Reject for good? The maker won't be able to resubmit this project. Use Request changes if it can be fixed."
										)
									)
										e.preventDefault();
								}}
							>
								Reject
							</button>
							<div style="display: flex; gap: 8px; flex-wrap: wrap;">
								<button
									class="btn btn-secondary"
									type="submit"
									name="decision"
									value="changes_requested"
									disabled={busy || data.isOwnProject || p.status === 'draft'}
								>
									Request changes
								</button>
								<button
									class="btn btn-primary"
									type="submit"
									name="decision"
									value="approved"
									disabled={busy || data.isOwnProject || p.status === 'draft'}
								>
									Approve
								</button>
							</div>
						</div>
					</form>
				{/if}
			</section>
		</div>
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
	.back {
		font-size: 12.5px;
		font-weight: 700;
		color: var(--ink);
		text-decoration: underline;
	}
	.review-grid {
		display: grid;
		grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);
		gap: 12px;
		align-items: start;
	}
	.col {
		display: flex;
		flex-direction: column;
		gap: 12px;
		min-width: 0;
	}
	/* Sections are separated by a line, not boxed (admin pages are flat). */
	.card {
		background: transparent;
		border: none;
		border-top: 1.5px solid light-dark(#e2d1b9, #4d4036);
		border-radius: 0;
		padding: 16px 0 6px;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.card-title {
		font-family: 'Fredoka', sans-serif;
		font-size: 15px;
		font-weight: 700;
		margin: 0;
		color: var(--ink);
	}
	.shot {
		max-height: 280px;
		width: 100%;
		object-fit: contain;
		border-radius: 8px;
		border: 1.5px solid var(--ink);
		background: var(--paper);
	}
	.shot.empty {
		height: 120px;
		display: flex;
		align-items: center;
		justify-content: center;
		color: var(--danger);
		font-size: 12px;
	}
	/* Every note about the project looks the same: a plain outlined box, its label on top. */
	.callout {
		font-size: 12.5px;
		line-height: 1.45;
		padding: 8px 10px;
		border: 1.5px solid rgba(var(--ink-rgb), 0.18);
		border-radius: 10px;
		color: var(--text-1);
		white-space: pre-wrap;
	}
	.callout strong {
		display: block;
		color: var(--ink);
		white-space: normal;
	}
	.chip {
		display: inline-flex;
		align-items: center;
		background: light-dark(#f0e6dc, #3a312a);
		border-radius: 8px;
		padding: 2px 8px;
	}
	.tlink {
		color: var(--ink);
		text-decoration: underline;
		font-weight: 600;
	}
	.avatar {
		width: 44px;
		height: 44px;
		border-radius: 50%;
		border: 2px solid var(--ink);
		object-fit: cover;
		background: var(--paper);
		flex-shrink: 0;
	}
	.tone {
		font-size: 11px;
		padding: 2px 8px;
		border-radius: 8px;
		font-weight: 600;
	}
	.tone.good {
		background: var(--ok-bg);
		color: var(--ok-3);
	}
	.tone.wait,
	.hint {
		font-size: 12px;
		color: var(--muted);
		margin: 10px 0 6px;
	}
	.justification p {
		margin: 4px 0 0;
		white-space: pre-line;
	}
	.tone.bad {
		background: var(--danger-bg);
		color: var(--danger);
	}
	/* Checks use the same two looks as the rest of the site: a plain note when all is well, and
	   the warning box when something needs a look. */
	.check {
		font-size: 12.5px;
		line-height: 1.45;
		border: 1.5px solid rgba(var(--ink-rgb), 0.18);
		border-radius: 10px;
		padding: 8px 10px;
		margin-bottom: 4px;
		color: var(--text-1);
	}
	.check.wait,
	.check.bad {
		border: 2px solid var(--ink);
		background: var(--fill-warm);
	}
	.dup-banner {
		background: var(--danger-2);
		color: light-dark(#fff, #1b1512);
		border: 2px solid var(--ink);
		border-radius: 14px;
		padding: 12px 14px;
	}
	.dup-banner a {
		color: light-dark(#fff, #1b1512);
		text-decoration: underline;
	}
	.dup-list {
		margin: 0;
		padding-left: 18px;
		display: flex;
		flex-direction: column;
		gap: 6px;
		font-size: 12.5px;
	}
	.dup-field label {
		color: var(--danger);
	}
	.dup-field textarea {
		border-color: var(--danger-2);
		background: light-dark(#fff6f6, #38201e);
	}
	details summary {
		cursor: pointer;
		font-weight: 700;
		font-size: 12px;
		margin: 4px 0;
	}
	.payload {
		background: var(--ink);
		color: var(--fill-peach);
		font-size: 11px;
		padding: 10px;
		border-radius: 8px;
		max-height: 320px;
		overflow: auto;
		white-space: pre-wrap;
		word-break: break-word;
	}
	.timeline {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 8px;
		font-size: 12.5px;
	}
	.timeline li {
		border-left: 3px solid var(--tan);
		padding: 2px 0 2px 10px;
	}
	.timeline li.internal {
		border-left-color: light-dark(#4c3575, #c9b0f2);
		background: light-dark(#f3f0fa, #2b2533);
		border-radius: 0 8px 8px 0;
		padding: 6px 8px 6px 10px;
	}
	.internal-tag {
		margin-left: 6px;
		font-size: 9.5px;
		text-transform: uppercase;
		background: light-dark(#4c3575, #c9b0f2);
		color: light-dark(#fff, #1b1512);
		border-radius: 6px;
		padding: 1px 6px;
		letter-spacing: 0.5px;
	}
	.label {
		font-size: 12px;
		font-weight: 700;
		color: var(--text-2);
	}
	.paws-box {
		font-family: 'Fredoka', sans-serif;
		font-weight: 700;
		font-size: 18px;
		color: var(--accent);
		padding: 4px 12px;
		background: var(--surface);
		border: 2px solid var(--ink);
		border-radius: 10px;
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.actions {
		display: flex;
		justify-content: space-between;
		gap: 8px;
		flex-wrap: wrap;
		margin-top: 8px;
	}
	.actions .btn {
		display: inline-flex;
		align-items: center;
		gap: 5px;
	}
	.actions .btn:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
	.form-message {
		margin-top: 8px;
		font-size: 12.5px;
		font-weight: 600;
		color: var(--ink);
	}
	.form-message.bad {
		color: var(--danger);
	}
	@media (max-width: 900px) {
		.review-grid {
			grid-template-columns: 1fr;
		}
		/* One column: the maker and the review form come first, right under the title, so the
		   Approve / Request changes / Reject buttons aren't below every other card. */
		.review-grid > .col:last-child {
			order: -1;
		}
	}
	.name-note {
		display: grid;
		gap: 6px;
		margin-top: 12px;
	}
	.name-note label {
		font-weight: 600;
		font-size: 13px;
	}
	.name-note .hint {
		font-size: 11.5px;
		color: var(--muted);
	}
	.name-note button {
		justify-self: start;
	}
</style>
