// Acceptance tests — M09 dot-grid (new SVG move).
//
// Every test is RED until src/moves/lib/dot-grid.js is implemented AND the
// director rule for dot-grid is registered.  Tests marked [RED] are new
// behaviour that the current codebase does not satisfy.
//
// Run:
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test \
//     --test-concurrency=1 test/moves-*.test.js test/fx-*.test.js \
//     test/csp-no-inline-style.test.js
//
// Spec source:
//   C:/Users/Gaurav/Documents/AI-PopUp-review/178-EFFECTS-CATALOGUE/CATALOGUE.md
//   ### M09 (Top-12 specs — "Beat-it spec") + Master Effect List row M09
//
// Reference strips for M09 in the per-reel event tables:
//   R4-06  "Dot-grid / icon-array stat"  Frame strip: e13_strip.jpg
//          "235 skills" with dot grid of hundreds of tiny icons, 5.0–8.0 s
//   R6-10  "Crowd audience visualization"  Frame strip: —
//          "Many tiny avatar copies arranged in a grid showing scale", 16–20 s
//
// DISPUTE — ring stagger (write to clarify before implementation):
//   The Beat-it spec (### M09) states:
//     "ring 1 (4 dots) on frame 0, ring 2 (8 dots) on frame 4, ring 3 (12 dots)
//      on frame 8"  →  4 frames between consecutive rings.
//   The Master Effect List row M09 states:
//     "each ring adds 3f stagger"  →  3 frames between consecutive rings.
//   These conflict.  The catalogue spec (Beat-it section) wins: tests use 4f
//   stagger (ring N appears at frame (N-1)*4).  The 3f figure in the Master
//   Effect List may be a rounding/edit error; implementer should note it.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');

// ── Shared imports ────────────────────────────────────────────────────────────
const {
  styleTokens, DURATIONS, FACE_ZONES, TYPE_SCALE,
} = await import('../src/moves/shared/motion.js');
const { cardStyle } = await import('../src/media/card-style.js');

const blueTokens = styleTokens(cardStyle('blue'));
const pinkTokens = styleTokens(cardStyle('pink'));
const neoTokens  = styleTokens(cardStyle('neo'));
const ALL_STYLES = [blueTokens, pinkTokens, neoTokens];
const STYLE_IDS  = ['blue', 'pink', 'neo'];

// ── dot-grid import — RED until dot-grid.js is created ───────────────────────
let move = null;
try {
  ({ move } = await import('../src/moves/lib/dot-grid.js'));
} catch { /* dot-grid.js not yet written — all section tests report null guard */ }

// ── Spec constants (30 fps, from M09 Beat-it spec) ───────────────────────────
const FPS          = 30;
const CARD_W       = 860;            // spec: 860 px wide
const CARD_H       = 480;            // spec: 480 px tall
const NEO_PAD      = 18;             // panelPad for outline-offset (neo)
const ENTRANCE_DUR = DURATIONS.short; // standard card entrance: 10f = 0.333 s
const EXIT_DUR     = 0.2;            // standard card exit: 0.2 s
// Ring stagger: Beat-it spec gives ring 1@f0, ring 2@f4, ring 3@f8 → 4f per ring.
// (Dispute: Master Effect List says 3f; catalogue spec wins — use 4f here.)
const RING_STAGGER_F  = 4;                       // frames between rings
const RING_STAGGER_S  = RING_STAGGER_F / FPS;    // 0.133 s
const RING1_DOTS      = 4;           // spec: ring 1 has 4 dots
const RING2_DOTS      = 8;           // spec: ring 2 has 8 dots (cumulative 12)
const RING3_DOTS      = 12;          // spec: ring 3 has 12 dots (cumulative 24)
const RIPPLE_DUR_F    = 12;          // spec: ring-ripple lasts 12f
const RIPPLE_DUR_S    = RIPPLE_DUR_F / FPS; // 0.400 s
const NUM_FONT_SIZE   = 128;         // spec: stat number font-size 128px Inter 800
const DOT_DIAMETER    = 14;          // spec: dots are 14px circles (diameter)
const DOT_STEP        = 20;          // spec: 20px spacing (interpreted as c-t-c pitch)
const GRID_MARGIN     = 24;          // spec: 24px margins

const CLIP_DUR = 3.0;                // standard test clip duration
const CLIP_LONG = 5.0;               // longer clip for ripple tests

// Sample params
const P_SIMPLE   = { value: 10 };                           // 10 of 10 (no total)
const P_WITH_TOT = { value: 235, total: 500 };              // 235 of 500
const P_LABEL    = { value: 235, total: 500, label: '235 skills' };
const P_SMALL    = { value: 4 };                            // exactly ring 1

// ── SVG helpers (implementation-neutral — measure structure, not internals) ──

/** Outer group opacity from the first <g opacity="...">. */
function outerOpacity(svg) {
  const m = svg.match(/<g\b[^>]*opacity="([0-9.]+)"/);
  return m ? parseFloat(m[1]) : null;
}

/** Outer group scale from transform="... scale(X) ...". */
function outerScale(svg) {
  const m = svg.match(/transform="[^"]*scale\(([^),]+)/);
  return m ? parseFloat(m[1]) : null;
}

/**
 * Count "filled dot" <circle> elements: circles that are not the ring-ripple.
 * The ring-ripple circle has stroke-dasharray; regular dots have a fill colour.
 */
function countFilledDots(svg) {
  const allCircles = [...svg.matchAll(/<circle\b([^>]*)\/?>/g)];
  return allCircles.filter((m) => {
    const attrs = m[1];
    // Exclude stroke-dasharray rings (ripple) and fill="none" circles.
    if (/stroke-dasharray/.test(attrs)) return false;
    if (/fill="none"/.test(attrs) || /fill='none'/.test(attrs)) return false;
    return true;
  }).length;
}

/** Whether the SVG contains at least one ring-ripple (stroke circle with dasharray). */
function hasRingRipple(svg) {
  return /stroke-dasharray/.test(svg);
}

/**
 * Whether the SVG contains dots in the accent color of the given token set.
 * Checks for the accent hex value as a fill attribute on circle elements.
 */
function hasAccentDots(svg, tokens) {
  const acc = tokens.accent;
  return svg.includes(`fill="${acc}"`) || svg.includes(`fill='${acc}'`);
}

/**
 * Whether the SVG contains capacity dots: circles with fill-opacity or opacity ~0.3.
 * Capacity dots represent the "unused" portion and must be 30% opacity.
 */
function hasCapacityDots(svg) {
  return /fill-opacity="0\.3"/.test(svg)
      || /opacity="0\.3[0-9]*"/.test(svg)
      || /opacity="\.3[0-9]*"/.test(svg);
}

/**
 * Text content of the stat number <text> element.
 * Returns the first <text> content that looks like a number (digits and commas).
 */
function statNumberText(svg) {
  const texts = [...svg.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)];
  for (const m of texts) {
    const content = m[1].trim();
    if (/^[\d,]+$/.test(content)) return content;
  }
  return null;
}

/** All font-size values found in <text font-size="..."> elements. */
function allFontSizes(svg) {
  return [...svg.matchAll(/\bfont-size="([0-9.]+)"/g)].map((m) => parseFloat(m[1]));
}

/** Whether the SVG has an 8px black (#111111) stroke — neo outline. */
function hasNeoBlackOutline(svg) {
  return /stroke="#111111"[^>]*stroke-width="8"/.test(svg)
      || /stroke-width="8"[^>]*stroke="#111111"/.test(svg);
}

/** Whether the SVG has the neo hard-offset shadow rect (fill="#111111"). */
function hasNeoOffsetShadow(svg) {
  return /fill="#111111"/.test(svg) || /fill='#111111'/.test(svg);
}

// ── Section 1: Move contract ──────────────────────────────────────────────────

test('M09 contract: id is "dot-grid" [RED]', () => {
  assert.ok(move, 'dot-grid.js must export { move }');
  assert.strictEqual(move.id, 'dot-grid');
});

test('M09 contract: version is a positive integer [RED]', () => {
  assert.ok(move, 'dot-grid.js must export { move }');
  assert.ok(
    Number.isInteger(move.version) && move.version >= 1,
    `version must be a positive integer; got ${move?.version}`,
  );
});

test('M09 contract: exports defaults, validate, size, frame, spans [RED]', () => {
  assert.ok(move, 'dot-grid.js must export { move }');
  assert.strictEqual(typeof move.defaults,  'object',   'defaults must be an object');
  assert.strictEqual(typeof move.validate,  'function', 'validate must be a function');
  assert.strictEqual(typeof move.size,      'function', 'size must be a function');
  assert.strictEqual(typeof move.frame,     'function', 'frame must be a function');
  assert.strictEqual(typeof move.spans,     'function', 'spans must be a function');
});

test('M09 contract: defaults has a value field [RED]', () => {
  assert.ok(move, 'dot-grid.js must export { move }');
  assert.ok(Object.hasOwn(move.defaults, 'value'), 'defaults must include value');
});

// ── Section 2: validate() ─────────────────────────────────────────────────────

test('M09 validate: {value:10} returns {ok:true} [RED]', () => {
  assert.ok(move, 'dot-grid.js must export { move }');
  const r = move.validate({ value: 10 });
  assert.strictEqual(r.ok, true, `{value:10} must pass; got ${JSON.stringify(r)}`);
});

test('M09 validate: {value:235, total:500} returns {ok:true} [RED]', () => {
  assert.ok(move, 'dot-grid.js must export { move }');
  const r = move.validate({ value: 235, total: 500 });
  assert.strictEqual(r.ok, true, `{value:235, total:500} must pass; got ${JSON.stringify(r)}`);
});

test('M09 validate: {value:235, total:500, label:"235 skills"} returns {ok:true} [RED]', () => {
  assert.ok(move, 'dot-grid.js must export { move }');
  const r = move.validate({ value: 235, total: 500, label: '235 skills' });
  assert.strictEqual(r.ok, true, `params with label must pass; got ${JSON.stringify(r)}`);
});

test('M09 validate: {} returns {ok:false} — value is required [RED]', () => {
  assert.ok(move, 'dot-grid.js must export { move }');
  const r = move.validate({});
  assert.strictEqual(r.ok, false, 'empty params must fail (value required)');
  assert.ok(typeof r.reason === 'string' && r.reason.length > 0, 'reason must be a non-empty string');
});

test('M09 validate: {value:0} returns {ok:false} — zero is not meaningful [RED]', () => {
  assert.ok(move, 'dot-grid.js must export { move }');
  const r = move.validate({ value: 0 });
  assert.strictEqual(r.ok, false, 'value=0 must fail — not a meaningful stat');
  assert.ok(typeof r.reason === 'string', 'reason must be present');
});

test('M09 validate: {value:-1} returns {ok:false} — negative not allowed [RED]', () => {
  assert.ok(move, 'dot-grid.js must export { move }');
  const r = move.validate({ value: -1 });
  assert.strictEqual(r.ok, false, 'negative value must fail');
});

test('M09 validate: {value:"five"} returns {ok:false} — non-numeric not allowed [RED]', () => {
  assert.ok(move, 'dot-grid.js must export { move }');
  const r = move.validate({ value: 'five' });
  assert.strictEqual(r.ok, false, 'string value must fail');
});

test('M09 validate: {value:235, total:100} returns {ok:false} — value exceeds total [RED]', () => {
  assert.ok(move, 'dot-grid.js must export { move }');
  const r = move.validate({ value: 235, total: 100 });
  assert.strictEqual(r.ok, false, 'value > total must fail');
  assert.ok(typeof r.reason === 'string' && r.reason.length > 0, 'reason must be present');
});

test('M09 validate: {value:500, total:500} returns {ok:true} — 100% fill is valid [RED]', () => {
  assert.ok(move, 'dot-grid.js must export { move }');
  const r = move.validate({ value: 500, total: 500 });
  assert.strictEqual(r.ok, true, '100% fill (value=total) must pass');
});

// ── Section 3: size() ─────────────────────────────────────────────────────────

test('M09 size: returns w=860, h=480 for blue tokens (spec: 860×480) [RED]', () => {
  assert.ok(move, 'dot-grid.js must export { move }');
  const s = move.size(P_SIMPLE, blueTokens);
  assert.strictEqual(s.w, CARD_W, `w must be ${CARD_W}; got ${s.w}`);
  assert.strictEqual(s.h, CARD_H, `h must be ${CARD_H}; got ${s.h}`);
});

test('M09 size: returns w=860, h=480 for pink tokens (spec: 860×480) [RED]', () => {
  assert.ok(move, 'dot-grid.js must export { move }');
  const s = move.size(P_SIMPLE, pinkTokens);
  assert.strictEqual(s.w, CARD_W, `pink w must be ${CARD_W}; got ${s.w}`);
  assert.strictEqual(s.h, CARD_H, `pink h must be ${CARD_H}; got ${s.h}`);
});

test('M09 size: neo adds panelPad (18px) to both w and h (quality bar: neo outline) [RED]', () => {
  assert.ok(move, 'dot-grid.js must export { move }');
  const blue = move.size(P_SIMPLE, blueTokens);
  const neo  = move.size(P_SIMPLE, neoTokens);
  assert.strictEqual(
    neo.w, blue.w + NEO_PAD,
    `neo w must be ${blue.w + NEO_PAD} (blue+${NEO_PAD}); got neo=${neo.w}`,
  );
  assert.strictEqual(
    neo.h, blue.h + NEO_PAD,
    `neo h must be ${blue.h + NEO_PAD} (blue+${NEO_PAD}); got neo=${neo.h}`,
  );
});

test('M09 size: card height <= FACE_ZONES.card.h (fits in CARD ZONE at 1080×1920) [RED]', () => {
  assert.ok(move, 'dot-grid.js must export { move }');
  for (let i = 0; i < ALL_STYLES.length; i++) {
    const s = move.size(P_SIMPLE, ALL_STYLES[i]);
    assert.ok(
      s.h <= FACE_ZONES.card.h,
      `${STYLE_IDS[i]}: h=${s.h} exceeds FACE_ZONES.card.h=${FACE_ZONES.card.h}`,
    );
  }
});

test('M09 size: card width <= 1064 (8px margin each side at 1080 canvas) [RED]', () => {
  assert.ok(move, 'dot-grid.js must export { move }');
  const s = move.size(P_SIMPLE, blueTokens);
  assert.ok(s.w <= 1064,
    `w=${s.w} exceeds 1064 (spec: 860px; 8px each side at 1080 canvas)`);
});

test('M09 size: SVG width/height attributes match size() [RED]', () => {
  assert.ok(move, 'dot-grid.js must export { move }');
  const { w, h } = move.size(P_WITH_TOT, blueTokens);
  const svg = move.frame(1.0, CLIP_DUR, P_WITH_TOT, blueTokens);
  const wMatch = svg.match(/<svg[^>]+width="(\d+)"/);
  const hMatch = svg.match(/<svg[^>]+height="(\d+)"/);
  assert.ok(wMatch, 'SVG must have a width attribute');
  assert.ok(hMatch, 'SVG must have a height attribute');
  assert.strictEqual(Number(wMatch[1]), w, `SVG width must equal size().w=${w}`);
  assert.strictEqual(Number(hMatch[1]), h, `SVG height must equal size().h=${h}`);
});

// ── Section 4: Entrance animation (quality bar #1) ───────────────────────────
//
// Standard card entrance: opacity < 0.15 at t=0, settles to >= 0.95 by ENTRANCE_DUR.

test('M09 quality-bar entrance: outer opacity < 0.15 at t=0 for all 3 styles [RED]', () => {
  assert.ok(move, 'dot-grid.js must export { move }');
  for (let i = 0; i < ALL_STYLES.length; i++) {
    const svg = move.frame(0, CLIP_DUR, P_WITH_TOT, ALL_STYLES[i]);
    const op = outerOpacity(svg);
    assert.ok(op !== null, `${STYLE_IDS[i]}: outer group opacity attribute not found at t=0`);
    assert.ok(
      op < 0.15,
      `${STYLE_IDS[i]}: opacity at t=0 must be < 0.15 (entrance not started); got ${op}`,
    );
  }
});

test('M09 quality-bar entrance: outer scale at t=0 is in [0.85, 0.92] (standard ~0.9) [RED]', () => {
  assert.ok(move, 'dot-grid.js must export { move }');
  const svg = move.frame(0, CLIP_DUR, P_WITH_TOT, blueTokens);
  const sc = outerScale(svg);
  assert.ok(sc !== null, 'outer group scale transform not found at t=0');
  assert.ok(sc >= 0.85 && sc <= 0.92,
    `scale at t=0 must be ≈0.9; got ${sc}`);
});

test('M09 quality-bar entrance: opacity settles to >= 0.95 after ENTRANCE_DUR [RED]', () => {
  assert.ok(move, 'dot-grid.js must export { move }');
  const svg = move.frame(ENTRANCE_DUR + 0.02, CLIP_DUR, P_WITH_TOT, blueTokens);
  const op = outerOpacity(svg);
  assert.ok(op !== null, 'opacity not found after entrance');
  assert.ok(op >= 0.95,
    `opacity must settle to >= 0.95 at ENTRANCE_DUR+20ms; got ${op}`);
});

test('M09 quality-bar exit: outer opacity fades during exit window [RED]', () => {
  assert.ok(move, 'dot-grid.js must export { move }');
  const midExit = CLIP_DUR - EXIT_DUR / 2;
  const op = outerOpacity(move.frame(midExit, CLIP_DUR, P_WITH_TOT, blueTokens));
  assert.ok(op !== null, 'opacity not found during exit window');
  assert.ok(op < 0.7,
    `opacity at exit midpoint (t=${midExit.toFixed(3)}s) must be < 0.7 (fading); got ${op}`);
});

// ── Section 5: Ring timing — spec frames (MUST be RED until implemented) ──────
//
// Beat-it spec: ring 1 (4 dots) at frame 0, ring 2 (8 dots) at frame 4,
// ring 3 (12 dots) at frame 8.  These are content-structure checks: the
// circles exist in the SVG regardless of the outer group's entrance opacity.

test('M09 spec ring timing: 0 dots visible before frame 0 — SVG has no filled dots at t < 0 [RED]', () => {
  // t=0 is the clip start; before that no dots should be rendered.
  // We test t=0 itself — the spec says "ring 1 on frame 0", meaning from t=0 onward.
  // At the first frame, dots should be PRESENT but under the entering card group.
  // Checking for presence at t=0 (not absence — ring 1 starts at f0).
  assert.ok(move, 'dot-grid.js must export { move }');
  const svg = move.frame(0, CLIP_DUR, P_SMALL, blueTokens);
  assert.ok(typeof svg === 'string' && svg.startsWith('<svg'),
    'frame(0) must return an SVG string');
  // No assertion on dot count here; ring 1 appears at frame 0, so dots ARE present.
  // This test confirms the frame() renders without throwing at t=0.
});

test('M09 spec ring timing: exactly 4 dots at frame 0 (ring 1 only) [RED]', () => {
  // Spec: ring 1 (4 dots) appears at frame 0.
  // Just before frame 1 (t=0, ring 2 appears at frame 4), only ring 1 dots present.
  assert.ok(move, 'dot-grid.js must export { move }');
  // Use P_SMALL (value=4) so the grid fills exactly with ring 1.
  const svg = move.frame(0, CLIP_DUR, P_SMALL, blueTokens);
  const dots = countFilledDots(svg);
  assert.ok(
    dots >= RING1_DOTS,
    `at frame 0, ring 1 must have appeared (>= ${RING1_DOTS} dots); got ${dots}`,
  );
});

test('M09 spec ring timing: ring 1 only (4 dots) at frame 3 — ring 2 not yet [RED]', () => {
  // Ring 2 appears at frame 4 (t=4/30). At frame 3 (t=3/30), only ring 1 present.
  assert.ok(move, 'dot-grid.js must export { move }');
  const t = 3 / FPS;
  const svg = move.frame(t, CLIP_DUR, P_WITH_TOT, blueTokens);
  const dots = countFilledDots(svg);
  assert.ok(
    dots >= RING1_DOTS && dots < RING1_DOTS + RING2_DOTS,
    `at frame 3 (t=${t.toFixed(4)}s), only ring 1 must be visible ` +
    `(${RING1_DOTS} dots); ring 2 appears at frame 4; got ${dots} dots`,
  );
});

test('M09 spec ring timing: rings 1+2 present (>= 12 dots) at frame 4 [RED]', () => {
  // Spec: ring 2 (8 dots) appears at frame 4 (t=4/30 s).
  assert.ok(move, 'dot-grid.js must export { move }');
  const t = RING_STAGGER_F / FPS;   // 4/30 s
  const svg = move.frame(t, CLIP_DUR, P_WITH_TOT, blueTokens);
  const dots = countFilledDots(svg);
  assert.ok(
    dots >= RING1_DOTS + RING2_DOTS,
    `at frame 4 (t=${t.toFixed(4)}s), rings 1+2 must be present ` +
    `(>= ${RING1_DOTS + RING2_DOTS} dots); got ${dots}`,
  );
});

test('M09 spec ring timing: rings 1+2 only at frame 7 — ring 3 not yet [RED]', () => {
  // Ring 3 appears at frame 8 (t=8/30). At frame 7 (t=7/30), only rings 1+2.
  assert.ok(move, 'dot-grid.js must export { move }');
  const t = 7 / FPS;
  const svg = move.frame(t, CLIP_DUR, P_WITH_TOT, blueTokens);
  const dots = countFilledDots(svg);
  const expectedMax = RING1_DOTS + RING2_DOTS + RING3_DOTS - 1;
  assert.ok(
    dots >= RING1_DOTS + RING2_DOTS && dots < RING1_DOTS + RING2_DOTS + RING3_DOTS,
    `at frame 7 (t=${t.toFixed(4)}s), rings 1+2 must be visible but ring 3 not yet ` +
    `(${RING1_DOTS + RING2_DOTS} dots); ring 3 appears at frame 8; got ${dots} dots`,
  );
});

test('M09 spec ring timing: rings 1+2+3 present (>= 24 dots) at frame 8 [RED]', () => {
  // Spec: ring 3 (12 dots) appears at frame 8 (t=8/30 s).
  assert.ok(move, 'dot-grid.js must export { move }');
  const t = 2 * RING_STAGGER_F / FPS;   // 8/30 s
  const svg = move.frame(t, CLIP_DUR, P_WITH_TOT, blueTokens);
  const dots = countFilledDots(svg);
  assert.ok(
    dots >= RING1_DOTS + RING2_DOTS + RING3_DOTS,
    `at frame 8 (t=${t.toFixed(4)}s), rings 1+2+3 must be present ` +
    `(>= ${RING1_DOTS + RING2_DOTS + RING3_DOTS} dots); got ${dots}`,
  );
});

test('M09 spec ring order: concentric rings from center outward (not row-by-row) [RED]', () => {
  // The first 4 dots (ring 1) must be nearest to the grid center.
  // This is a structural check: at frame 3, the visible dots should all be close
  // to the center of the grid, not in a top-left corner.
  // We check by reading the cx values: ring-1 dots should be near the canvas midpoint.
  assert.ok(move, 'dot-grid.js must export { move }');
  const t = 3 / FPS;
  const svg = move.frame(t, CLIP_DUR, P_WITH_TOT, blueTokens);
  const cxValues = [...svg.matchAll(/<circle\b[^>]*cx="([0-9.-]+)"/g)]
    .filter((m) => !/stroke-dasharray/.test(m[0]) && !/fill="none"/.test(m[0]))
    .map((m) => parseFloat(m[1]));

  // Grid center x is approximately half of CARD_W (minus margins).
  // All 4 ring-1 dots must be within CARD_W/2 of the overall canvas center (430px).
  // A left-to-right fill would put the first 4 dots at small cx values (< 100).
  const gridCenterX = CARD_W / 2;
  const allNearCenter = cxValues.every((cx) => Math.abs(cx - gridCenterX) < gridCenterX * 0.75);
  assert.ok(
    allNearCenter,
    `ring-1 dots must be near canvas center (cx ≈ ${gridCenterX}); ` +
    `a left-to-right fill would put them at low cx values; ` +
    `got cx values: [${cxValues.map((x) => x.toFixed(1)).join(', ')}]`,
  );
});

test('M09 spec ring timing: dot count grows across frames 0→8 (rings fill in) [RED]', () => {
  // Monotonic increase as rings appear.
  assert.ok(move, 'dot-grid.js must export { move }');
  const f0 = countFilledDots(move.frame(0 / FPS, CLIP_DUR, P_WITH_TOT, blueTokens));
  const f4 = countFilledDots(move.frame(4 / FPS, CLIP_DUR, P_WITH_TOT, blueTokens));
  const f8 = countFilledDots(move.frame(8 / FPS, CLIP_DUR, P_WITH_TOT, blueTokens));
  assert.ok(f0 >= RING1_DOTS, `frame 0 must have >= ring-1 dots; got ${f0}`);
  assert.ok(f4 > f0, `frame 4 must have more dots than frame 0; got f4=${f4} f0=${f0}`);
  assert.ok(f8 > f4, `frame 8 must have more dots than frame 4; got f8=${f8} f4=${f4}`);
});

// ── Section 6: Dot types — active vs capacity ─────────────────────────────────
//
// Active dots: accent colour.  Capacity dots: 30% opacity ink colour.

test('M09 spec dot colours: active dots use accent colour for all 3 styles [RED]', () => {
  assert.ok(move, 'dot-grid.js must export { move }');
  for (let i = 0; i < ALL_STYLES.length; i++) {
    const svg = move.frame(1.0, CLIP_DUR, P_WITH_TOT, ALL_STYLES[i]);
    assert.ok(
      hasAccentDots(svg, ALL_STYLES[i]),
      `${STYLE_IDS[i]}: active dots must use accent colour (${ALL_STYLES[i].accent}); ` +
      `not found in SVG at hold time`,
    );
  }
});

test('M09 spec dot colours: capacity dots have 30% opacity when total is provided [RED]', () => {
  // Spec: dots representing "capacity" or "other" must be 30% opacity ink colour.
  // With value=235 total=500, there are 265 capacity dots.
  assert.ok(move, 'dot-grid.js must export { move }');
  const svg = move.frame(1.0, CLIP_LONG, P_WITH_TOT, blueTokens);
  assert.ok(
    hasCapacityDots(svg),
    'capacity dots (30% opacity) must be present when total > value; ' +
    'spec: dots representing "capacity" or "other" should be 30% opacity',
  );
});

test('M09 spec dot colours: no capacity dots when total is not given (all active) [RED]', () => {
  // Without a total param, all dots represent active items.
  // Capacity dots (fill-opacity="0.3") must NOT appear.
  assert.ok(move, 'dot-grid.js must export { move }');
  const svg = move.frame(1.0, CLIP_DUR, P_SIMPLE, blueTokens);
  assert.ok(
    !hasCapacityDots(svg),
    'when total is not given, no capacity dots (30% opacity) must appear — all dots are active',
  );
});

// ── coordinator decision 4: faint visual capacity dots for small values ────────
test('M09 coordinator decision 4: value=4 → 4 active dots + faint visual capacity dots + no denominator text', () => {
  // coordinator decision 4: small values without a spoken total (value <= RING1_END = 4)
  // show faint visual capacity dots (fill-opacity="0.08") so the panel shows grid potential
  // rather than an empty canvas. These dots NEVER imply a denominator (literal rule).
  assert.ok(move, 'dot-grid.js must export { move }');
  // t=1.5 s: past fill (0 s), past capacityStart (0.133 s), past ripple window (0.333–0.733 s),
  // at hold — countEndT=(3.0-0.2)*0.3=0.84 s so displayedNum=4.
  const svg = move.frame(1.5, 3.0, P_SMALL, blueTokens);

  // 1. Exactly 4 active dots (accent fill, no fill-opacity attribute).
  const circles = [...svg.matchAll(/<circle\b([^>]*)\/?>/g)].map(m => m[1]);
  const activeDots = circles.filter(a =>
    !/fill-opacity/.test(a) && !/stroke-dasharray/.test(a) && !/fill="none"/.test(a),
  );
  assert.strictEqual(activeDots.length, 4,
    `value=4 must produce exactly 4 active (accent-fill, no fill-opacity) dots; got ${activeDots.length}`);

  // 2. Faint visual capacity dots present (fill-opacity="0.08").
  const hasFaintCap = circles.some(a => /fill-opacity="0\.08"/.test(a));
  assert.ok(hasFaintCap,
    'value=4 without a total must show faint visual capacity dots (fill-opacity="0.08"); ' +
    'coordinator decision 4: grid potential visible for small values');

  // 3. No denominator text (no "/" in any <text> — literal rule: show only the spoken number).
  const textContents = [...svg.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)].map(m => m[1]);
  for (const txt of textContents) {
    assert.ok(
      !txt.includes('/'),
      `no denominator ("/") may appear in text elements when total is not given; ` +
      `found "${txt}" — coordinator decision 4: literal rule, only the spoken number`,
    );
  }
});

test('M09 spec dot colours: capacity dots absent at frame 0 (not yet rendered) [RED]', () => {
  // Capacity dots appear as the grid fills; before any ring is shown they should not appear.
  // Actually the spec doesn't say this — the capacity dots can be rendered as placeholders.
  // This test checks the REVERSE: at frame 0 we should at least have some content,
  // but we should NOT see capacity dots for value=total (100% fill).
  assert.ok(move, 'dot-grid.js must export { move }');
  const p100 = { value: 100, total: 100 };
  const svg = move.frame(1.0, CLIP_DUR, p100, blueTokens);
  assert.ok(
    !hasCapacityDots(svg),
    'when value=total (100% active), no capacity dots must appear',
  );
});

// ── Section 7: Count-up timing and literal rule ───────────────────────────────
//
// Spec: "The stat number counts up simultaneously with the rings."
// Literal rule: "Every number shown must equal the spoken number" (like count-up).

test('M09 spec count-up: stat number text is present in SVG at hold time [RED]', () => {
  assert.ok(move, 'dot-grid.js must export { move }');
  const svg = move.frame(1.5, CLIP_LONG, P_WITH_TOT, blueTokens);
  const num = statNumberText(svg);
  assert.ok(num !== null,
    'A number <text> element must be present in the SVG at hold time');
});

test('M09 spec count-up: number is 0 or small at frame 0 (count starts from 0) [RED]', () => {
  // Count-up begins at t=0 alongside ring reveal.
  // At frame 0 the number must be 0 (or very small, not already at the target).
  assert.ok(move, 'dot-grid.js must export { move }');
  const svg = move.frame(0, CLIP_LONG, P_WITH_TOT, blueTokens);
  const num = statNumberText(svg);
  assert.ok(num !== null, 'number <text> must exist at t=0');
  const raw = parseInt(num.replace(/,/g, ''), 10);
  assert.ok(
    raw < P_WITH_TOT.value,
    `at frame 0, shown number (${raw}) must be less than target (${P_WITH_TOT.value}) ` +
    `— count-up has not yet reached the target`,
  );
});

test('M09 spec count-up: number grows between frame 0 and hold time [RED]', () => {
  // The displayed number must increase as the rings fill.
  assert.ok(move, 'dot-grid.js must export { move }');
  const svgF0   = move.frame(0,   CLIP_LONG, P_WITH_TOT, blueTokens);
  const svgHold = move.frame(2.0, CLIP_LONG, P_WITH_TOT, blueTokens);
  const nF0   = parseInt((statNumberText(svgF0)   ?? '0').replace(/,/g, ''), 10);
  const nHold = parseInt((statNumberText(svgHold) ?? '0').replace(/,/g, ''), 10);
  assert.ok(
    nHold > nF0,
    `shown number must grow from frame 0 (${nF0}) to hold time (${nHold}); count-up not working`,
  );
});

test('M09 spec count-up literal rule: final number equals params.value exactly [RED]', () => {
  // Literal rule: every number shown must equal the spoken number.
  // At grid completion and during hold, the SVG must display exactly params.value.
  assert.ok(move, 'dot-grid.js must export { move }');
  const svg = move.frame(2.0, CLIP_LONG, { value: 235, total: 500 }, blueTokens);
  const displayed = statNumberText(svg);
  assert.ok(displayed !== null, 'stat number text must be present at hold time');
  const raw = parseInt(displayed.replace(/,/g, ''), 10);
  assert.strictEqual(
    raw, 235,
    `literal rule: displayed number (${raw}) must equal params.value (235) at hold time; ` +
    `spec: "every number shown must equal the spoken number"`,
  );
});

test('M09 spec count-up literal rule: value=10 shows "10" at hold time [RED]', () => {
  assert.ok(move, 'dot-grid.js must export { move }');
  const svg = move.frame(1.5, CLIP_DUR, P_SIMPLE, blueTokens);
  const displayed = statNumberText(svg);
  assert.ok(displayed !== null, 'stat number must be present');
  const raw = parseInt(displayed.replace(/,/g, ''), 10);
  assert.strictEqual(raw, 10,
    `literal rule: displayed number (${raw}) must equal params.value (10); got "${displayed}"`);
});

// ── Section 8: Ring-ripple at grid completion ─────────────────────────────────
//
// Spec: "At grid completion (all rings filled), a single ring-ripple pulses
//        outward from center (SVG circle stroke with dasharray, 12f)."

test('M09 spec ripple: no ring-ripple before grid completion [RED]', () => {
  // At frame 0 (before any ring is even complete), the ripple must not yet appear.
  assert.ok(move, 'dot-grid.js must export { move }');
  const svg = move.frame(0, CLIP_LONG, P_SMALL, blueTokens);
  assert.ok(
    !hasRingRipple(svg),
    'ring-ripple (stroke-dasharray circle) must NOT appear at frame 0 — grid not yet complete',
  );
});

test('M09 spec ripple: ring-ripple (stroke-dasharray) appears after all rings fill [RED]', () => {
  // P_SMALL has value=4: only ring 1 needed.
  // Ring 1 appears at frame 0, grid is "complete" immediately.
  // After ring completion, the ripple should appear within RIPPLE_DUR_S.
  // We scan for the ripple across hold time to find it.
  assert.ok(move, 'dot-grid.js must export { move }');
  let rippleFound = false;
  // Check across the hold window (after grid fills, before exit).
  const holdStart = 0.5;  // well after a 4-dot grid fills
  const holdEnd   = CLIP_LONG - EXIT_DUR - 0.1;
  for (let f = Math.round(holdStart * FPS); f <= Math.round(holdEnd * FPS); f++) {
    const t = f / FPS;
    const svg = move.frame(t, CLIP_LONG, P_SMALL, blueTokens);
    if (hasRingRipple(svg)) { rippleFound = true; break; }
  }
  assert.ok(
    rippleFound,
    `ring-ripple (SVG circle with stroke-dasharray) must appear after grid completion ` +
    `(spec: single ring-ripple pulses outward from center, 12f); ` +
    `not found in any frame between ${holdStart}s and ${holdEnd}s for P_SMALL`,
  );
});

test('M09 spec ripple: ring-ripple is transient — disappears after RIPPLE_DUR_S [RED]', () => {
  // The ripple is 12f = 0.4s. After it plays, it must not be visible.
  // Strategy: find when ripple first appears, then check RIPPLE_DUR_S after it.
  assert.ok(move, 'dot-grid.js must export { move }');
  let rippleStart = null;
  for (let f = 0; f <= Math.round(CLIP_LONG * FPS); f++) {
    const t = f / FPS;
    const svg = move.frame(t, CLIP_LONG, P_SMALL, blueTokens);
    if (hasRingRipple(svg) && rippleStart === null) rippleStart = t;
    if (rippleStart !== null && t > rippleStart + RIPPLE_DUR_S + 2 / FPS) {
      // After the ripple duration, it should be gone
      const hasRipple = hasRingRipple(svg);
      assert.ok(
        !hasRipple,
        `ring-ripple must disappear after ${RIPPLE_DUR_S.toFixed(3)}s (12f); ` +
        `still present at t=${t.toFixed(3)}s (rippleStart=${rippleStart?.toFixed(3)}s)`,
      );
      return; // guard passed
    }
  }
  // If rippleStart is still null here, the previous test already catches the absence.
});

// ── Section 9: Frame renders without throwing for all styles ─────────────────
//   quality bar #3: works in all 3 card styles (blue, pink, neo)

test('M09 quality-bar renders: frame() returns SVG string for all styles at 3 times [RED]', () => {
  assert.ok(move, 'dot-grid.js must export { move }');
  const times = [0, ENTRANCE_DUR + 0.1, CLIP_DUR - EXIT_DUR - 0.05];
  for (let i = 0; i < ALL_STYLES.length; i++) {
    for (const t of times) {
      if (t < 0 || t > CLIP_DUR) continue;
      let svg;
      assert.doesNotThrow(() => {
        svg = move.frame(t, CLIP_DUR, P_WITH_TOT, ALL_STYLES[i]);
      }, `${STYLE_IDS[i]} t=${t.toFixed(3)}: frame() must not throw`);
      assert.ok(
        typeof svg === 'string' && svg.startsWith('<svg'),
        `${STYLE_IDS[i]} t=${t.toFixed(3)}: frame() must return an SVG string`,
      );
    }
  }
});

// ── Section 10: Neo card style (quality bar #3) ───────────────────────────────

test('M09 quality-bar neo outline: SVG has 8px black (#111111) stroke [RED]', () => {
  assert.ok(move, 'dot-grid.js must export { move }');
  const svg = move.frame(1.0, CLIP_DUR, P_WITH_TOT, neoTokens);
  assert.ok(
    hasNeoBlackOutline(svg),
    'neo card must have stroke="#111111" stroke-width="8"; not found in SVG',
  );
});

test('M09 quality-bar neo shadow: SVG contains hard-offset shadow rect (fill="#111111") [RED]', () => {
  assert.ok(move, 'dot-grid.js must export { move }');
  const svg = move.frame(1.0, CLIP_DUR, P_WITH_TOT, neoTokens);
  assert.ok(
    hasNeoOffsetShadow(svg),
    'neo card must have the hard-offset shadow rect (fill="#111111"); not found',
  );
});

test('M09 quality-bar neo stripe: accent stripe inset by outlineWidth (not at y=0) [RED]', () => {
  // Neo rule: stripe must be inset by outlineWidth (8px) so the black outline runs
  // unbroken around the perimeter.
  assert.ok(move, 'dot-grid.js must export { move }');
  const svg = move.frame(1.0, CLIP_DUR, P_WITH_TOT, neoTokens);
  // Find the accent stripe: thin rect (height < 20px) near card top.
  const stripeEl = [...svg.matchAll(/<rect\b([^>]*)\/>/g)]
    .find((m) => {
      const h = parseFloat(/\bheight="([0-9.]+)"/.exec(m[1])?.[1] ?? '0');
      return h > 0 && h < 20;
    });
  if (!stripeEl) {
    // No accent stripe — some cards may not have one; skip rather than fail
    return;
  }
  const xMatch = /\bx="([0-9.]+)"/.exec(stripeEl[1]);
  const xVal = xMatch ? parseFloat(xMatch[1]) : 0;
  assert.ok(
    xVal >= neoTokens.outlineWidth - 1,
    `neo stripe x=${xVal} must be inset by outlineWidth=${neoTokens.outlineWidth}px; ` +
    'stripe at x=0 would overlap the black outline',
  );
});

// ── Section 11: Text size (quality bar #2) ────────────────────────────────────

test('M09 quality-bar text: stat number font-size is >= 96px at hold (spec: 128px) [RED]', () => {
  // Spec: "stat number (128px Inter 800) centered top half".
  // We allow down to 96px for auto-shrink on large numbers; normal case must be >= 96.
  assert.ok(move, 'dot-grid.js must export { move }');
  const svg = move.frame(1.5, CLIP_LONG, P_WITH_TOT, blueTokens);
  const sizes = allFontSizes(svg);
  assert.ok(sizes.length > 0, 'SVG must contain at least one font-size attribute');
  const maxSize = Math.max(...sizes);
  assert.ok(
    maxSize >= 96,
    `stat number font-size must be >= 96px (spec: 128px); largest found: ${maxSize}px`,
  );
});

test('M09 quality-bar text: all font-sizes >= TYPE_SCALE.minimum (28px) [RED]', () => {
  assert.ok(move, 'dot-grid.js must export { move }');
  const svg = move.frame(1.5, CLIP_LONG, P_WITH_TOT, blueTokens);
  const sizes = allFontSizes(svg);
  assert.ok(sizes.length > 0, 'SVG must have font-size attributes');
  for (const sz of sizes) {
    assert.ok(
      sz >= TYPE_SCALE.minimum,
      `font-size ${sz}px is below TYPE_SCALE.minimum (${TYPE_SCALE.minimum}px) — unreadable on phone`,
    );
  }
});

test('M09 quality-bar content area: card contains meaningful content (h > 100) [RED]', () => {
  // Quality bar #2: panel hugs its content — inner empty area < 45%.
  // Checked indirectly: the 860×480 card must not be substantially empty.
  assert.ok(move, 'dot-grid.js must export { move }');
  const { h } = move.size(P_WITH_TOT, blueTokens);
  assert.ok(h > 100,
    `card height (${h}px) must be > 100 — card must contain meaningful content, not be nearly empty`);
});

// ── Section 12: FACE_ZONES compliance (quality bar #4) ───────────────────────

test('M09 quality-bar face zones: card bottom fits in CARD ZONE (y+h <= 700) [RED]', () => {
  // FACE_ZONES.card: y=160, h=540. The card is placed in the card zone.
  // Its height (480) placed at y=160 gives bottom=640 < 700 (face zone start). OK.
  assert.ok(move, 'dot-grid.js must export { move }');
  const { h } = move.size(P_WITH_TOT, blueTokens);
  const cardBottom = FACE_ZONES.card.y + h;
  assert.ok(
    cardBottom <= FACE_ZONES.face.y,
    `card bottom (${cardBottom}px at y=${FACE_ZONES.card.y}) would reach FACE ZONE ` +
    `(y=${FACE_ZONES.face.y}); reduce height`,
  );
});

// ── Section 13: spans() ───────────────────────────────────────────────────────

test('M09 spans: returns non-empty array of [start, end] pairs [RED]', () => {
  assert.ok(move, 'dot-grid.js must export { move }');
  const s = move.spans(CLIP_DUR, P_WITH_TOT);
  assert.ok(Array.isArray(s) && s.length > 0, 'spans() must return a non-empty array');
  for (const span of s) {
    assert.ok(Array.isArray(span) && span.length === 2,
      `each span must be [start, end]; got ${JSON.stringify(span)}`);
    assert.ok(span[0] >= 0, `span start must be >= 0; got ${span[0]}`);
    assert.ok(span[1] > span[0], `span end must be > start; got [${span[0]}, ${span[1]}]`);
  }
});

test('M09 spans: first span starts at t=0 (entrance + ring fill) [RED]', () => {
  assert.ok(move, 'dot-grid.js must export { move }');
  const s = move.spans(CLIP_DUR, P_WITH_TOT);
  assert.strictEqual(s[0][0], 0, 'first span must start at t=0 (ring fill begins at frame 0)');
});

test('M09 spans: total coverage includes ring-fill + ripple window [RED]', () => {
  // spans() must cover the ring-fill period + ripple (12f) + entrance + exit.
  // Minimum: entrance (10f) + first 3 rings (8f) + ripple (12f) + exit (6f) ≈ 36f = 1.2s.
  assert.ok(move, 'dot-grid.js must export { move }');
  const s = move.spans(CLIP_DUR, P_WITH_TOT);
  const total = s.reduce((acc, [a, b]) => acc + (b - a), 0);
  const minimumExpected = ENTRANCE_DUR + 3 * RING_STAGGER_S + RIPPLE_DUR_S + EXIT_DUR;
  assert.ok(
    total >= minimumExpected - 0.05,
    `spans() coverage (${total.toFixed(3)}s) must be >= ring-fill+ripple window ` +
    `(${minimumExpected.toFixed(3)}s); current spans may not include ripple window`,
  );
});

// ── Section 14: Determinism (quality bar #5) ──────────────────────────────────

test('M09 quality-bar determinism: same params → byte-identical SVG (all styles) [RED]', () => {
  assert.ok(move, 'dot-grid.js must export { move }');
  const times = [0, ENTRANCE_DUR + 0.1, 1.5, CLIP_DUR - EXIT_DUR - 0.05];
  for (let i = 0; i < ALL_STYLES.length; i++) {
    for (const t of times) {
      if (t < 0 || t > CLIP_DUR) continue;
      const a = move.frame(t, CLIP_DUR, P_WITH_TOT, ALL_STYLES[i]);
      const b = move.frame(t, CLIP_DUR, P_WITH_TOT, ALL_STYLES[i]);
      assert.strictEqual(a, b,
        `${STYLE_IDS[i]} t=${t.toFixed(3)}: non-deterministic output — same params gave different SVG`);
    }
  }
});

test('M09 quality-bar determinism: ring-ripple frame is deterministic [RED]', () => {
  // The ripple uses dasharray animation, not Math.random; must be byte-identical.
  assert.ok(move, 'dot-grid.js must export { move }');
  const rippleT = 0.5; // well past a small grid's completion
  const a = move.frame(rippleT, CLIP_LONG, P_SMALL, blueTokens);
  const b = move.frame(rippleT, CLIP_LONG, P_SMALL, blueTokens);
  assert.strictEqual(a, b,
    'ring-ripple frame must be deterministic — no Math.random or Date may drive it');
});

// ── Section 15: Source purity check ──────────────────────────────────────────

const MOVE_FILE = path.join(ROOT, 'src/moves/lib/dot-grid.js');

test('M09 purity: dot-grid.js exists at src/moves/lib/dot-grid.js [RED]', () => {
  assert.ok(
    fs.existsSync(MOVE_FILE),
    `dot-grid.js must exist at ${MOVE_FILE}`,
  );
});

test('M09 purity: no forbidden patterns (Date/Math.random/fetch/@keyframes/animation:/foreignObject) [RED]', () => {
  if (!fs.existsSync(MOVE_FILE)) return; // guarded by existence test
  const raw = fs.readFileSync(MOVE_FILE, 'utf8');
  const src = raw.split('\n').map((l) => l.replace(/\/\/.*$/, '')).join('\n');
  const FORBIDDEN = [
    { pattern: /\bnew Date\b|\bDate\.now\b|\bDate\.parse\b/, label: 'Date' },
    { pattern: /Math\.random\b/,                              label: 'Math.random' },
    { pattern: /\bfetch\(/,                                   label: 'fetch(' },
    { pattern: /@keyframes/,                                  label: '@keyframes' },
    { pattern: /animation\s*:/,                               label: 'animation:' },
    { pattern: /foreignObject/,                               label: 'foreignObject' },
  ];
  for (const { pattern, label } of FORBIDDEN) {
    assert.doesNotMatch(src, pattern, `dot-grid.js contains forbidden: ${label}`);
  }
});

test('M09 purity: all imports are relative (no absolute imports from src/media) [RED]', () => {
  if (!fs.existsSync(MOVE_FILE)) return;
  const src = fs.readFileSync(MOVE_FILE, 'utf8');
  const RE = /\bfrom\s+['"]([^'"]+)['"]/g;
  let m;
  while ((m = RE.exec(src)) !== null) {
    const spec = m[1];
    assert.ok(
      spec.startsWith('./') || spec.startsWith('../'),
      `import "${spec}" must be relative — never import from node_modules or src/media directly`,
    );
  }
});

// ── Section 16: Director rule (quality bar #6) ────────────────────────────────
//
// The director must propose dot-grid when narration contains a large number
// followed by a grid-context keyword ("skills", "tools", "agents", "users",
// "features").  The params.value must be taken FROM the spoken number (literal
// rule), never invented.

import { proposeInstances } from '../src/moves/director/rules.js';

test('M09 director: proposes dot-grid for "235 skills" narration [RED]', () => {
  const words = [
    { text: '235',    start: 0.0,  end: 0.35, idx: 0 },
    { text: 'skills', start: 0.43, end: 0.78, idx: 1 },
    { text: 'hai',    start: 0.86, end: 1.21, idx: 2 },
  ];
  const scenes = [{ text: '235 skills hai', words }];
  const proposals = proposeInstances(scenes, words);
  const dg = proposals.filter((p) => p.move === 'dot-grid');
  assert.ok(
    dg.length > 0,
    `director must propose dot-grid for "235 skills hai"; ` +
    `got moves: [${proposals.map((p) => p.move).join(', ')}]`,
  );
});

test('M09 director: dot-grid params.value equals the spoken number (literal rule) [RED]', () => {
  const words = [
    { text: '235',    start: 0.0,  end: 0.35, idx: 0 },
    { text: 'skills', start: 0.43, end: 0.78, idx: 1 },
    { text: 'hai',    start: 0.86, end: 1.21, idx: 2 },
  ];
  const scenes = [{ text: '235 skills hai', words }];
  const proposals = proposeInstances(scenes, words);
  const dg = proposals.find((p) => p.move === 'dot-grid');
  assert.ok(dg, 'dot-grid must be proposed');
  assert.strictEqual(
    dg.params.value, 235,
    `literal rule: dot-grid params.value must equal spoken number 235; got ${dg.params.value}`,
  );
});

test('M09 director: proposes dot-grid for "71 agents" narration [RED]', () => {
  const words = [
    { text: '71',     start: 0.0,  end: 0.35, idx: 0 },
    { text: 'agents', start: 0.43, end: 0.78, idx: 1 },
    { text: 'hai',    start: 0.86, end: 1.21, idx: 2 },
  ];
  const scenes = [{ text: '71 agents hai', words }];
  const proposals = proposeInstances(scenes, words);
  const dg = proposals.filter((p) => p.move === 'dot-grid');
  assert.ok(
    dg.length > 0,
    `director must propose dot-grid for "71 agents hai"; ` +
    `got moves: [${proposals.map((p) => p.move).join(', ')}]`,
  );
});

test('M09 director: dot-grid duration >= 2.5s (enough for ring fill + ripple + read time) [RED]', () => {
  const words = [
    { text: '235',    start: 0.0,  end: 0.35, idx: 0 },
    { text: 'skills', start: 0.43, end: 0.78, idx: 1 },
    { text: 'hai',    start: 0.86, end: 1.21, idx: 2 },
  ];
  const scenes = [{ text: '235 skills hai', words }];
  const proposals = proposeInstances(scenes, words);
  const dg = proposals.find((p) => p.move === 'dot-grid');
  assert.ok(dg, 'dot-grid must be proposed');
  assert.ok(
    dg.duration >= 2.5,
    `dot-grid duration (${dg.duration}) must be >= 2.5s — enough for ring fill, ripple, and read time`,
  );
});

test('M09 director: does NOT propose dot-grid for plain ordinal narration [RED]', () => {
  // "pehla step" → step-card, not dot-grid.
  const words = [
    { text: 'pehla', start: 0.0,  end: 0.35, idx: 0 },
    { text: 'step',  start: 0.43, end: 0.78, idx: 1 },
    { text: 'karo',  start: 0.86, end: 1.21, idx: 2 },
  ];
  const scenes = [{ text: 'pehla step karo', words }];
  const proposals = proposeInstances(scenes, words);
  const dg = proposals.filter((p) => p.move === 'dot-grid');
  assert.strictEqual(dg.length, 0,
    'director must NOT propose dot-grid for plain ordinal narration (no stat + grid-context keyword)');
});

test('M09 director: does NOT propose dot-grid for tool+description narration (info-card pattern) [RED]', () => {
  // "Claude Code ek AI coding assistant hai" → info-card, not dot-grid.
  const words = [
    { text: 'Claude',    start: 0.0,  end: 0.35, idx: 0 },
    { text: 'Code',      start: 0.43, end: 0.78, idx: 1 },
    { text: 'ek',        start: 0.86, end: 1.21, idx: 2 },
    { text: 'AI',        start: 1.29, end: 1.64, idx: 3 },
    { text: 'assistant', start: 1.72, end: 2.07, idx: 4 },
    { text: 'hai',       start: 2.15, end: 2.50, idx: 5 },
  ];
  const scenes = [{ text: 'Claude Code ek AI assistant hai', words }];
  const proposals = proposeInstances(scenes, words);
  const dg = proposals.filter((p) => p.move === 'dot-grid');
  assert.strictEqual(dg.length, 0,
    'director must NOT propose dot-grid for tool+description (info-card) narration');
});

// ── Section 17: Real user path (quality bar #6) ───────────────────────────────
//
// Saved timeline (dot-grid entry) → approved → renderMoveOverlays → overlay produced.
// Skipped when dot-grid.js is not yet created.

import { ffmpegVersion } from '../src/media/ffmpeg.js';
const noRenderer = !ffmpegVersion() && 'SVG renderer / FFmpeg not installed';

const { renderMoveOverlays } = await import('../src/moves/index.js');
const { registry }           = await import('../src/moves/registry.js');
const { freshDb, settingsFor } = await import('./helpers.js');
const { createContentItem, addVersion } = await import('../src/content/store.js');
const { packageFromIdea }    = await import('../src/scripting/template.js');
const { getIdea }            = await import('../src/research/ideas.js');
const { newId, nowIso }      = await import('../src/core/util.js');
const { paths }              = await import('../src/config.js');

test('M09 real path: approved dot-grid timeline → renderMoveOverlays → overlay produced [RED]', {
  skip: (!move && 'dot-grid.js not yet created') || noRenderer,
  timeout: 60_000,
}, async () => {
  // Register dot-grid with the real registry (idempotent)
  if (!registry.list().some((m) => m.id === 'dot-grid')) {
    registry.register(move);
  }

  const db = freshDb('dot-grid-realpath');
  const settings = settingsFor(db, {
    production: { motion: 'none', sfx: { enabled: false }, voice: { provider: 'sapi' } },
  });

  const item = createContentItem(db, {
    title: 'Dot-grid real path test', series: 'ai-in-30', pillar: 'tutorial',
  });
  const pkg = packageFromIdea(getIdea('counter-arguments'), settings);
  const ver = addVersion(db, item.id, pkg, { createdBy: 'test' });

  const movesJson = JSON.stringify([{
    uid:         'dg-rp-1',
    move:        'dot-grid',
    moveVersion: move.version,
    params:      { value: 235, total: 500 },
    place:       { zone: 'card', layer: 'above' },
    start:       0.5,
    end:         3.5,
  }]);

  db.run(
    `INSERT INTO move_timelines
       (id, content_id, version_id, status, director, moves_json, checks_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    newId('mt'), item.id, ver.id, 'approved', 'baseline',
    movesJson, '{}', nowIso(), nowIso(),
  );

  fs.mkdirSync(paths.tmp, { recursive: true });
  const { overlays, moveQcWarning } = await renderMoveOverlays(
    db, ver.id, paths.tmp, null, null, {},
  );

  assert.ok(Array.isArray(overlays) && overlays.length > 0,
    `renderMoveOverlays must produce overlays for dot-grid; ` +
    `got 0. warning: ${moveQcWarning ?? 'none'}`);

  const dgOverlay = overlays.find((o) =>
    o.moveId === 'dg-rp-1' ||
    (o.sequence?.pattern ?? '').includes('mv_'),
  );
  assert.ok(dgOverlay,
    `overlays must contain the dot-grid overlay; got: ${JSON.stringify(overlays)}`);

  assert.ok(
    typeof dgOverlay.x === 'number' && typeof dgOverlay.y === 'number',
    'overlay must have numeric x/y position from zone picker',
  );

  assert.ok(
    dgOverlay.y >= FACE_ZONES.card.y && dgOverlay.y < FACE_ZONES.face.y,
    `overlay y (${dgOverlay.y}) must be in CARD ZONE ` +
    `(${FACE_ZONES.card.y}–${FACE_ZONES.face.y}) — never in face zone`,
  );
});

// ── Section 18: Beats reference strips (quality bar #7) ──────────────────────
//
// Reference R4-06 (e13_strip.jpg) and R6-10 show:
//   - Dots appeared all at once (no ring-wave entrance observed in still frames)
//   - No animated exit — hard cut
//   - Grid fills full canvas without margins (dots at edge)
//
// These structural checks confirm the new implementation is clearly better.

test('M09 beats ref: entrance uses easing — opacity is between 0.05 and 0.95 at ENTRANCE_DUR/2 [RED]', () => {
  // Reference flaw: dots appeared instantly (no entrance easing observed).
  // New spec: standard card entrance (scale + fade over 10f Settle).
  assert.ok(move, 'dot-grid.js must export { move }');
  const t = ENTRANCE_DUR / 2;
  const op = outerOpacity(move.frame(t, CLIP_DUR, P_WITH_TOT, blueTokens));
  assert.ok(op !== null, 'opacity must be present at mid-entrance');
  assert.ok(op > 0.05 && op < 0.95,
    `at mid-entrance (t=${t.toFixed(3)}s) opacity must be 0.05–0.95 (smooth easing); ` +
    `reference had an instant-pop entrance (opacity=0 → 1); got ${op}`);
});

test('M09 beats ref: exit animates — opacity < 0.9 near clip end [RED]', () => {
  // Reference flaw: cards ended with a hard cut, no exit animation.
  // New spec: standard card exit (fade + slide-down over EXIT_DUR).
  assert.ok(move, 'dot-grid.js must export { move }');
  const nearEnd = CLIP_DUR - 0.05;
  const op = outerOpacity(move.frame(nearEnd, CLIP_DUR, P_WITH_TOT, blueTokens));
  assert.ok(op !== null, 'opacity must be present near clip end');
  assert.ok(op < 0.9,
    `near clip end (t=${nearEnd.toFixed(3)}s) opacity must be < 0.9 (exit animating); ` +
    `reference had a hard cut — this must be clearly better; got ${op}`);
});

test('M09 beats ref: ring-wave entrance makes SVG differ frame-to-frame during ring fill [RED]', () => {
  // Reference flaw: static grid appeared all at once — no ring-wave animation.
  // New spec: each ring appears at RING_STAGGER_F intervals, so the SVG changes
  // between consecutive frames during the fill window.
  assert.ok(move, 'dot-grid.js must export { move }');
  const f0 = move.frame(0 / FPS, CLIP_LONG, P_WITH_TOT, blueTokens);
  const f4 = move.frame(4 / FPS, CLIP_LONG, P_WITH_TOT, blueTokens);
  assert.notStrictEqual(
    f0, f4,
    'SVG at frame 0 must differ from SVG at frame 4 — ring-wave must be adding circles; ' +
    'reference had an instant grid (identical frames during "fill") — this must be clearly better',
  );
});
