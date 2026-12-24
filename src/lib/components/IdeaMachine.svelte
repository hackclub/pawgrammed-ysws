<script lang="ts">
	import { enhance } from '$app/forms';
	import { onDestroy, onMount, untrack } from 'svelte';
	import { trackIdeaRolled } from '#lib/analytics.ts';
	import {
		CATEGORIES,
		LAPSE_CATEGORIES,
		REEL_FACES,
		grantFor,
		prizeFor,
		withArticle,
		rollIdea,
		type CategoryId,
		type Idea,
		type Reel
	} from '#lib/ideas.ts';

	let {
		prizes,
		pawsPerHour,
		suggested = [],
		disabled = false,
		busy = false,
		autoRoll = false,
		onstart
	}: {
		/** What is in the shop right now, to say what an idea's paws would buy. */
		prizes: { name: string; price: number; kind: string }[];
		pawsPerHour: number;
		/** Kinds of project to start with, worked out from the maker's Hackatime languages. */
		suggested?: CategoryId[];
		/** Projects can't be started right now (read-only mode). */
		disabled?: boolean;
		busy?: boolean;
		/** Spin once as soon as it appears (the maker has already asked for an idea). */
		autoRoll?: boolean;
		onstart: NonNullable<Parameters<typeof enhance>[1]>;
	} = $props();

	const REELS: { reel: Reel; label: string }[] = [
		{ reel: 'animal', label: 'Animal' },
		{ reel: 'build', label: 'Build' },
		{ reel: 'twist', label: 'Twist' }
	];
	// When each reel stops, so they land one after another like a slot machine.
	const STOP_AFTER: Record<Reel, number> = { animal: 450, build: 750, twist: 1050 };
	const TICK = 70;

	// The suggestion is only where the chips start.
	let kinds = $state<CategoryId[]>(untrack(() => [...suggested]));
	let idea = $state<Idea | null>(null);
	let locked = $state<Reel[]>([]);
	let spinning = $state(false);
	let faces = $state<Record<Reel, string>>({ animal: '?', build: '?', twist: '?' });
	let timer: ReturnType<typeof setInterval> | undefined;
	onDestroy(() => clearInterval(timer));
	onMount(() => {
		if (autoRoll) roll();
	});

	const allLocked = $derived(idea !== null && locked.length === REELS.length);
	const paws = $derived(idea ? idea.hours * pawsPerHour : 0);
	const prize = $derived(idea ? prizeFor(paws, prizes) : null);
	const grant = $derived(idea ? grantFor(paws, prizes, idea.key, prize?.name) : null);
	/** "a Domain Grant or $15 of Pet Food Grant", or whichever half there is. */
	const buys = $derived(
		[prize && withArticle(prize.name), grant && `$${grant.dollars} of ${grant.name}`]
			.filter((part) => part)
			.join(' or ')
	);

	function toggleKind(kind: CategoryId) {
		kinds = kinds.includes(kind) ? kinds.filter((k) => k !== kind) : [...kinds, kind];
	}

	function toggleLock(reel: Reel) {
		locked = locked.includes(reel) ? locked.filter((r) => r !== reel) : [...locked, reel];
	}

	const faceOf = (next: Idea, reel: Reel) => next[reel];
	const randomFace = (reel: Reel) =>
		REEL_FACES[reel][Math.floor(Math.random() * REEL_FACES[reel].length)]!;

	function roll() {
		if (spinning || allLocked) return;
		const next = rollIdea({ categories: kinds, current: idea, locked });
		trackIdeaRolled(next.key);
		const moving = REELS.map((r) => r.reel).filter((r) => !(idea && locked.includes(r)));
		const land = () => {
			clearInterval(timer);
			faces = { animal: next.animal, build: next.build, twist: next.twist };
			idea = next;
			spinning = false;
		};
		if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return land();

		spinning = true;
		const started = performance.now();
		const last = Math.max(...moving.map((r) => STOP_AFTER[r]));
		clearInterval(timer);
		timer = setInterval(() => {
			const elapsed = performance.now() - started;
			if (elapsed >= last) return land();
			for (const reel of moving)
				faces[reel] = elapsed >= STOP_AFTER[reel] ? faceOf(next, reel) : randomFace(reel);
		}, TICK);
	}
</script>

<section class="idea-machine" aria-label="Idea machine">
	<div class="pick">
		<header>
			<h3>need an idea?</h3>
			<p>Roll for an animal, something to build and a twist. Lock the ones you like.</p>
		</header>

		<div class="kinds">
			<span class="kinds-label" id="idea-kinds">I want to make</span>
			<div class="chips" role="group" aria-labelledby="idea-kinds">
				{#each CATEGORIES as c (c.id)}
					<button
						type="button"
						class="chip"
						class:on={kinds.includes(c.id)}
						aria-pressed={kinds.includes(c.id)}
						onclick={() => toggleKind(c.id)}
					>
						{c.label}
					</button>
				{/each}
			</div>
		</div>

		<div class="reels" class:spinning>
			{#each REELS as { reel, label } (reel)}
				{@const isLocked = idea !== null && locked.includes(reel)}
				<div class="reel reel-{reel}" class:locked={isLocked}>
					<div class="reel-top">
						<span class="reel-label">{label}</span>
						<button
							type="button"
							class="lock"
							class:on={isLocked}
							aria-pressed={isLocked}
							aria-label="{isLocked ? 'Unlock' : 'Lock'} the {label.toLowerCase()}"
							disabled={idea === null || spinning}
							onclick={() => toggleLock(reel)}
						>
							{#if isLocked}
								<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
									<path
										d="M5 7V5a3 3 0 0 1 6 0v2"
										fill="none"
										stroke="currentColor"
										stroke-width="1.8"
										stroke-linecap="round"
									/>
									<rect x="3" y="7" width="10" height="7.5" rx="1.8" fill="currentColor" />
								</svg>
							{:else}
								Lock
							{/if}
						</button>
					</div>
					<p class="face" class:blank={idea === null && !spinning}>{faces[reel]}</p>
				</div>
			{/each}
		</div>
	</div>

	<div class="outcome">
		<div class="result" class:empty={idea === null && !spinning} aria-live="polite">
			{#if idea && !spinning}
				<h4>{idea.title}</h4>
				<p>{idea.pitch}</p>
				<p><strong>First hour:</strong> {idea.firstHour}</p>
				<p class="worth">
					About {idea.hours} hours of building = <strong>{paws} paws</strong>{#if buys}, enough for {buys}{/if}.
				</p>
				{#if LAPSE_CATEGORIES.includes(idea.category)}
					<p class="lapse">
						Parts of this aren't typed into a code editor. Record those with
						<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- external link -->
						<a href="https://lapse.hackclub.com" target="_blank" rel="noopener noreferrer">Lapse</a>
						so the time still counts.
					</p>
				{/if}
			{/if}
		</div>

		<div class="actions">
			<button
				type="button"
				class="btn {idea ? 'btn-secondary' : 'btn-primary'}"
				disabled={spinning || allLocked || busy}
				onclick={roll}
			>
				{idea ? 'Roll again' : 'Roll for an idea'}
			</button>
			{#if idea}
				<form method="POST" action="?/startIdea" use:enhance={onstart}>
					<input type="hidden" name="idea" value={idea.key} />
					<button type="submit" class="btn btn-primary" disabled={spinning || busy || disabled}>
						Start this project
					</button>
				</form>
			{/if}
		</div>
		{#if allLocked}
			<p class="kinds-hint">All three are locked. Unlock one to roll again.</p>
		{/if}
	</div>
</section>

<style>
	.idea-machine {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 12px;
		width: 100%;
		text-align: left;
		color: var(--ink);
	}

	.pick,
	.outcome {
		display: flex;
		flex-direction: column;
		gap: 12px;
		min-width: 0;
	}

	/* With room to spare (the wide panel on the Projects page), the idea sits beside the reels. */
	@container idea (min-width: 720px) {
		.idea-machine {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
			gap: 20px;
			align-items: stretch;
		}

		.outcome .result {
			flex: 1;
		}
	}

	header h3 {
		font-family: 'main', cursive, sans-serif;
		font-weight: normal;
		letter-spacing: 0.5px;
		font-size: 24px;
		margin: 0 0 2px;
	}

	header p {
		margin: 0;
		font-size: 14px;
		color: var(--text-2);
	}

	.kinds {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.kinds-label {
		font-size: 13px;
		font-weight: 600;
	}

	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}

	.chip,
	.lock {
		border: 1.5px solid var(--ink);
		border-radius: 999px;
		background: var(--paper);
		color: var(--ink);
		font-family: inherit;
		font-weight: 600;
		cursor: pointer;
	}

	.chip {
		min-height: 32px;
		padding: 4px 14px;
		font-size: 13px;
	}

	.chip.on,
	.lock.on {
		background: var(--ink);
		color: var(--paper);
	}

	.chip:focus-visible,
	.lock:focus-visible {
		outline: 3px solid var(--accent);
		outline-offset: 2px;
	}

	.kinds-hint {
		margin: 0;
		font-size: 12.5px;
		color: var(--text-3);
	}

	.reels {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 8px;
	}

	.reel {
		display: flex;
		flex-direction: column;
		gap: 6px;
		min-width: 0;
		padding: 10px 12px 12px;
		border: 2px solid var(--ink);
		border-radius: 12px;
		background: var(--surface);
	}

	.reel-twist {
		grid-column: 1 / -1;
	}

	.reel.locked {
		background: var(--fill);
	}

	.reel-top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}

	.reel-label {
		font-size: 12.5px;
		font-weight: 600;
		color: var(--text-3);
	}

	.lock {
		display: inline-grid;
		place-items: center;
		min-height: 24px;
		padding: 2px 10px;
		font-size: 11.5px;
	}

	/* Locked: just the padlock, in a smaller dark pill. */
	.lock.on {
		padding: 2px 7px;
	}

	.lock:disabled {
		opacity: 0.4;
		cursor: default;
	}

	.face {
		margin: 0;
		font-family: 'main', cursive, sans-serif;
		font-size: clamp(18px, 1.7cqw, 22px);
		line-height: 1.25;
		letter-spacing: 0.3px;
		overflow-wrap: anywhere;
	}

	/* Room for two lines, so the card doesn't jump while the sentences fly past. */
	.reel-twist .face {
		font-family: inherit;
		font-size: 15px;
		font-weight: 600;
		letter-spacing: 0;
		min-height: 2.5em;
	}

	.face.blank {
		color: light-dark(#b9a892, #6a5b4d);
	}

	.spinning .reel:not(.locked) .face {
		color: var(--text-3);
	}

	/* Plain text beside the reels. It keeps its height through a spin, so the buttons stay put. */
	.result {
		display: flex;
		flex-direction: column;
		gap: 6px;
		min-height: 132px;
		font-size: 14px;
		line-height: 1.45;
		color: var(--text-1);
	}

	.result.empty {
		display: none;
	}

	.result h4 {
		margin: 0;
		font-family: 'main', cursive, sans-serif;
		font-weight: normal;
		letter-spacing: 0.5px;
		font-size: 20px;
		color: var(--ink);
	}

	.result p {
		margin: 0;
	}

	.worth {
		color: var(--ink);
	}

	.lapse {
		font-size: 13px;
	}

	.lapse a {
		color: var(--ink);
		font-weight: 600;
		text-decoration: underline;
		text-underline-offset: 2px;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 8px;
	}

	/* The shared buttons size themselves to the dashboard; here they'd shrink with the panel. */
	.actions .btn {
		font-size: 14px;
		padding: 8px 16px;
	}

	@media (max-width: 480px) {
		.reels {
			grid-template-columns: 1fr;
		}

		.actions > *,
		.actions .btn {
			flex: 1 1 auto;
			justify-content: center;
		}

		.actions form .btn {
			width: 100%;
		}
	}
</style>
