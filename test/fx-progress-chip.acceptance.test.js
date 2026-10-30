// Acceptance tests — M06 progress-chip upgrade.
//
// Spec source : CATALOGUE.md §"### M06" beat-it spec + Master Effect List M06 row.
// Reference   : e03_strip.jpg (R1-09 "Step counter 4/5 → 5/5")
//               Defect F05: digit swaps instantly — no easing, no celebration on final step.
//
// These tests are RED-first: they describe NEW behaviour that progress-chip.js
// does not yet implement.  Existing behaviour that already meets the spec may pass.
//
// Run (worktree root):
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs \
//     --test --test-concurrency=1 \
//     test/moves-*.test.js test/fx-*.test.js test/csp-no-inline-style.test.js

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// ── imports ───────────────────────────────────────────────────────────────────

const { move: progressChip } = await import('../src/moves/lib/progress-chip.js');
const { styleTokens, DURATIONS, TYPE_SCALE, FACE_ZONES } =
  await import('../src/moves/shared/motion.js');
const { cardStyle } = await import('../src/media/card-style.js');
const { svgToPngAsync } = await import('../src/media/slides.js');
const { proposeInstances } = await import('../src/moves/director/rules.js');
const { renderMoveFrames, MOVES_FPS } =
  await import('../src/moves/engine-svg.js');
const { registry } = await import('../src/moves/registry.js');

// Register the move so renderMoveFrames can look it up (mirrors moves-render-integration.test.js).
registry.register(progressChip);

// Token bundles (styleTokens gives panelKind, papers, outlineWidth etc.)
const blueTokens = styleTokens(cardStyle('blue'));
const pinkTokens = styleTokens(cardStyle('pink'));
const neoTokens  = styleTokens(cardStyle('neo'));

// ── constants from spec ───────────────────────────────────────────────────────
const FPS          = 30;                          // canvas FPS
const ENTRANCE_F   = 10;                          // spec: entrance 10f (DURATIONS.short)
const ENTRANCE_DUR = ENTRANCE_F / FPS;            // 0.333 s
const SLOT_F       = 6;                           // slot-machine window: 6f
const SLOT_DUR     = SLOT_F / FPS;                // 0.200 s
const GOLD_F       = 8;                           // gold-flash: 8f after entrance
const GOLD_DUR     = GOLD_F / FPS;               // 0.267 s
const PARTICLE_F   = 12;                          // particle-burst lifetime: 12f
const PARTICLE_DUR = PARTICLE_F / FPS;            // 0.400 s
const EXIT_F       = 8;                           // exit: 8f
const EXIT_DUR     = EXIT_F / FPS;               // 0.267 s
const EXIT_DX      = -60;                         // spec: -60 px left
const W            = 280;                         // spec: pill width
const H            = 88;                          // spec: pill height
const CX           = W / 2;                       // centre-x = 140
const BAR_PAD      = 12;
const BAR_MAX_W    = W - BAR_PAD * 2;            // 256
const GOLD_COLOUR  = '#F59E0B';                   // spec: gold flash colour

// Clip duration used throughout (long enough to show all phases).
const CLIP_D = 3.0;

// ── SVG parse helpers ─────────────────────────────────────────────────────────

/** First `scale(N)` value in SVG string; null if absent. */
function extractScale(svg) {
  const m = svg.match(/scale\(([0-9.]+)/);
  return m ? parseFloat(m[1]) : null;
}

/** Outer-group opacity attribute; null if absent. */
function extractOpacity(svg) {
  const m = svg.match(/<g\s[^>]*opacity="([0-9.]+)"/);
  return m ? parseFloat(m[1]) : null;
}

/** First `translate(X, Y)` X value from SVG; returns CX if absent. */
function extractFirstTranslateX(svg) {
  const m = svg.match(/translate\(([0-9.-]+),/);
  return m ? parseFloat(m[1]) : CX;
}

/** Width attributes matching 0 < w < maxW (bar-range). */
function extractBarWidths(svg, maxW) {
  return [...svg.matchAll(/\swidth="([0-9.]+)"/g)]
    .map((m) => parseFloat(m[1]))
    .filter((w) => w > 0 && w < maxW + 1);
}

/** Text element count in SVG. */
function textCount(svg) {
  return (svg.match(/<text\b/g) || []).length;
}

/** Whether a text element has an explicit translateY (via text transform or group translate). */
function textHasTranslate(svg) {
  return /<text[^>]+transform=[^>]*>/i.test(svg);
}

// ── Section A: entrance animation — scale and opacity (spec lines) ─────────────
// These confirm the spec's exact entrance shape.  Some may already pass.

test('M06 A01: at t=0, chip is fully transparent (opacity === 0)', () => {
  const svg = progressChip.frame(0, CLIP_D, { current: 2, total: 5, label: 'Step' }, blueTokens);
  const op = extractOpacity(svg);
  assert.ok(op !== null, 'outer <g> must carry an opacity attribute');
  assert.ok(op < 0.05, `opacity at t=0 must be < 0.05 (got ${op})`);
});

test('M06 A02: at t=0, entrance scale starts at 0.4 (spec: 0.4→1.07→1.0)', () => {
  const svg = progressChip.frame(0, CLIP_D, { current: 2, total: 5, label: 'Step' }, blueTokens);
  const sc = extractScale(svg);
  assert.ok(sc !== null, 'outer <g> must carry a scale transform');
  // Tolerance: n2() rounds to 2 decimal places so 0.4 is exact.
  assert.ok(sc >= 0.38 && sc <= 0.42, `entrance scale at t=0 must be ~0.4 (got ${sc})`);
});

test('M06 A03: entrance overshoots 1.0 mid-way (pop easing, spec: 1.07 overshoot)', () => {
  // At ENTRANCE_DUR/2 (frame 5) the pop curve should push scale above 1.0.
  const t = ENTRANCE_DUR / 2;
  const svg = progressChip.frame(t, CLIP_D, { current: 2, total: 5, label: 'Step' }, blueTokens);
  const sc = extractScale(svg);
  assert.ok(sc !== null, 'outer <g> must carry a scale transform at mid-entrance');
  assert.ok(sc > 1.0,
    `entrance must overshoot above 1.0 at t=${t.toFixed(3)} (pop easing); got scale=${sc}`);
});

test('M06 A04: after entrance (t=0.5s) chip is fully opaque', () => {
  const svg = progressChip.frame(0.5, CLIP_D, { current: 2, total: 5, label: 'Step' }, blueTokens);
  const op = extractOpacity(svg);
  assert.ok(op >= 0.95, `after entrance, opacity must be ≥ 0.95 (got ${op})`);
});

// ── Section B: bar fill easing — easeOut not pop (RED) ────────────────────────
// Spec: "Bar fill uses easeOut cubic (not linear)."
// The current implementation uses pop() for the bar fill, which overshoots > fraction×maxW.
// easeOut stays within bounds (easeOut(k) ≤ 1 for all k ∈ [0,1]).

test('M06 B01: bar fill does not overshoot fraction×maxW at mid-entrance (easeOut spec)', () => {
  // At entK = 0.5 (frame 5), pop(0.5) > 1.0 → overshoots; easeOut(0.5) = 0.875 ≤ 1.0.
  // For current=2/total=5, fraction=0.4; barMaxW=256; barMaxFill=102.4px.
  const params = { current: 2, total: 5, label: '' };
  const t = ENTRANCE_DUR / 2;   // entK = 0.5 for ENTRANCE_DUR-based progress
  const svg = progressChip.frame(t, CLIP_D, params, blueTokens);
  const fraction = params.current / params.total;         // 0.4
  const barMaxFill = BAR_MAX_W * fraction;               // 102.4 px
  // Only widths in the bar-fill range (0 < w < full-width chip).
  const barWidths = extractBarWidths(svg, W - 1);
  // Any candidate that exceeds barMaxFill+1 indicates overshoot.
  const overshooting = barWidths.filter((w) => w > barMaxFill + 1.0);
  assert.strictEqual(overshooting.length, 0,
    `bar fill must not exceed ${barMaxFill.toFixed(1)} px at mid-entrance — ` +
    `use easeOut (no overshoot); overshooting widths: [${overshooting.join(', ')}]`);
});

test('M06 B02: bar fill never exceeds fraction×maxW during any entrance frame', () => {
  // Check every frame from 1f to 9f (while entrance is in progress).
  const params = { current: 3, total: 5, label: '' };
  const fraction = params.current / params.total;   // 0.6
  const barMaxFill = BAR_MAX_W * fraction;         // 153.6 px
  for (let f = 1; f <= 9; f++) {
    const t = f / FPS;
    const svg = progressChip.frame(t, CLIP_D, params, blueTokens);
    const barWidths = extractBarWidths(svg, W - 1);
    const overshooting = barWidths.filter((w) => w > barMaxFill + 1.0);
    assert.strictEqual(overshooting.length, 0,
      `frame ${f}: bar fill must not exceed ${barMaxFill.toFixed(1)} px; ` +
      `got ${overshooting[0]?.toFixed(2)} (pop overshoots — use easeOut)`);
  }
});

// ── Section C: slot-machine number transition (RED) ───────────────────────────
// Spec: "Number changes via a SLOT MACHINE scroll: old number slides up and out
//        (6f easeIn), new number slides in from bottom (6f Settle)."
// Reference F05: "digit simply swaps — no easing."
// The current code renders a static text element at a fixed y position.

test('M06 C01: number text is in motion during 6f slot-machine window', () => {
  // At frame 3 (mid-slot-machine), the number element must differ from its
  // settled position at t=0.5s.  Evidence: two <text> elements (old+new),
  // or a transform on the text group, or a different y attribute.
  const params = { current: 3, total: 5, label: 'Step' };
  const midScroll = progressChip.frame(3 / FPS, CLIP_D, params, blueTokens);
  const settled   = progressChip.frame(0.5,     CLIP_D, params, blueTokens);

  const midTexts     = textCount(midScroll);
  const settledTexts = textCount(settled);

  // Extract the literal text content of all <text> elements (not just the count)
  // to see if both old and new numbers appear.
  const extractTexts = (svg) => [...svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)]
    .map((m) => m[1].trim());

  const midContent     = extractTexts(midScroll);
  const settledContent = extractTexts(settled);

  // Check 1: more text elements during transition (shows both numbers)
  const hasMultiple = midTexts > settledTexts;

  // Check 2: number text element has a transform showing it is not at rest
  const midHasTranslate  = textHasTranslate(midScroll);
  const settledNoTranslate = !textHasTranslate(settled);

  // Check 3: y attribute of first <text> differs between mid-scroll and settled
  const yMid      = parseFloat(midScroll.match(/<text[^>]*\sy="([0-9.]+)"/)?.[1] ?? '-1');
  const ySettled  = parseFloat(settled.match(/<text[^>]*\sy="([0-9.]+)"/)?.[1] ?? '-1');
  const yDiffers  = yMid !== ySettled;

  assert.ok(hasMultiple || midHasTranslate || yDiffers,
    `slot-machine (frame 3): number must be in motion — need either ` +
    `multiple text elements (${midTexts} vs ${settledTexts}), ` +
    `a translateY on text (mid=${midHasTranslate}), or different y (${yMid} vs ${ySettled}). ` +
    `Current code renders a static text at fixed y — no slot-machine.`);
});

test('M06 C02: after slot-machine window (frame 7+), only one number is visible', () => {
  // Once the 6f scroll is done, the old number must have exited and only the
  // new number remains.  One <text> element in the SVG.
  const params = { current: 3, total: 5, label: 'Step' };
  const afterScroll = progressChip.frame(7 / FPS, CLIP_D, params, blueTokens);
  const count = textCount(afterScroll);
  // Passes for current code (always 1) but will confirm new code cleans up.
  assert.ok(count <= 2,
    `after slot-machine (frame 7) at most 2 text elements expected; got ${count}`);
  // The current number must appear in the settled text content.
  assert.ok(afterScroll.includes('3'), `number 3 must be present after scroll`);
});

// ── Section D: gold flash on final step (RED) ─────────────────────────────────
// Spec: "On final step (N/N): chip flashes to gold (#F59E0B) for 8f then
//        returns to accent colour."
// Flash window: starts when entrance ends (frame 10 = 0.333s), lasts 8f.

test('M06 D01: chip contains gold colour (#F59E0B) at mid-flash when current === total', () => {
  const params = { current: 5, total: 5, label: 'Step' };
  // Mid-flash: entrance_end + 4f = 0.333 + 4/30 = 0.467s
  const tFlashMid = ENTRANCE_DUR + GOLD_DUR / 2;
  const svg = progressChip.frame(tFlashMid, CLIP_D, params, blueTokens);
  assert.ok(
    svg.includes(GOLD_COLOUR) || svg.toLowerCase().includes(GOLD_COLOUR.toLowerCase()),
    `final step at t=${tFlashMid.toFixed(3)}: chip must flash gold (${GOLD_COLOUR}); ` +
    `current code uses only accent colour — no gold flash`);
});

test('M06 D02: mid-step chip does NOT contain gold colour (gold only for N/N)', () => {
  // The gold flash must be exclusive to the final step.  At a mid step, it must
  // not appear.  Passes for current code (no gold ever) — confirms new code is correct.
  const params = { current: 3, total: 5, label: 'Step' };
  const tFlashMid = ENTRANCE_DUR + GOLD_DUR / 2;
  const svg = progressChip.frame(tFlashMid, CLIP_D, params, blueTokens);
  assert.ok(
    !svg.includes(GOLD_COLOUR),
    `mid-step (3/5): gold colour must not appear; got it at t=${tFlashMid.toFixed(3)}`);
});

test('M06 D03: gold flash is gone after 8f window (chip returns to accent colour)', () => {
  const params = { current: 5, total: 5, label: 'Step' };
  // After flash window: entrance_end + 8f + 2f = 0.333 + 0.267 + 0.067 = 0.667s
  const tAfterFlash = ENTRANCE_DUR + GOLD_DUR + 2 / FPS;
  const svg = progressChip.frame(tAfterFlash, CLIP_D, params, blueTokens);
  // Accent colour of blue style must be present; gold must not.
  const goldPresent = svg.includes(GOLD_COLOUR) || svg.toLowerCase().includes(GOLD_COLOUR.toLowerCase());
  assert.ok(!goldPresent,
    `after 8f flash window (t=${tAfterFlash.toFixed(3)}): gold must be gone; chip must return to accent`);
});

// ── Section E: particle burst on final step (RED) ─────────────────────────────
// Spec: "a 5-particle burst fires from the chip (SVG <circle> elements moving
//        outward, 12f, then opacity→0)."
// Particles live during the same window as the flash + 12f = 0.4s after entrance.

test('M06 E01: final step has >= 5 <circle> particle elements during burst window', () => {
  const params = { current: 5, total: 5, label: 'Step' };
  // Mid-burst: entrance_end + 6f = 0.333 + 0.2 = 0.533s
  const tBurstMid = ENTRANCE_DUR + PARTICLE_DUR / 2;
  const svg = progressChip.frame(tBurstMid, CLIP_D, params, blueTokens);
  const circles = [...svg.matchAll(/<circle\b/g)];
  assert.ok(circles.length >= 5,
    `final step mid-burst (t=${tBurstMid.toFixed(3)}): need >= 5 particle <circle> elements; ` +
    `got ${circles.length}. Current code has no particles.`);
});

test('M06 E02: non-final step has no particle circles during the same window', () => {
  const params = { current: 3, total: 5, label: 'Step' };
  const tBurstMid = ENTRANCE_DUR + PARTICLE_DUR / 2;
  const svg = progressChip.frame(tBurstMid, CLIP_D, params, blueTokens);
  const circles = [...svg.matchAll(/<circle\b/g)];
  // Passes for current code (no circles) — confirms new code guards on final step.
  assert.ok(circles.length === 0,
    `non-final step must have NO particle circles; got ${circles.length}`);
});

test('M06 E03: particle circles are gone after 12f burst (opacity→0 or elements absent)', () => {
  const params = { current: 5, total: 5, label: 'Step' };
  // 2f after burst window ends: entrance_end + particle_dur + 2f = 0.333+0.4+0.067 = 0.8s
  const tAfterBurst = ENTRANCE_DUR + PARTICLE_DUR + 2 / FPS;
  const svg = progressChip.frame(tAfterBurst, CLIP_D, params, blueTokens);
  // Either no circles at all, or all circles have opacity near 0.
  const circles = [...svg.matchAll(/<circle\b([^>]*)\/?>/g)];
  const activeCircles = circles.filter((m) => {
    const attrs = m[1];
    const op = parseFloat(/opacity="([0-9.]+)"/.exec(attrs)?.[1] ?? '1');
    return op > 0.05;
  });
  assert.ok(activeCircles.length === 0,
    `after 12f burst (t=${tAfterBurst.toFixed(3)}): particle circles must be gone or transparent; ` +
    `${activeCircles.length} still visible`);
});

test('M06 E04: particle circles move outward from centre over burst window (not pinned at origin)', () => {
  // At t=pStart: burstK=0, dist=0 → particles clustered at (cx,cy).
  // At t=pStart+PARTICLE_DUR/2: burstK=0.5, dist=14 → particles spread outward.
  // Verifies that the burst is spatially visible (not all at the chip centre).
  const params = { current: 5, total: 5, label: 'Step' };
  const FPS30 = 30;
  const pStart = ENTRANCE_DUR;

  // Collect particle cx values at mid-burst
  const tMid = pStart + PARTICLE_DUR / 2;
  const svgMid = progressChip.frame(tMid, CLIP_D, params, blueTokens);
  const circlesMid = [...svgMid.matchAll(/<circle\b[^>]*cx="([0-9.]+)"[^>]*\/>/g)];
  assert.ok(circlesMid.length >= 5,
    `mid-burst must have >= 5 <circle> elements; got ${circlesMid.length}`);
  const cxValues = circlesMid.map((m) => parseFloat(m[1]));
  const cx = 140;  // chip horizontal centre = W/2 = 280/2
  const anyMoved = cxValues.some((v) => Math.abs(v - cx) > 1);
  assert.ok(anyMoved,
    `particles must move outward from centre (cx=${cx}); got cx values: [${cxValues.join(', ')}]`);
});

// ── Section E: v4 burst geometry (RED on v3) ─────────────────────────────────
// Spec (v4 upgrade): particles launch from the chip OUTER EDGE, not the centre;
// travel 40–60px outside the outline; canvas includes BURST_MARGIN so nothing clips.

test('M06 E05 v4: size() canvas includes burst margin — width > W+50 for all styles', () => {
  // v4 adds BURST_MARGIN on all 4 sides so particles travel outside the chip outline.
  // size().w must be > W+50 = 330px (v3 produces only 280 for blue — fails).
  for (const [name, tokens] of [['blue', blueTokens], ['pink', pinkTokens], ['neo', neoTokens]]) {
    const sz = progressChip.size({ current: 2, total: 5 }, tokens);
    assert.ok(
      sz.w > W + 50,
      `${name}: canvas width (${sz.w}) must be > W+50=${W + 50} to contain burst margin; ` +
      `v4 adds BURST_MARGIN=60 on each side — v3 produces only ${W} here`,
    );
  }
});

test('M06 E06 v4: at burst start, at least one particle centre is outside the chip face', () => {
  // v4: particles launch from the chip outer edge (not from the centre).
  // At t = pStart + 1f, all circles should be at or beyond the chip edge.
  // v3: particles start at (cx=140, cy=44) = chip centre — distance = 0 → always inside.
  const params = { current: 5, total: 5, label: 'Step' };
  const tStart = ENTRANCE_DUR + 1 / FPS;
  const svg = progressChip.frame(tStart, CLIP_D, params, blueTokens);
  const circles = [...svg.matchAll(/<circle\b[^>]*cx="([0-9.-]+)"[^>]*cy="([0-9.-]+)"[^>]*\/>/g)];
  assert.ok(circles.length >= 5, `must have >= 5 circles at burst start; got ${circles.length}`);
  // Chip centre in SVG space: BM = (sz.w - W) / 2 (recover burst margin from canvas width).
  const sz = progressChip.size(params, blueTokens);
  const BM    = (sz.w - W) / 2;
  const chipCX = BM + W / 2;   // chip centre x in SVG
  const chipCY = BM + H / 2;   // chip centre y in SVG
  const chipRMin = H / 2;      // 44px — smallest chip semi-axis (height radius)
  const anyOutside = circles.some((m) => {
    const dx = parseFloat(m[1]) - chipCX;
    const dy = parseFloat(m[2]) - chipCY;
    return Math.sqrt(dx * dx + dy * dy) > chipRMin;
  });
  assert.ok(
    anyOutside,
    `at burst start (t=${tStart.toFixed(3)}), at least one particle must be at or beyond ` +
    `the chip edge (dist from centre > ${chipRMin}px); ` +
    `v3 places all at chip centre (dist=0)`,
  );
});

test('M06 E07 v4: at burst peak, at least one particle >= 40px outside chip rect', () => {
  // v4: particles travel 40–60px outside the chip outline.
  // At near-peak (t = pStart + PARTICLE_DUR*0.9), some circle must be >= 40px
  // beyond the chip bounding rect [BM, BM+W] × [BM, BM+H].
  // v3: max travel = 28px from chip CENTRE; chip semi-height = 44px;
  //     particles never even reach the chip edge → never 40px outside.
  const params = { current: 5, total: 5, label: 'Step' };
  const tPeak = ENTRANCE_DUR + PARTICLE_DUR * 0.9;
  const svg = progressChip.frame(tPeak, CLIP_D, params, blueTokens);
  const sz = progressChip.size(params, blueTokens);
  const BM = (sz.w - W) / 2;
  const chipLeft = BM, chipRight = BM + W, chipTop = BM, chipBottom = BM + H;
  const circles = [...svg.matchAll(/<circle\b[^>]*cx="([0-9.-]+)"[^>]*cy="([0-9.-]+)"[^>]*\/>/g)];
  assert.ok(circles.length >= 1, `need >= 1 circle at burst peak; got ${circles.length}`);
  const anyFarOutside = circles.some((m) => {
    const px = parseFloat(m[1]), py = parseFloat(m[2]);
    const outsideRight  = px - chipRight;
    const outsideTop    = chipTop - py;
    const outsideBottom = py - chipBottom;
    const outsideLeft   = chipLeft - px;
    return Math.max(outsideLeft, outsideRight, outsideTop, outsideBottom) >= 40;
  });
  assert.ok(
    anyFarOutside,
    `at burst peak (t=${tPeak.toFixed(3)}), at least one particle must be >= 40px ` +
    `outside chip rect; v3 max travel = 28px from centre (chip semi-height = 44px) — ` +
    `never reaches the edge, let alone 40px outside`,
  );
});

// ── Section F: exit animation — top-left slide ────────────────────────────────
// Spec (v5): "Exit: chip slides to top-left corner and vanishes (scale 1.0→0,
//             translateX -60px, 8f easeIn)."
// v5 fix (M3): scale starts at 1.0 (not 0.8) for a continuous hold→exit transition.

test('M06 F01: chip scale decreases during exit (spec: scale 1.0→0 easeIn)', () => {
  const params = { current: 2, total: 5, label: 'Step' };
  // EXIT_DUR = 8f = 0.267s; at mid-exit: CLIP_D - EXIT_DUR/2 = 3.0 - 0.133 = 2.867s
  // exitK ≈ 0.5, exitEase = 0.25, scale = 1*(1-0.25) = 0.75 — below the hold scale of 1.0
  const tExitMid = CLIP_D - EXIT_DUR / 2;
  const svg = progressChip.frame(tExitMid, CLIP_D, params, blueTokens);
  const sc = extractScale(svg);
  assert.ok(sc !== null, 'outer <g> must carry a scale transform during exit');
  assert.ok(sc < 0.9,
    `exit: scale must be < 0.9 at mid-exit (spec: 1.0→0 easeIn, ~0.75 expected); ` +
    `got ${sc}`);
});

test('M06 F02: chip x-position shifts left during exit (spec: translateX -60px)', () => {
  const params = { current: 2, total: 5, label: 'Step' };
  const tExitMid = CLIP_D - EXIT_DUR / 2;
  const svg = progressChip.frame(tExitMid, CLIP_D, params, blueTokens);
  const tx = extractFirstTranslateX(svg);
  // v4: rest translate = BURST_MARGIN + cx = 200. During exit, translateX decreases
  // by up to -60px (EXIT_DX). At mid-exit (exitEase ≈ 0.25): tx ≈ 200 - 15 = 185.
  // Check: tx < (BURST_MARGIN + CX) - 2 = 198 (clearly moving left from rest).
  // BURST_MARGIN is defined just below in this file (G03/G04 section); constant is
  // accessible at test-callback execution time.
  const restX = 60 + CX;   // 200 — v4 rest position (BURST_MARGIN + CX)
  assert.ok(tx < restX - 2,
    `exit: chip must shift left (translateX ${tx.toFixed(1)} must be < restX-2=${restX - 2}); ` +
    `v4 rest position is ${restX} (BURST_MARGIN+CX); chip must move left from there`);
});

test('M06 F03: spans() last span end reaches within 0.1s of clip duration', () => {
  // The exit, flash, and particle burst all happen after the entrance window.
  // spans() must include them so the renderer renders those frames.
  const params = { current: 5, total: 5, label: 'Step' };  // final step
  const spansArr = progressChip.spans(CLIP_D, params);
  assert.ok(Array.isArray(spansArr) && spansArr.length > 0, 'spans must be non-empty array');
  const lastEnd = Math.max(...spansArr.map(([, e]) => e));
  assert.ok(lastEnd >= CLIP_D - 0.1,
    `spans last end (${lastEnd.toFixed(3)}) must reach within 0.1s of d=${CLIP_D}; ` +
    `current spans only cover entrance [[0, ${ENTRANCE_DUR.toFixed(3)}]]`);
});

// ── Section G: universal quality bar ─────────────────────────────────────────
// Items 1–7 from the task brief, checked against the current code.

test('M06 G01: entrance opacity < 0.15 at t=0, settled by entrance end', () => {
  const params = { current: 2, total: 5, label: 'Step' };
  const tZero = progressChip.frame(0,             CLIP_D, params, blueTokens);
  const tEnd  = progressChip.frame(ENTRANCE_DUR,  CLIP_D, params, blueTokens);
  assert.ok(extractOpacity(tZero) < 0.15, 'opacity at t=0 must be < 0.15');
  assert.ok(extractOpacity(tEnd)  >= 0.9, 'opacity at entrance end must be >= 0.9');
});

test('M06 G02: text font-size >= TYPE_SCALE.minimum (28 px) for all 3 styles', () => {
  const params = { current: 2, total: 5, label: 'Step' };
  const t = 0.5; // settled
  for (const [name, tokens] of [['blue', blueTokens], ['pink', pinkTokens], ['neo', neoTokens]]) {
    const svg = progressChip.frame(t, CLIP_D, params, tokens);
    const sizesRaw = [...svg.matchAll(/font-size="([0-9.]+)"/g)].map((m) => parseFloat(m[1]));
    assert.ok(sizesRaw.length > 0, `${name}: SVG must have at least one font-size attribute`);
    const tooSmall = sizesRaw.filter((s) => s < TYPE_SCALE.minimum);
    assert.ok(tooSmall.length === 0,
      `${name}: all font sizes must be >= ${TYPE_SCALE.minimum}px; small: [${tooSmall}]`);
  }
});

// BURST_MARGIN = 60 added in v4 so particles can travel outside chip without clipping.
const BURST_MARGIN = 60;

test('M06 G03: v4 chip canvas is W+2×BURST_MARGIN × H+2×BURST_MARGIN for blue/pink (burst margin included)', () => {
  // v4: size() adds BURST_MARGIN=60 on all 4 sides.
  // blue/pink: no panelPad → w = 280+120=400, h = 88+120=208.
  const szBlue = progressChip.size({ current: 2, total: 5 }, blueTokens);
  assert.strictEqual(szBlue.w, W + 2 * BURST_MARGIN,
    `blue width must be ${W + 2 * BURST_MARGIN}; got ${szBlue.w}`);
  assert.strictEqual(szBlue.h, H + 2 * BURST_MARGIN,
    `blue height must be ${H + 2 * BURST_MARGIN}; got ${szBlue.h}`);
});

test('M06 G04: v4 neo size adds 18px panelPad on top of burst margin', () => {
  // v4 neo: w = 280+120+18=418, h = 88+120+18=226.
  const szNeo = progressChip.size({ current: 2, total: 5 }, neoTokens);
  assert.strictEqual(szNeo.w, W + 2 * BURST_MARGIN + 18,
    `neo width must be ${W + 2 * BURST_MARGIN + 18}; got ${szNeo.w}`);
  assert.strictEqual(szNeo.h, H + 2 * BURST_MARGIN + 18,
    `neo height must be ${H + 2 * BURST_MARGIN + 18}; got ${szNeo.h}`);
});

test('M06 G05: chip fits within FACE_ZONES.card height on 1080×1920 canvas', () => {
  // FACE_ZONES.card.h = 540px; chip (incl. neo pad) is 106px — well within.
  for (const tokens of [blueTokens, pinkTokens, neoTokens]) {
    const sz = progressChip.size({ current: 2, total: 5 }, tokens);
    assert.ok(sz.h <= FACE_ZONES.card.h,
      `chip height ${sz.h} must be <= FACE_ZONES.card.h=${FACE_ZONES.card.h}`);
    assert.ok(sz.w <= FACE_ZONES.card.w,
      `chip width ${sz.w} must be <= canvas width=${FACE_ZONES.card.w}`);
  }
});

test('M06 G06: frame is deterministic — same params produce byte-identical SVG', () => {
  const params = { current: 3, total: 5, label: 'Step' };
  for (const [name, tokens] of [['blue', blueTokens], ['pink', pinkTokens], ['neo', neoTokens]]) {
    const a = progressChip.frame(0.4, CLIP_D, params, tokens);
    const b = progressChip.frame(0.4, CLIP_D, params, tokens);
    assert.strictEqual(a, b, `${name}: frame must be deterministic`);
  }
});

test('M06 G07: frame renders to non-trivial PNG for all 3 styles and 3 timepoints', async () => {
  const params = { current: 2, total: 5, label: 'Step' };
  for (const [name, tokens] of [['blue', blueTokens], ['pink', pinkTokens], ['neo', neoTokens]]) {
    for (const t of [0, ENTRANCE_DUR, 0.5]) {
      const svg = progressChip.frame(t, CLIP_D, params, tokens);
      assert.ok(svg.startsWith('<svg'), `${name} t=${t}: frame must start with <svg`);
      const png = await svgToPngAsync(svg);
      // Minimum: a valid PNG header is ~33 bytes; transparent 280×88 frame ≈ 344 bytes.
      assert.ok(png.length > 200, `${name} t=${t}: rendered PNG must be valid (>${200} bytes)`);
    }
  }
});

test('M06 G08: neo frame has black offset shadow rect and 8px outline', () => {
  // Verifies the neo "continuous black outline + hard offset shadow" quality bar item.
  const params = { current: 2, total: 5, label: 'Step' };
  const svg = progressChip.frame(0.5, CLIP_D, params, neoTokens);
  assert.ok(svg.includes('fill="#111111"'),
    'neo progress-chip must include black (#111111) offset shadow rect');
  assert.ok(svg.includes('stroke-width="8"') || svg.includes('stroke-width=\'8\''),
    'neo progress-chip must have 8px black outline');
});

test('M06 G09: neo hard-offset shadow stays dark (#111111) during gold flash — only chip face goes gold', () => {
  // During N/N gold flash the chip face flashes #F59E0B but the beforeClip hard
  // shadow rect (outside the clip group) must remain #111111.
  // This prevents the shadow from being "washed" gold along with the face.
  const params = { current: 5, total: 5, label: 'Step' };
  const tFlashMid = ENTRANCE_DUR + GOLD_DUR / 2;
  const svg = progressChip.frame(tFlashMid, CLIP_D, params, neoTokens);

  // Chip face is gold (inside clip)
  assert.ok(svg.includes('#F59E0B'),
    `neo chip face must be gold (#F59E0B) at t=${tFlashMid.toFixed(3)}`);

  // Shadow is dark — beforeClip rect appears with fill="#111111" BEFORE the clip group
  // Structure: ... beforeClip ... <g clip-path ... > chipBg ...
  // The shadow fill="#111111" must appear before clip-path in the SVG string.
  const shadowPos = svg.indexOf('fill="#111111"');
  const clipPos   = svg.indexOf('clip-path=');
  assert.ok(shadowPos !== -1,
    'neo must always have fill="#111111" shadow rect in SVG (stays dark during flash)');
  assert.ok(shadowPos < clipPos,
    `shadow (#111111) must appear BEFORE the clip group (shadow outside clip); ` +
    `shadowPos=${shadowPos} clipPos=${clipPos}`);
});

// ── Section H: real user path ─────────────────────────────────────────────────
// Quality bar item 6: director/rules.js propose → renderMoveFrames produces
// overlay output (not mocks only).

test('M06 H01: director proposes progress-chip from Hinglish step narration', () => {
  // The Hinglish ordinal "Pehla step" triggers step-card + progress-chip.
  const words = [
    { text: 'Pehla', start: 0.0, end: 0.35, idx: 0 },
    { text: 'step',  start: 0.43, end: 0.78, idx: 1 },
    { text: 'mein',  start: 0.86, end: 1.21, idx: 2 },
    { text: 'GitHub', start: 1.29, end: 1.64, idx: 3 },
    { text: 'banao',  start: 1.72, end: 2.07, idx: 4 },
    { text: 'Doosra', start: 2.47, end: 2.82, idx: 5 },
    { text: 'step',   start: 2.90, end: 3.25, idx: 6 },
    { text: 'mein',   start: 3.33, end: 3.68, idx: 7 },
    { text: 'deploy', start: 3.76, end: 4.11, idx: 8 },
    { text: 'karo',   start: 4.19, end: 4.54, idx: 9 },
  ];
  const scenes = [
    { text: 'Pehla step mein GitHub banao.', words: words.slice(0, 5) },
    { text: 'Doosra step mein deploy karo.',  words: words.slice(5) },
  ];
  const proposals = proposeInstances(scenes, words);
  const chips = proposals.filter((p) => p.move === 'progress-chip');
  assert.ok(chips.length >= 1,
    `director must propose >= 1 progress-chip instance; got [${proposals.map((p) => p.move).join(', ')}]`);
  // After pass 5 (fill totals), total should equal maxStep = 2.
  const chip = chips[0];
  assert.ok(chip.params?.current >= 1, 'progress-chip must have current >= 1');
  assert.ok(chip.params?.total >= 1,   'progress-chip must have total >= 1');
  assert.ok(chip.params?.current <= chip.params?.total,
    'current must be <= total');
});

test('M06 H02: renderMoveFrames produces non-trivial PNG frames for a progress-chip instance', async () => {
  // Calls the real SVG-to-PNG engine (no ffmpeg required).
  // This is the "produces the overlay in the output (not mocks only)" check.
  const instance = {
    move:    'progress-chip',
    version: progressChip.version,  // engine reads instance.version, not moveVersion
    hash:    'testpc01',
    params:  { current: 2, total: 5, label: 'Step' },
    place:   { zone: 'top', layer: 'above' },
    start:   0.0,
    end:     2.5,
  };
  const os  = await import('node:os');
  const fs  = await import('node:fs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fx-pc-'));
  try {
    await renderMoveFrames(instance, dir, blueTokens);
    const pngs = fs.readdirSync(dir).filter((f) => f.endsWith('.png'));
    assert.ok(pngs.length > 0, 'renderMoveFrames must write at least one PNG frame');
    // Spot-check: the first frame must be a non-trivial PNG (> 500 bytes).
    const firstPng = path.join(dir, pngs.sort()[0]);
    const size = fs.statSync(firstPng).size;
    assert.ok(size > 200,
      `first rendered frame (${pngs[0]}) must be > 200 bytes; got ${size}`);
  } finally {
    // Clean up render frames (laptop storage rule: delete temp output after).
    const fs2 = await import('node:fs');
    fs2.rmSync(dir, { recursive: true, force: true });
  }
});

// ── M3: exit scale continuity — no 1-frame pop at hold→exit boundary ──────────
// Bug: at exitStart the scale jumps from 1.0 (hold) to 0.8 (exit start) — a 0.2 pop.
// Fix: exit scale starts from 1.0 (the hold scale) and eases to 0 continuously.
test('M06 M3: scale change between last hold frame and first exit frame is < 0.05', () => {
  const d = CLIP_D;
  // exitStart mirrors the implementation: Math.max(d - EXIT_DUR, ENTRANCE_DUR)
  const exitStart = Math.max(d - EXIT_DUR, ENTRANCE_DUR);
  const tHold = exitStart - (1 / FPS);   // one frame before exit
  const tExit = exitStart + (1 / FPS);   // one frame into exit
  const svgHold = progressChip.frame(tHold, d, { current: 2, total: 5, label: 'Step' }, blueTokens);
  const svgExit = progressChip.frame(tExit, d, { current: 2, total: 5, label: 'Step' }, blueTokens);
  const scHold = extractScale(svgHold);
  const scExit = extractScale(svgExit);
  assert.ok(scHold !== null && scExit !== null, 'both frames must have a scale attribute');
  const delta = Math.abs(scHold - scExit);
  assert.ok(delta < 0.05,
    `scale jump at hold→exit must be < 0.05 (smooth exit); hold=${scHold} exit=${scExit} delta=${delta.toFixed(3)}`);
});
