<script lang="ts">
	import '#lib/styles/landing.css';
	import { onMount } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import ThemePicker from '#lib/components/ThemePicker.svelte';
	import ThemeToggle from '#lib/components/ThemeToggle.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const LOGIN_ERRORS: Record<string, string> = {
		denied: 'Login was cancelled. Come back whenever you are ready!',
		missing_code: 'Hack Club did not send back a login code. Please try logging in again.',
		session_expired: 'That login took too long and expired. Please try logging in again.',
		token_exchange_failed: 'We could not finish logging you in with Hack Club. Please try again.',
		identity_unavailable: 'We could not read your Hack Club account details. Please try again.'
	};
	const loginError = $derived.by(() => {
		const code = page.url.searchParams.get('error');
		if (!code) return null;
		return LOGIN_ERRORS[code] ?? 'Something went wrong logging you in. Please try again.';
	});

	const SLACK = 'https://hackclub.enterprise.slack.com/archives/C0C5HMQE9RD';

	// "dec 20" from "2026-12-20", read as written so no time zone can shift the day.
	const MONTHS = [
		'jan',
		'feb',
		'mar',
		'apr',
		'may',
		'jun',
		'jul',
		'aug',
		'sep',
		'oct',
		'nov',
		'dec'
	];
	const shortDate = (day: string) => {
		const [, month, date] = day.split('-').map(Number);
		return `${MONTHS[(month ?? 1) - 1]} ${date}`;
	};

	const faqs = [
		{
			q: 'Is this free?',
			a: 'Yep! No entry fee, all we require is you and your questionable amount of free time.'
		},
		{
			q: 'What can I ship?',
			a: 'Anything related to animals! If your fellow animal lovers would mess with it, ship it!'
		},
		{ q: 'Am I eligible?', a: "If you're 13-18, you're in!" },
		{
			q: 'Do I need Hackatime?',
			a: "Non-negotiable! It tracks the amount of time you spent on your project, without it we can't give you any prizes."
		}
	];
	const openFaqs = new SvelteSet<number>();
	const toggleFaq = (i: number) => (openFaqs.has(i) ? openFaqs.delete(i) : openFaqs.add(i));

	// Two rows of rewards drift in opposite directions. Each row gets every other item, so the
	// same reward never shows in both rows at once; a short row is repeated so it can loop.
	const imgSrc = (src: string) =>
		!src
			? '/images/catears.jpg'
			: /^(https?:)?\/\//.test(src) || src.startsWith('/')
				? src
				: `/${src}`;
	const rows = $derived.by(() => {
		const items = data.rewards;
		const split =
			items.length > 1
				? [items.filter((_, i) => i % 2 === 0), items.filter((_, i) => i % 2 === 1)]
				: [items];
		return split.map((list) => {
			const reps = Math.max(1, Math.ceil(7 / list.length));
			return Array.from({ length: reps }, () => list).flat();
		});
	});
	// Small fixed tilts, so the cards look laid down by hand rather than lined up.
	const TILTS = [-2.5, 1.5, -1, 2.5, -1.8, 0.8, 2, -0.6];

	// ---------- intro: the paw appears, then zooms in on its own ----------
	// Scrolling, tapping or a key press skips ahead. Skipped entirely when coming back from a
	// failed login (so the message is seen straight away) and for reduced-motion users.
	let introDone = $state(page.url.searchParams.has('error'));
	let introOverlay = $state<HTMLDivElement>();
	let introPaw = $state<HTMLImageElement>();
	let introFlash = $state<HTMLDivElement>();

	function runIntro() {
		const overlay = introOverlay;
		const paw = introPaw;
		const flash = introFlash;
		if (!overlay || !paw || !flash) return () => {};
		if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
			introDone = true;
			return () => {};
		}

		document.body.classList.add('intro-active');
		let completed = false;
		let zooming = false;
		const timers: ReturnType<typeof setTimeout>[] = [];
		const later = (fn: () => void, ms: number) => timers.push(setTimeout(fn, ms));
		let anim: Animation | undefined;
		let dim: Animation | undefined;

		// The paw scales around the middle of its big pad (transform-origin in landing.css);
		// translateY lines that pad up with the middle of the screen as it grows, so the
		// white pad is what ends up filling it.
		const rest = 'translateY(0) scale(1)';
		const big = 'translateY(-16.4%) scale(70)';

		const detach = () => {
			window.removeEventListener('wheel', skip);
			window.removeEventListener('touchstart', skip);
			window.removeEventListener('keydown', skip);
			overlay.removeEventListener('click', skip);
		};

		const completeIntro = () => {
			if (completed) return;
			completed = true;
			detach();
			flash.style.transition = 'none';
			flash.style.opacity = '1';
			window.scrollTo(0, 0);
			later(() => {
				overlay.style.transition = 'opacity 0.5s ease-out';
				overlay.style.opacity = '0';
				later(() => {
					document.body.classList.remove('intro-active');
					introDone = true;
				}, 500);
			}, 60);
		};

		// A quick squash down, then a fast zoom until the pad covers everything.
		const zoom = (fast: boolean) => {
			if (zooming || completed) return;
			zooming = true;
			paw.style.transition = 'none';
			paw.style.opacity = '1';
			const from = getComputedStyle(paw).transform;
			anim = paw.animate(
				[
					{ transform: from === 'none' ? rest : from, easing: 'cubic-bezier(0.3, 0, 0.2, 1)' },
					{
						transform: 'translateY(0) scale(0.8)',
						offset: 0.3,
						easing: 'cubic-bezier(0.7, 0, 0.9, 0.4)'
					},
					{ transform: big }
				],
				{ duration: fast ? 520 : 760, fill: 'forwards' }
			);
			anim.onfinish = completeIntro;
			// At night the white pad filling the screen would flash it white: the paw fades almost
			// out over the black during the squash, before it grows, so the pad grows in dark.
			if (document.documentElement.dataset.theme === 'dark') {
				dim = paw.animate(
					[
						{ opacity: 1, easing: 'ease-in-out' },
						{ opacity: 0.08, offset: 0.32 },
						{ opacity: 0.08 }
					],
					{ duration: fast ? 520 : 760, fill: 'forwards' }
				);
			}
		};

		function skip(e: Event) {
			if (e.type === 'wheel') e.preventDefault();
			zoom(true);
		}

		window.addEventListener('wheel', skip, { passive: false });
		window.addEventListener('touchstart', skip, { passive: true });
		window.addEventListener('keydown', skip);
		overlay.addEventListener('click', skip);

		// Fade the paw in, let it sit for a moment, then squash and zoom.
		later(() => paw.classList.add('visible'), 150);
		later(() => zoom(false), 1300);

		return () => {
			completed = true;
			detach();
			anim?.cancel();
			dim?.cancel();
			timers.forEach(clearTimeout);
			document.body.classList.remove('intro-active');
		};
	}

	// ---------- login button tail: swishes once per hover ----------
	let tailPath = $state<SVGPathElement>();
	type Pt = { x: number; y: number };
	const tailBase: Pt[] = [
		{ x: 14, y: 0 },
		{ x: 18, y: 18 },
		{ x: 35, y: 35 },
		{ x: 62, y: 45 },
		{ x: 95, y: 37 },
		{ x: 128, y: 29 },
		{ x: 160, y: 33 },
		{ x: 186, y: 40 }
	];
	function catmullRom(pts: Pt[]) {
		let d = `M ${pts[0]!.x.toFixed(1)},${pts[0]!.y.toFixed(1)}`;
		for (let i = 0; i < pts.length - 1; i++) {
			const p0 = pts[Math.max(0, i - 1)]!;
			const p1 = pts[i]!;
			const p2 = pts[i + 1]!;
			const p3 = pts[Math.min(pts.length - 1, i + 2)]!;
			const cp1x = p1.x + (p2.x - p0.x) / 6;
			const cp1y = p1.y + (p2.y - p0.y) / 6;
			const cp2x = p2.x - (p3.x - p1.x) / 6;
			const cp2y = p2.y - (p3.y - p1.y) / 6;
			d += ` C ${cp1x.toFixed(1)},${cp1y.toFixed(1)} ${cp2x.toFixed(1)},${cp2y.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`;
		}
		return d;
	}
	const tailRest = catmullRom(tailBase);
	const SWISH_MS = 1100;
	let swishing = false;
	let swished = false;
	let swishFrame = 0;
	let swishTimer: ReturnType<typeof setTimeout> | undefined;

	function swish() {
		if (swishing || swished || !tailPath) return;
		const path = tailPath;
		swished = true;
		swishing = true;
		let start = 0;
		const n = tailBase.length;
		const step = (now: number) => {
			if (!start) start = now;
			const p = Math.min(1, (now - start) / SWISH_MS);
			const envelope = Math.sin(Math.PI * p);
			const pts = tailBase.map((pt, i) => {
				if (i === 0) return { x: pt.x, y: pt.y };
				const s = i / (n - 1);
				const wave1 = Math.sin(2.2 * Math.PI * p - 2.6 * s);
				const wave2 = 0.25 * Math.sin(4.4 * Math.PI * p - 4.0 * s);
				const dy = (wave1 + wave2) * 20 * Math.pow(s, 1.4) * envelope;
				const dx = -Math.cos(2.2 * Math.PI * p - 2.6 * s) * 10 * Math.pow(s, 1.6) * envelope;
				return { x: pt.x + dx, y: pt.y + dy };
			});
			path.setAttribute('d', catmullRom(pts));
			if (p < 1) {
				swishFrame = requestAnimationFrame(step);
			} else {
				path.setAttribute('d', tailRest);
				swishing = false;
			}
		};
		swishFrame = requestAnimationFrame(step);
	}
	function swishTouch() {
		swish();
		clearTimeout(swishTimer);
		swishTimer = setTimeout(() => (swished = false), SWISH_MS + 200);
	}

	// ---------- "How does this work?" paw-print trail ----------
	let pathwayWrap = $state<HTMLDivElement>();
	let pathwayTrail = $state<SVGPathElement>();
	let svgSize = $state({ w: 0, h: 0 });
	let trailD = $state('');
	let pawPrints = $state<{ x: number; y: number; angle: number }[]>([]);

	function renderPath() {
		const wrap = pathwayWrap;
		const trail = pathwayTrail;
		if (!wrap || !trail) return;
		const wrapRect = wrap.getBoundingClientRect();
		const svgW = wrapRect.width;
		const svgH = wrapRect.height;
		if (svgW === 0 || svgH === 0) return;
		svgSize = { w: svgW, h: svgH };

		const nodes: Pt[] = [];
		wrap.querySelectorAll('.pathway-stop .node-circle').forEach((circle) => {
			const r = circle.getBoundingClientRect();
			nodes.push({
				x: r.left + r.width / 2 - wrapRect.left,
				y: r.top + r.height / 2 - wrapRect.top
			});
		});
		if (nodes.length < 2) return;

		const all = [{ x: svgW / 2, y: 15 }, ...nodes, { x: svgW / 2, y: nodes.at(-1)!.y + 55 }];
		let d = `M ${all[0]!.x.toFixed(1)} ${all[0]!.y.toFixed(1)}`;
		for (let i = 0; i < all.length - 1; i++) {
			const prev = (i > 0 ? all[i - 1] : all[0])!;
			const curr = all[i]!;
			const next = all[i + 1]!;
			const future = i + 2 < all.length ? all[i + 2]! : next;
			const cp1x = curr.x + (next.x - prev.x) / 6;
			const cp1y = curr.y + (next.y - prev.y) / 6;
			const cp2x = next.x - (future.x - curr.x) / 6;
			const cp2y = next.y - (future.y - curr.y) / 6;
			d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${next.x.toFixed(1)} ${next.y.toFixed(1)}`;
		}
		// Measure on the element right away; the template copy updates on the next render.
		trail.setAttribute('d', d);
		trailD = d;

		const totalLen = trail.getTotalLength();
		if (!totalLen || Number.isNaN(totalLen)) return;

		const prints: { x: number; y: number; angle: number }[] = [];
		const marks: typeof steps = [];
		const stride = 38;
		let count = 0;
		for (let dist = 20; dist < totalLen - 16; dist += stride) {
			const pt = trail.getPointAtLength(dist);
			if (nodes.some((nd) => Math.hypot(pt.x - nd.x, pt.y - nd.y) < 30)) continue;
			const ahead = trail.getPointAtLength(Math.min(totalLen, dist + 4));
			const behind = trail.getPointAtLength(Math.max(0, dist - 4));
			const angleRad = Math.atan2(ahead.y - behind.y, ahead.x - behind.x);
			const angleDeg = (angleRad * 180) / Math.PI + 90;
			const isLeft = count % 2 === 0;
			const offset = isLeft ? -7 : 7;
			const normal = angleRad + Math.PI / 2;
			prints.push({
				x: pt.x + Math.cos(normal) * offset,
				y: pt.y + Math.sin(normal) * offset,
				angle: angleDeg + (isLeft ? -6 : 6)
			});
			marks.push({ dist, side: offset, turn: isLeft ? -6 : 6 });
			count++;
		}
		pawPrints = prints;
		steps = marks;
		buildWalk();
	}

	// ---------- the pink paw walks the trail as the page scrolls ----------
	// It rests at the foot of the first screen, then walks the paw-print trail, staying around
	// the middle of the window. It steps from print to print, left then right, and each print
	// it has stood on turns pink. Each stop wakes up as it gets there; it hops over the numbers.
	let walker = $state<HTMLAnchorElement>();
	/** The route in page coordinates, a point every few pixels. dist is how far along the trail
	 * the point is (negative on the way to the trail's start); angle is which way it heads. */
	let walk: { x: number; y: number; dist: number; angle: number }[] = [];
	/** The trail's prints in order: how far along they are, which side, and their slight turn. */
	let steps: { dist: number; side: number; turn: number }[] = [];
	/** Page height of each numbered stop. */
	let stopHeights: number[] = [];
	let walkRest: Pt = { x: 0, y: 0 };
	let walkFrame = 0;
	let waitTimer: ReturnType<typeof setTimeout> | undefined;
	/** Whether the walk is on at all (off for reduced motion). */
	let live = $state(false);
	/** How many prints the paw has stood on, how many stops it has reached, and whether it is
	 * at the end of the trail. */
	let stamped = $state(0);
	let reached = $state(0);
	let arrived = $state(false);

	function buildWalk() {
		const el = walker;
		const wrap = pathwayWrap;
		const trail = pathwayTrail;
		const bar = el?.offsetParent;
		walk = [];
		if (!el || !wrap || !trail || !bar) return placeWalker();
		if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return placeWalker();
		const total = trail.getTotalLength();
		if (!total || Number.isNaN(total)) return placeWalker();

		// offsetLeft/offsetTop ignore the transform that moves the paw, so this is where it rests.
		const barRect = bar.getBoundingClientRect();
		walkRest = {
			x: barRect.left + window.scrollX + el.offsetLeft + el.offsetWidth / 2,
			y: barRect.top + window.scrollY + el.offsetTop + el.offsetHeight / 2
		};
		const wrapRect = wrap.getBoundingClientRect();
		const ox = wrapRect.left + window.scrollX;
		const oy = wrapRect.top + window.scrollY;
		stopHeights = [...wrap.querySelectorAll('.pathway-stop .node-circle')].map((circle) => {
			const r = circle.getBoundingClientRect();
			return r.top + r.height / 2 + window.scrollY;
		});

		const STEP = 6;
		const pts: (Pt & { dist: number })[] = [];
		// Straight down from where it rests to where the trail starts, then along the trail.
		const first = trail.getPointAtLength(0);
		const start = { x: first.x + ox, y: first.y + oy };
		const lead = Math.hypot(start.x - walkRest.x, start.y - walkRest.y);
		for (let d = 0; d < lead; d += STEP) {
			const t = d / lead;
			pts.push({
				x: walkRest.x + (start.x - walkRest.x) * t,
				y: walkRest.y + (start.y - walkRest.y) * t,
				dist: d - lead
			});
		}
		for (let d = 0; d <= total; d += STEP) {
			const p = trail.getPointAtLength(d);
			pts.push({ x: p.x + ox, y: p.y + oy, dist: d });
		}
		// The route is found by height, so each point is at least as low as the one before.
		let lowest = -Infinity;
		walk = pts.map((p, i) => {
			lowest = Math.max(lowest, p.y);
			const a = pts[Math.max(0, i - 2)]!;
			const b = pts[Math.min(pts.length - 1, i + 2)]!;
			return {
				x: p.x,
				y: lowest,
				dist: p.dist,
				angle: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI
			};
		});
		placeWalker();
	}

	function placeWalker() {
		const el = walker;
		if (!el) return;
		live = walk.length > 1;
		if (!live) {
			el.style.transform = '';
			el.classList.remove('walking', 'waiting');
			stamped = 0;
			reached = 0;
			arrived = false;
			return;
		}
		// Where on the page the paw should be: it starts at rest, drifts up to the middle of the
		// window over the first half-screen of scrolling, then keeps that height.
		const s = window.scrollY;
		const vh = window.innerHeight;
		const eased = Math.min(1, s / (vh / 2));
		const target = s + walkRest.y + (vh * 0.5 - walkRest.y) * eased;

		let lo = 0;
		let hi = walk.length - 1;
		while (lo < hi) {
			const mid = (lo + hi) >> 1;
			if (walk[mid]!.y < target) lo = mid + 1;
			else hi = mid;
		}
		const p = walk[lo]!;
		const before = walk[lo - 1];
		// Between two route points, so it moves smoothly rather than in small jumps.
		const f = before && p.y > before.y ? Math.min(1, (target - before.y) / (p.y - before.y)) : 1;
		const from = before ?? p;
		let x = from.x + (p.x - from.x) * f;
		let y = from.y + (p.y - from.y) * f;
		const dist = from.dist + (p.dist - from.dist) * f;

		// The gait. Before the trail it sways a little. On the trail it goes from one print to the
		// next: sideways across the trail, turned the way the print is, lifted in between. Where
		// prints are missing (around a numbered stop) the step is longer and it lifts higher.
		let side = 0;
		let turn = 0;
		let lift = 0;
		let done = 0;
		if (dist < 0) side = Math.sin(dist / 24) * 4 * Math.min(1, lo / 6);
		else {
			while (done < steps.length && steps[done]!.dist <= dist) done++;
			const a = steps[done - 1];
			const b = steps[done];
			if (a && b) {
				const t = (dist - a.dist) / (b.dist - a.dist);
				const ease = (1 - Math.cos(Math.PI * t)) / 2;
				side = a.side + (b.side - a.side) * ease;
				turn = a.turn + (b.turn - a.turn) * ease;
				lift = Math.sin(Math.PI * t) * Math.min(2.4, (b.dist - a.dist) / 38);
			} else if (a ?? b) {
				side = (a ?? b)!.side;
				turn = (a ?? b)!.turn;
			}
		}
		const across = ((p.angle + 90) * Math.PI) / 180;
		x += Math.cos(across) * side;
		y += Math.sin(across) * side;

		const moving = lo > 0;
		el.classList.toggle('walking', moving);
		// Heading straight down is 90 degrees, which is how the paw is drawn (toes down).
		el.style.transform = moving
			? `translate(${(x - walkRest.x).toFixed(1)}px, ${(y - walkRest.y).toFixed(1)}px) rotate(${(p.angle - 90 + turn).toFixed(1)}deg) scale(${(1 + lift * 0.14).toFixed(3)})`
			: '';
		stamped = done;
		reached = stopHeights.filter((h) => y >= h - 8).length;
		arrived = lo === walk.length - 1;
	}

	function onWalkScroll() {
		cancelAnimationFrame(walkFrame);
		walkFrame = requestAnimationFrame(placeWalker);
		// Stop scrolling part-way down the trail and the paw taps, waiting for you.
		walker?.classList.remove('waiting');
		clearTimeout(waitTimer);
		waitTimer = setTimeout(() => {
			if (live && walker?.classList.contains('walking') && !arrived)
				walker.classList.add('waiting');
		}, 900);
	}

	onMount(() => {
		const stopIntro = introDone ? () => {} : runIntro();
		tailPath?.setAttribute('d', tailRest);

		renderPath();
		const ro = new ResizeObserver(() => renderPath());
		if (pathwayWrap) ro.observe(pathwayWrap);
		let resizeTimer: ReturnType<typeof setTimeout> | undefined;
		const onResize = () => {
			clearTimeout(resizeTimer);
			resizeTimer = setTimeout(renderPath, 40);
		};
		window.addEventListener('resize', onResize);
		window.addEventListener('load', renderPath);
		window.addEventListener('scroll', onWalkScroll, { passive: true });
		void document.fonts?.ready.then(renderPath);

		return () => {
			stopIntro();
			ro.disconnect();
			clearTimeout(resizeTimer);
			clearTimeout(swishTimer);
			cancelAnimationFrame(swishFrame);
			cancelAnimationFrame(walkFrame);
			clearTimeout(waitTimer);
			window.removeEventListener('scroll', onWalkScroll);
			window.removeEventListener('resize', onResize);
			window.removeEventListener('load', renderPath);
		};
	});
</script>

<svelte:head>
	<title>TAILON</title>
	<meta
		name="description"
		content="Ship animal themed projects. Get animal themed prizes. A Hack Club You Ship, We Ship program."
	/>
	<link rel="preconnect" href="https://fonts.googleapis.com" />
	<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="anonymous" />
	<link
		href="https://fonts.googleapis.com/css2?family=Fredoka:wght@400;500;600;700&display=swap"
		rel="stylesheet"
	/>
</svelte:head>

<div class="landing-root" class:is-logged-in={data.loggedIn}>
	{#if !introDone}
		<div class="intro-overlay" bind:this={introOverlay} role="presentation">
			<div class="intro-paw-container">
				<img
					src="/images/paw-print-inverted.png"
					alt="Paw print"
					class="intro-paw"
					bind:this={introPaw}
				/>
			</div>
			<div class="intro-flash" bind:this={introFlash}></div>
		</div>
	{/if}

	<header class="topbar" id="top">
		<div class="hero-brand">
			<a href="#top" class="pawgrammed">
				<img src="/images/tailon-wordmark.svg" alt="Tailon" width="1081" height="414" />
			</a>
			<p class="hero-subtext">
				Ship animal themed projects.<br />
				Get animal themed prizes.
			</p>
			<p class="hero-dates">
				<span class="sr-only">The event runs from</span>
				{shortDate(data.dates.startDate)} <span class="hero-dates-to">to</span>
				{shortDate(data.dates.endDate)}
			</p>
			{#if loginError}
				<p class="login-error" role="alert">{loginError}</p>
			{/if}
			{#if !data.loggedIn}
				<form class="hero-auth-form" action="/login" method="GET" data-sveltekit-reload>
					<input
						type="email"
						name="email"
						class="hero-email-input"
						placeholder="you@example.com"
						autocomplete="email"
						aria-label="Email address"
						required
					/>
					<button type="submit" class="hero-start-btn">Start</button>
				</form>
			{/if}
			<div class="hero-dashboard-wrap">
				<a
					href={resolve('/dashboard')}
					class="hero-start-btn hero-dashboard-btn"
					data-sveltekit-reload
				>
					Dashboard
				</a>
			</div>
			<p class="hero-credits">
				Made with <img src="/images/black-heart-icon.png" alt="heart" class="heart-icon" /> by
				<strong>agm</strong>
				and <strong>papasta</strong> for
				<a href="https://hackclub.com" target="_blank" rel="noopener noreferrer">Hack Club</a>
			</p>
			<p class="hero-credits hero-sponsor">Sponsored by <strong>Barnav</strong></p>
		</div>
		<a
			href="#howItWorks"
			class="scroll-hint"
			aria-label="Scroll down to see how it works"
			bind:this={walker}
		>
			<span class="scroll-hint-paw" aria-hidden="true"></span>
		</a>
		<ThemeToggle class="landing-theme-toggle" />
		{#if !data.loggedIn}
			<a
				href={resolve('/login')}
				class="nav-login"
				data-sveltekit-reload
				onmouseenter={swish}
				onmouseleave={() => (swished = false)}
				ontouchstart={swishTouch}
			>
				<span class="nav-login-btn">Login with Hack Club</span>
				<svg
					class="nav-login-tail"
					viewBox="0 -8 215 80"
					fill="none"
					xmlns="http://www.w3.org/2000/svg"
					aria-hidden="true"
				>
					<path
						bind:this={tailPath}
						d={tailRest}
						stroke="var(--ink)"
						stroke-width="26"
						stroke-linecap="round"
						stroke-linejoin="round"
					/>
				</svg>
			</a>
		{/if}
	</header>

	<section class="how-it-works" id="howItWorks">
		<div class="pathway-header">
			<h2>How does this work?</h2>
		</div>
		<div class="pathway-wrap" bind:this={pathwayWrap}>
			<svg
				class="pathway-svg"
				xmlns="http://www.w3.org/2000/svg"
				viewBox={svgSize.w ? `0 0 ${svgSize.w} ${svgSize.h}` : undefined}
				style:width={svgSize.w ? `${svgSize.w}px` : undefined}
				style:height={svgSize.h ? `${svgSize.h}px` : undefined}
				aria-hidden="true"
			>
				<defs>
					<g id="pawPrintDef">
						<image href="/images/paw-print-icon.png" width="22" height="22" x="-11" y="-11"></image>
					</g>
					<!-- Recolours a print pink, whatever colour the picture is. -->
					<filter id="pawPink" color-interpolation-filters="sRGB">
						<feFlood flood-color="#f2a6a0" />
						<feComposite in2="SourceAlpha" operator="in" />
					</filter>
				</defs>
				<path class="pathway-trail" bind:this={pathwayTrail} d={trailD} fill="none" />
				<g class="pathway-paws">
					{#each pawPrints as paw, i (i)}
						<use
							href="#pawPrintDef"
							transform="translate({paw.x.toFixed(1)}, {paw.y.toFixed(
								1
							)}) rotate({paw.angle.toFixed(1)})"
							opacity="0.85"
							class:ahead={live && i >= stamped}
							class:trodden={i < stamped}
						/>
					{/each}
				</g>
				<!-- The prints the pink paw has stood on so far. -->
				<g class="pathway-stamps" filter="url(#pawPink)">
					{#each pawPrints.slice(0, stamped) as paw, i (i)}
						<g
							transform="translate({paw.x.toFixed(1)}, {paw.y.toFixed(
								1
							)}) rotate({paw.angle.toFixed(1)})"
						>
							<use href="#pawPrintDef" class="stamp" />
						</g>
					{/each}
				</g>
			</svg>

			<div class="pathway-steps">
				<div class="pathway-stop stop-text-left" class:reached={reached >= 1} data-step="1">
					<div class="stop-side stop-text-side">
						<div class="stop-card">
							<h3>Join the pack</h3>
							<p>
								Join us on <a href={SLACK} target="_blank" rel="noopener noreferrer">Slack</a> and meet
								the others
							</p>
							<p class="stop-aside">come yap, lurk or sit in the corner!</p>
						</div>
					</div>
					<div class="stop-node"><span class="node-circle">01</span></div>
					<div class="stop-side stop-media-side">
						<img src="/images/rex_main_front.png" alt="Rex mascot" class="rex-mascot rex-front" />
					</div>
				</div>

				<div class="pathway-stop stop-text-right" class:reached={reached >= 2} data-step="2">
					<div class="stop-side stop-media-side">
						<img
							src="/images/rex-studious.png"
							alt="Rex studious"
							class="rex-mascot rex-studious"
						/>
					</div>
					<div class="stop-node"><span class="node-circle">02</span></div>
					<div class="stop-side stop-text-side">
						<div class="stop-card">
							<h3>Make stuff</h3>
							<p>Build a game, website, tool, or whatever your brain comes up with.</p>
							<p class="stop-aside">gotta be animal-related.</p>
						</div>
					</div>
				</div>

				<div class="pathway-stop stop-text-left" class:reached={reached >= 3} data-step="3">
					<div class="stop-side stop-text-side">
						<div class="stop-card">
							<h3>Track your hours</h3>
							<p>Turn on Hackatime before you start coding.</p>
							<p class="stop-aside">
								staring at your code for 3 hours wondering why it's broken is unfortunately just
								part of the experience.
							</p>
						</div>
					</div>
					<div class="stop-node"><span class="node-circle">03</span></div>
					<div class="stop-side stop-media-side">
						<img src="/images/clock.png" alt="Hackatime clock" class="step-clock-img" />
					</div>
				</div>

				<div class="pathway-stop stop-text-right" class:reached={reached >= 4} data-step="4">
					<div class="stop-side stop-media-side">
						<img src="/images/rex-tired.png" alt="Rex tired" class="rex-mascot rex-tired" />
					</div>
					<div class="stop-node"><span class="node-circle">04</span></div>
					<div class="stop-side stop-text-side">
						<div class="stop-card">
							<h3>Ship the build</h3>
							<p>Show us what you've been cooking!</p>
							<p class="stop-aside">we don't like gatekeepers!</p>
						</div>
					</div>
				</div>

				<div class="pathway-stop stop-text-left" class:reached={reached >= 5} data-step="5">
					<div class="stop-side stop-text-side">
						<div class="stop-card">
							<h3>Claim the goods</h3>
							<p>Trade your hard-earned hours for prizes.</p>
							<p class="stop-aside">the costume is NOT gonna fund itself.</p>
						</div>
					</div>
					<div class="stop-node"><span class="node-circle">05</span></div>
					<div class="stop-side stop-media-side">
						<img src="/images/prizes-thingy.png" alt="Prizes" class="prizes-img" />
					</div>
				</div>
			</div>

			<div class="pathway-footer">
				<a
					href={data.loggedIn ? resolve('/dashboard') : resolve('/login')}
					class="pathway-submit-btn"
					class:arrived
					data-sveltekit-reload
				>
					Submit a project
				</a>
			</div>
		</div>
	</section>

	<section class="shop" id="shop">
		<div class="rewards-banner">
			<img src="/images/tailon-rewards.svg" alt="" width="1669" height="292" />
			<h2 class="rewards-title">Rewards</h2>
			<p class="rewards-sub">you made stuff, now get the goods.</p>
		</div>
		{#if data.rewards.length}
			<!-- The moving rows repeat items, so screen readers get this plain list instead. -->
			<ul class="sr-only">
				{#each data.rewards as item (item.id)}
					<li>{item.name}: about {item.hours} {item.hours === 1 ? 'hour' : 'hours'} of coding</li>
				{/each}
			</ul>
			<div class="reward-rows" aria-hidden="true">
				{#each rows as row, r (r)}
					<div class="reward-row" class:reverse={r % 2 === 1} style:--duration="{row.length * 7}s">
						<!-- The list is drawn twice and slid by half its width, so the loop has no seam. -->
						<div class="reward-track">
							{#each [0, 1] as copy (copy)}
								{#each row as item, i (`${copy}-${i}`)}
									<div class="reward-card" style:--tilt="{TILTS[(i + r * 3) % TILTS.length]}deg">
										<span class="reward-frame" aria-hidden="true"></span>
										<span class="reward-window">
											<img src={imgSrc(item.image)} alt="" loading="lazy" />
										</span>
										<span class="reward-body">
											<span class="reward-name">{item.name}</span>
											<span class="reward-hours">
												~{item.hours}
												{item.hours === 1 ? 'hour' : 'hours'} of coding
											</span>
										</span>
									</div>
								{/each}
							{/each}
						</div>
					</div>
				{/each}
			</div>
		{/if}
	</section>

	<section class="faq-section">
		<div class="faq">
			<div class="faq-heading">
				<img src="/images/rex-studious.png" alt="" class="faq-rex" width="599" height="692" />
				<div class="faq-heading-text">
					<h2>FAQ</h2>
					<p class="faq-sub">questions you were about to ask anyway.</p>
				</div>
				<span class="faq-mark faq-mark-a" aria-hidden="true">?</span>
				<span class="faq-mark faq-mark-b" aria-hidden="true">?</span>
				<span class="faq-mark faq-mark-c" aria-hidden="true">?</span>
			</div>
			{#each faqs as faq, i (faq.q)}
				<div class="faq-item" class:active={openFaqs.has(i)}>
					<button
						type="button"
						class="faq-question"
						aria-expanded={openFaqs.has(i)}
						onclick={() => toggleFaq(i)}
					>
						<span>{faq.q}</span>
						<span class="faq-arrow" aria-hidden="true">↓</span>
					</button>
					<div class="faq-answer">{faq.a}</div>
				</div>
			{/each}
		</div>
	</section>

	<footer class="site-footer">
		<div class="footer-inner">
			<div class="footer-brand">
				<a href="#top" class="footer-logo">TAILON</a>
				<p class="footer-desc">
					Hack Club is a 501(c)(3) nonprofit and network of 100k+ technical high schoolers. We
					believe you learn best by building, so we're creating community and providing grants so
					you can make awesome projects. In the past few years, we've
					<a
						href="https://www.youtube.com/watch?v=ufMUJ9D1fi8"
						target="_blank"
						rel="noopener noreferrer"
					>
						sent 30 teen hackers hiking the Pacific Crest Trail
					</a>,
					<a
						href="https://www.youtube.com/watch?v=8iM1W8kXrQA"
						target="_blank"
						rel="noopener noreferrer"
					>
						hosted a hackathon for the worst ideas
					</a>, and
					<a
						href="https://www.youtube.com/watch?v=kaEFv7e49mo"
						target="_blank"
						rel="noopener noreferrer"
					>
						ran the largest hardware hackathon at GitHub HQ
					</a>.
				</p>
				<p class="footer-desc">
					Read about Hack Club in
					<a
						href="https://www.wsj.com/articles/teen-hackers-try-to-convince-parents-they-are-up-to-good-11569922200"
						target="_blank"
						rel="noopener noreferrer"
					>
						The Wall Street Journal
					</a>,
					<a
						href="https://www.cbsnews.com/sanfrancisco/news/hack-club-hosts-teen-coders-san-francisco/"
						target="_blank"
						rel="noopener noreferrer"
					>
						CBS News
					</a>, and
					<a
						href="https://www.nasa.gov/learning-resources/space-out-this-summer-with-variety-of-nasa-stem-activities/"
						target="_blank"
						rel="noopener noreferrer"
					>
						NASA.gov
					</a>, or watch us
					<a
						href="https://www.youtube.com/live/UbfAhFxDomE?t=7033"
						target="_blank"
						rel="noopener noreferrer"
					>
						on stage with AMD CEO Lisa Su at CES
					</a>.
				</p>
				<div class="footer-theme">
					<span>Theme</span>
					<ThemePicker />
				</div>
			</div>
			<div class="footer-col">
				<h4 class="footer-col-title">TAILON</h4>
				<ul class="footer-col-list">
					<li><a href="#howItWorks">How it works</a></li>
					<li><a href="#shop">The shop</a></li>
					<!-- A full page load, like the other dashboard links here: preloading the dashboard
					     on hover would pull its stylesheet into this page and break the layout. -->
					<li>
						<a href={resolve('/dashboard/explore')} data-sveltekit-reload>Explore projects</a>
					</li>
				</ul>
			</div>
			<div class="footer-col">
				<h4 class="footer-col-title">HACK CLUB</h4>
				<ul class="footer-col-list">
					<li>
						<a href="https://hackclub.com/philosophy/" target="_blank" rel="noopener noreferrer">
							Philosophy
						</a>
					</li>
					<li>
						<a href="https://hackclub.com/team/" target="_blank" rel="noopener noreferrer">Team</a>
					</li>
					<li>
						<a href="https://hackclub.com/donate/" target="_blank" rel="noopener noreferrer">
							Donate
						</a>
					</li>
					<li>
						<a href="https://hackclub.com/brand/" target="_blank" rel="noopener noreferrer">
							Branding
						</a>
					</li>
				</ul>
			</div>
			<div class="footer-col">
				<h4 class="footer-col-title">HELP</h4>
				<ul class="footer-col-list">
					<li>
						<a href={SLACK} target="_blank" rel="noopener noreferrer">#tailon on Slack</a>
					</li>
					<li>
						<a href="https://forms.hackclub.com/bounty" target="_blank" rel="noopener noreferrer">
							Fulfilment bounty
						</a>
					</li>
					<li>
						<a href="https://hackclub.com/conduct/" target="_blank" rel="noopener noreferrer">
							Code of conduct
						</a>
					</li>
					<li>
						<a
							href="https://hackclub.com/privacy-and-terms"
							target="_blank"
							rel="noopener noreferrer"
						>
							Privacy &amp; terms
						</a>
					</li>
				</ul>
			</div>
		</div>
	</footer>
</div>

<style>
	.landing-root {
		display: contents;
	}
	.login-error {
		margin: 18px 0 0;
		max-width: 340px;
		width: 90%;
		padding: 10px 14px;
		background: var(--danger-bg);
		border: 2px solid var(--ink);
		border-radius: 14px;
		color: var(--danger);
		font-family: var(--font-body);
		font-size: 15px;
		font-weight: 600;
		line-height: 1.35;
	}
</style>
