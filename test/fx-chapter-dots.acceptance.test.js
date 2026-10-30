// Acceptance tests — M10 chapter-dots (SVG move).
//
// Every test here is RED until src/moves/lib/chapter-dots.js is implemented.
// Tests marked "quality bar" enforce the universal requirements that apply to
// every effect on top of the M10-specific spec.
//
// Run (only this file + existing moves suite + CSP):
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test \
//     --test-concurrency=1 test/moves-*.test.js test/fx-*.test.js \
//     test/csp-no-inline-style.test.js
//
// Spec source:
//   C:/Users/Gaurav/Documents/AI-PopUp-review/178-EFFECTS-CATALOGUE/CATALOGUE.md
//   ### M10 (Top-12 specs) + Master Effect List row M10
//
// Reference strips for M10 chapter-dots in the per-reel event tables:
//   R3-03 "Chapter progress dots" Frame strip: —  (no strip extracted — dots were 4px, invisible)
//   R5-09 "Chapter counter (tiny number)"     Frame strip: —  (same; corner counter at 6-8px)
//   Quality flaw F14: "Progress dots at top are 4-5px on phone — invisible in motion."
//   This implementation must be clearly better: minimum 16px diameter, pill expansion, spark.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');

// ── Shared imports (already exist on feat/motion-language) ────────────────────
const {
  styleTokens, DURATIONS, FACE_ZONES, TYPE_SCALE,
} = await import('../src/moves/shared/motion.js');
const { cardStyle } = await import('../src/media/card-style.js');

const blueTokens = styleTokens(cardStyle('blue'));
const pinkTokens = styleTokens(cardStyle('pink'));
const neoTokens  = styleTokens(cardStyle('neo'));

// ── chapter-dots import  ──────────────────────────────────────────────────────
// RED until chapter-dots.js is created.  Tests below fail with a clear message
// when `move` is null (the try/catch keeps the rest of the suite loading).
let move = null;
try {
  ({ move } = await import('../src/moves/lib/chapter-dots.js'));
} catch { /* chapter-dots.js not yet written */ }

// ── Spec constants (30 fps) ───────────────────────────────────────────────────
const FPS             = 30;
const ENTRANCE_DUR    = DURATIONS.short;          // 8–12f Pop  — active dot pill expansion
const SETTLE_DUR      = DURATIONS.short;          // 8–12f Settle — old dot pill shrink
const ADVANCE_STAGGER = 2 / FPS;                  // 2f:  new dot starts expanding after old starts shrinking
const SPARK_DELAY     = 12 / FPS;                 // 12f: firework fires after last dot expands
const SPARK_FADE      = 8 / FPS;                  // 8f:  firework particles fade out

const DOT_DIAMETER    = 16;                       // px — spec minimum
const DOT_RADIUS      = DOT_DIAMETER / 2;         // 8px
const DOT_GAP         = 12;                       // px gap between dot centres
const PILL_W          = 40;                       // px — active dot pill width
const PILL_H          = DOT_DIAMETER;             // 16px — pill height = dot diameter
const CANVAS_W_5      = 200;                      // px — canvas width for N=5
const CANVAS_H        = 48;                       // px — canvas height

// Dot row width for N dots.
function dotRowWidth(n) {
  return n * DOT_DIAMETER + (n - 1) * DOT_GAP;
}

// ── SVG helpers ───────────────────────────────────────────────────────────────

/** Extract the opacity of the first <g opacity="..."> in the SVG. */
function firstGroupOpacity(svg) {
  const m = svg.match(/<g\s[^>]*opacity="([0-9.]+)"/);
  return m ? parseFloat(m[1]) : null;
}

/** Extract the first translate(X,Y) Y value from the outermost <g> transform. */
function firstGroupTranslateY(svg) {
  const m = svg.match(/<g\s[^>]*transform="translate\([0-9.-]+,([0-9.-]+)\)/);
  return m ? parseFloat(m[1]) : null;
}

/** All numeric `width` attribute values in the SVG. */
function allWidths(svg) {
  return [...svg.matchAll(/\bwidth="([0-9.]+)"/g)].map(m => parseFloat(m[1]));
}

/** All numeric `r` (circle radius) values in the SVG. */
function allRadii(svg) {
  return [...svg.matchAll(/\br="([0-9.]+)"/g)].map(m => parseFloat(m[1]));
}

/** Count <circle> elements. */
function circleCount(svg) {
  return [...svg.matchAll(/<circle\b/g)].length;
}

/** True if SVG contains a pill-shaped element (rect/ellipse/shape with width in [30,55]). */
function hasPillShape(svg) {
  const ws = allWidths(svg).filter(w => w >= 30 && w <= 55);
  const rxDoubled = [...svg.matchAll(/\brx="([0-9.]+)"/g)]
    .map(m => parseFloat(m[1]) * 2)
    .filter(w => w >= 30 && w <= 55);
  return ws.length > 0 || rxDoubled.length > 0;
}

// ── Section 1: Move contract ──────────────────────────────────────────────────

test('M10 move exports id = "chapter-dots"', () => {
  assert.ok(move, 'chapter-dots.js must export { move }');
  assert.strictEqual(move.id, 'chapter-dots');
});

test('M10 move.version is a positive integer', () => {
  assert.ok(move, 'chapter-dots.js must export { move }');
  assert.ok(
    Number.isInteger(move.version) && move.version >= 1,
    `version must be a positive integer; got ${move?.version}`,
  );
});

test('M10 move.defaults has current and total', () => {
  assert.ok(move, 'chapter-dots.js must export { move }');
  assert.ok(Object.hasOwn(move.defaults, 'current'), 'defaults must have current');
  assert.ok(Object.hasOwn(move.defaults, 'total'),   'defaults must have total');
});

test('M10 move exports validate, size, frame, spans as functions', () => {
  assert.ok(move, 'chapter-dots.js must export { move }');
  assert.strictEqual(typeof move.validate, 'function', 'validate must be a function');
  assert.strictEqual(typeof move.size,     'function', 'size must be a function');
  assert.strictEqual(typeof move.frame,    'function', 'frame must be a function');
  assert.strictEqual(typeof move.spans,    'function', 'spans must be a function');
});

// ── Section 2: size() ─────────────────────────────────────────────────────────

test('M10 size({total:5}) returns {w:200, h:48} (spec: 200×48 for 5 dots)', () => {
  assert.ok(move, 'chapter-dots.js must export { move }');
  const sz = move.size({ ...move.defaults, current: 1, total: 5 }, blueTokens);
  assert.strictEqual(sz.w, CANVAS_W_5,
    `size.w for 5 dots must be ${CANVAS_W_5}; got ${sz.w}`);
  assert.strictEqual(sz.h, CANVAS_H,
    `size.h must be ${CANVAS_H}; got ${sz.h}`);
});

test('M10 size({total:3}) returns smaller width than size({total:5}) (scales with N)', () => {
  assert.ok(move, 'chapter-dots.js must export { move }');
  const sz5 = move.size({ ...move.defaults, current: 1, total: 5 }, blueTokens);
  const sz3 = move.size({ ...move.defaults, current: 1, total: 3 }, blueTokens);
  assert.ok(sz3.w < sz5.w,
    `3-dot width (${sz3.w}) must be less than 5-dot width (${sz5.w}) — canvas scales with N`);
});

test('M10 size() neo is 18px wider and taller than blue (quality bar: neo panelPad)', () => {
  assert.ok(move, 'chapter-dots.js must export { move }');
  const blue = move.size({ ...move.defaults, current: 1, total: 5 }, blueTokens);
  const neo  = move.size({ ...move.defaults, current: 1, total: 5 }, neoTokens);
  assert.strictEqual(neo.w, blue.w + 18,
    `neo width must be blue+18; got neo=${neo.w} blue=${blue.w}`);
  assert.strictEqual(neo.h, blue.h + 18,
    `neo height must be blue+18; got neo=${neo.h} blue=${blue.h}`);
});

test('M10 size() null tokens returns base dimensions (backwards compat)', () => {
  assert.ok(move, 'chapter-dots.js must export { move }');
  const base     = move.size({ ...move.defaults, current: 1, total: 5 });
  const withNull = move.size({ ...move.defaults, current: 1, total: 5 }, null);
  assert.strictEqual(withNull.w, base.w);
  assert.strictEqual(withNull.h, base.h);
});

// ── Section 3: frame() — basic contract ──────────────────────────────────────

for (const [name, tokens] of [['blue', blueTokens], ['pink', pinkTokens], ['neo', neoTokens]]) {
  test(`M10 frame() for ${name} tokens: returns SVG string without throwing`, () => {
    assert.ok(move, 'chapter-dots.js must export { move }');
    let f;
    assert.doesNotThrow(() => {
      f = move.frame(0.5, 2.0, { ...move.defaults, current: 2, total: 5 }, tokens);
    });
    assert.ok(typeof f === 'string' && f.startsWith('<svg'),
      `frame() must return an SVG string for ${name}`);
  });
}

test('M10 frame() SVG width/height attributes match size() for blue 5-dot', () => {
  assert.ok(move, 'chapter-dots.js must export { move }');
  const params = { current: 1, total: 5 };
  const { w, h } = move.size(params, blueTokens);
  const f = move.frame(0.5, 2.0, params, blueTokens);
  const wMatch = f.match(/<svg[^>]+width="(\d+)"/);
  const hMatch = f.match(/<svg[^>]+height="(\d+)"/);
  assert.ok(wMatch, 'SVG must have a width attribute');
  assert.ok(hMatch, 'SVG must have a height attribute');
  assert.strictEqual(Number(wMatch[1]), w, `SVG width must match size().w = ${w}`);
  assert.strictEqual(Number(hMatch[1]), h, `SVG height must match size().h = ${h}`);
});

// ── Section 4: Dot geometry (spec: 16px diameter, 12px gap, 40×16 pill) ──────

test('M10 active dot is pill-shaped at mid-hold (spec: pill-expanded to 40×16px)', () => {
  assert.ok(move, 'chapter-dots.js must export { move }');
  const f = move.frame(0.5, 2.0, { current: 2, total: 5 }, blueTokens);
  assert.ok(hasPillShape(f),
    `active dot must be pill-shaped (width/rx×2 in 30–55px) at mid-hold; widths=${allWidths(f).join(', ')}`);
});

test('M10 active dot uses accent colour at mid-hold', () => {
  assert.ok(move, 'chapter-dots.js must export { move }');
  const f = move.frame(0.5, 2.0, { current: 2, total: 5 }, blueTokens);
  assert.ok(f.includes(blueTokens.accent),
    `frame must include blue accent colour ${blueTokens.accent}`);
});

test('M10 inactive dots have fill-opacity 0.4 (spec: 40% opacity ink colour)', () => {
  assert.ok(move, 'chapter-dots.js must export { move }');
  const f = move.frame(0.5, 2.0, { current: 2, total: 5 }, blueTokens);
  const has40 = f.includes('fill-opacity="0.4"')
    || f.includes('fill-opacity=".4"')
    || f.includes('opacity="0.4"');
  assert.ok(has40,
    'inactive dots must have 40% opacity (fill-opacity="0.4" or opacity="0.4")');
});

test('M10 dot circles are >= 16px diameter (spec: must be min 16px; refs had 4px — flaw F14)', () => {
  assert.ok(move, 'chapter-dots.js must export { move }');
  const f = move.frame(0.5, 2.0, { current: 2, total: 5 }, blueTokens);
  const radii = allRadii(f);
  const hasBigEnough = radii.some(r => r >= DOT_RADIUS);
  assert.ok(hasBigEnough,
    `at least one circle must have r >= ${DOT_RADIUS} (diameter >= ${DOT_DIAMETER}px); found r values: [${radii.join(', ')}]`);
});

// ── Section 5: Entrance animation (quality bar: opacity < 0.15 at t=0) ───────

test('M10 at t=0 outer group opacity < 0.15 (quality bar: entrance)', () => {
  assert.ok(move, 'chapter-dots.js must export { move }');
  const f = move.frame(0, 2.0, { current: 1, total: 5 }, blueTokens);
  const op = firstGroupOpacity(f);
  assert.ok(op !== null, 'outer <g> must have an opacity attribute at t=0');
  assert.ok(op < 0.15,
    `opacity at t=0 must be < 0.15 (entrance not yet started); got ${op}`);
});

test('M10 at mid-hold (t=0.5, d=2.0) outer group opacity >= 0.95 (fully visible)', () => {
  assert.ok(move, 'chapter-dots.js must export { move }');
  const f = move.frame(0.5, 2.0, { current: 1, total: 5 }, blueTokens);
  const op = firstGroupOpacity(f);
  assert.ok(op !== null, 'outer <g> must have an opacity attribute');
  assert.ok(op >= 0.95,
    `opacity at mid-hold must be >= 0.95; got ${op}`);
});

test('M10 exit: outer group translateY is larger at clip end than at mid-hold (quality bar: exit animates)', () => {
  assert.ok(move, 'chapter-dots.js must export { move }');
  const d = 2.0;
  const holdY = firstGroupTranslateY(move.frame(d * 0.5, d, { current: 1, total: 5 }, blueTokens));
  const exitY = firstGroupTranslateY(move.frame(d - 0.05, d, { current: 1, total: 5 }, blueTokens));
  assert.ok(holdY !== null && exitY !== null,
    'outer <g> must have a translate transform in both hold and exit frames');
  assert.ok(exitY > holdY + 2,
    `exit translateY (${exitY}) must be > holdY (${holdY}) + 2 — slide-down exit`);
});

// ── Section 6: Active dot pill reaches full width after entrance (spec timing) ─

test('M10 active dot reaches full pill width by t = ENTRANCE_DUR + 0.01 (8f Pop entrance)', () => {
  // Spec: active dot pill-expanded to 40×16px over 8f Pop.
  // At t = ENTRANCE_DUR + 0.01, the expansion must be at or near PILL_W (40px).
  assert.ok(move, 'chapter-dots.js must export { move }');
  const t = ENTRANCE_DUR + 0.01;
  const f = move.frame(t, 2.0, { current: 1, total: 5 }, blueTokens);
  const pillWidths = allWidths(f).filter(w => w >= PILL_W * 0.8 && w <= 55);
  assert.ok(pillWidths.length > 0,
    `active dot must have width near ${PILL_W}px at t=${t.toFixed(3)}; found widths: [${allWidths(f).join(', ')}]`);
});

test('M10 advance: at t = ADVANCE_STAGGER + ENTRANCE_DUR + 0.01 with current=2, pill present at full width', () => {
  // Spec: "new dot expands (8f Pop, starting 2f after previous starts shrinking)"
  // With current=2: dot 1 starts shrinking at t=0, dot 2 starts expanding at t=2/30.
  // At t = 2/30 + ENTRANCE_DUR, dot 2 must be fully expanded.
  assert.ok(move, 'chapter-dots.js must export { move }');
  const t = ADVANCE_STAGGER + ENTRANCE_DUR + 0.01;
  const f = move.frame(t, 2.0, { current: 2, total: 5 }, blueTokens);
  assert.ok(hasPillShape(f),
    `with current=2 at t=${t.toFixed(3)} (after advance complete), pill-shaped dot must be present`);
});

test('M10 advance: previous dot (dot 1) shrinks during advance — width decreases from PILL_W to DOT_DIAMETER', () => {
  // Spec: "previous dot shrinks over 8f Settle easing".
  // At t=0 (advance start): previous dot is at full PILL_W (40px) width.
  // At t = ENTRANCE_DUR/2 (mid-settle): previous dot must be clearly narrower than PILL_W.
  // At t = SETTLE_DUR + 0.01 (settle done): previous dot must be back to DOT_DIAMETER (16px).
  assert.ok(move, 'chapter-dots.js must export { move }');

  // Helper: extract rect widths in [15, 45] that have fill-opacity="0.4" (previous-dot style).
  // Handles any attribute order by parsing each full rect element.
  function prevDotWidths(svg) {
    return [...svg.matchAll(/<rect\b([^/]*)\/>/g)]
      .filter(m => m[1].includes('fill-opacity="0.4"'))
      .map(m => parseFloat(/\bwidth="([0-9.]+)"/.exec(m[1])?.[1] ?? '0'))
      .filter(w => w >= DOT_DIAMETER - 1 && w <= PILL_W + 5);
  }

  // t=0: previous dot must be at PILL_W (not yet shrunk).
  const fStart = move.frame(0, 2.0, { current: 2, total: 5 }, blueTokens);
  const wStart = prevDotWidths(fStart);
  assert.ok(wStart.length >= 1,
    `at t=0 (advance start) must have a fill-opacity=0.4 rect (previous dot) with width in [15,45]`);
  assert.ok(wStart.some(w => w >= PILL_W - 0.5),
    `previous dot at t=0 must have width near ${PILL_W}px; got [${wStart.join(', ')}]`);

  // t = ENTRANCE_DUR / 2 (mid-advance): previous dot must have shrunk below PILL_W.
  const fMid = move.frame(ENTRANCE_DUR / 2, 2.0, { current: 2, total: 5 }, blueTokens);
  const wMid = prevDotWidths(fMid);
  assert.ok(wMid.some(w => w < PILL_W),
    `previous dot at t=ENTRANCE_DUR/2 must be narrower than PILL_W=${PILL_W}; got [${wMid.join(', ')}]`);

  // t = SETTLE_DUR + 0.01 (settle complete): previous dot must be near DOT_DIAMETER.
  const fEnd = move.frame(ENTRANCE_DUR + 0.01, 2.0, { current: 2, total: 5 }, blueTokens);
  const wEnd = prevDotWidths(fEnd);
  // Previous dot is fully settled — it renders as a <circle> (not a rect with fill-opacity).
  // Accept: no fill-opacity=0.4 rect in that range, or rect width ≈ DOT_DIAMETER.
  const settledToCircle = wEnd.length === 0;
  const settledToSmall  = wEnd.some(w => w <= DOT_DIAMETER + 1);
  assert.ok(settledToCircle || settledToSmall,
    `previous dot must be back to DOT_DIAMETER=${DOT_DIAMETER}px after settle; got widths [${wEnd.join(', ')}]`);
});

test('M10 advance: 2f stagger — new dot starts expanding after old starts shrinking', () => {
  // At t=0: new dot (current=2) has not yet started expanding — width must equal DOT_DIAMETER (16px).
  // At t=ADVANCE_STAGGER + ENTRANCE_DUR/2: new dot must be clearly expanding (width > DOT_DIAMETER).
  // Identify the active dot by its accent fill colour; parse attr order-agnostically.
  assert.ok(move, 'chapter-dots.js must export { move }');

  function activeDotWidths(svg, accent) {
    return [...svg.matchAll(/<rect\b([^/]*)\/>/g)]
      .filter(m => m[1].includes(`fill="${accent}"`) && !m[1].includes('fill-opacity'))
      .map(m => parseFloat(/\bwidth="([0-9.]+)"/.exec(m[1])?.[1] ?? '0'))
      .filter(w => w >= DOT_DIAMETER - 1 && w <= PILL_W + 5);
  }

  const ACCENT = blueTokens.accent;

  // t=0: new dot (active, expanding from stagger) must be at DOT_DIAMETER (not yet started).
  const fBefore = move.frame(0, 2.0, { current: 2, total: 5 }, blueTokens);
  const wBefore = activeDotWidths(fBefore, ACCENT);
  assert.ok(wBefore.some(w => w <= DOT_DIAMETER + 1),
    `new dot width at t=0 must be ~DOT_DIAMETER (${DOT_DIAMETER}px) before stagger starts; got [${wBefore.join(', ')}]`);

  // At t = ADVANCE_STAGGER + ENTRANCE_DUR/2 (halfway through new dot expansion):
  // new dot must be clearly wider than DOT_DIAMETER (expanding).
  const fAfter = move.frame(ADVANCE_STAGGER + ENTRANCE_DUR / 2, 2.0, { current: 2, total: 5 }, blueTokens);
  const wAfter = activeDotWidths(fAfter, ACCENT);
  assert.ok(wAfter.some(w => w > DOT_DIAMETER + 2),
    `new dot at t=STAGGER+ENTRANCE/2 must be expanding (width > DOT_DIAMETER=${DOT_DIAMETER}); got [${wAfter.join(', ')}]`);
});

// ── Section 7: Completion firework (spec: 4 particles, 4px circles, 30px out) ─

test('M10 firework: 4 small particle circles present when current=total at t = ENTRANCE_DUR + SPARK_DELAY + 0.01', () => {
  // Spec: "On FINAL dot (chapter N): 12f after it expands, a firework burst:
  //   4 particles (4px circles) shoot outward 30px in 4 directions, fade in 8f."
  // With total=1 (simplest case): dot expands from t=0, fully expanded at t=ENTRANCE_DUR.
  // Firework fires at t = ENTRANCE_DUR + SPARK_DELAY.
  assert.ok(move, 'chapter-dots.js must export { move }');
  const sparkT = ENTRANCE_DUR + SPARK_DELAY + 0.01;
  const f = move.frame(sparkT, 3.0, { current: 1, total: 1 }, blueTokens);
  // Count <circle> elements — dots + 4 particles = at minimum 5 circles (1 dot + 4 particles)
  const totalCircles = circleCount(f);
  // Also count small circles specifically (r <= 4px — particle size spec: 4px = r=2)
  const smallR = allRadii(f).filter(r => r >= 1 && r <= 4);
  assert.ok(totalCircles >= 5 || smallR.length >= 4,
    `firework must produce >= 4 particle circles at t=${sparkT.toFixed(3)};` +
    ` total circles=${totalCircles}, small-r circles=${smallR.length}`);
});

test('M10 firework: 4 particles present with current=total=5 at t = ADVANCE_STAGGER + ENTRANCE_DUR + SPARK_DELAY + 0.01', () => {
  // With current=5 (advance from dot 4→5): dot 5 fully expanded at t = ADVANCE_STAGGER + ENTRANCE_DUR.
  assert.ok(move, 'chapter-dots.js must export { move }');
  const sparkT = ADVANCE_STAGGER + ENTRANCE_DUR + SPARK_DELAY + 0.01;
  const f = move.frame(sparkT, 3.0, { current: 5, total: 5 }, blueTokens);
  const totalCircles = circleCount(f);
  const smallR = allRadii(f).filter(r => r >= 1 && r <= 4);
  assert.ok(totalCircles >= 9 || smallR.length >= 4,
    `firework with current=total=5 must produce >= 4 particles at t=${sparkT.toFixed(3)};` +
    ` total circles=${totalCircles}, small-r circles=${smallR.length}`);
});

test('M10 no firework when current < total', () => {
  // Spec: "when all dots fill" — firework only on the final chapter dot.
  assert.ok(move, 'chapter-dots.js must export { move }');
  const sparkT = ENTRANCE_DUR + SPARK_DELAY + 0.01;
  const f = move.frame(sparkT, 3.0, { current: 2, total: 5 }, blueTokens);
  // For a non-final dot, no extra particle circles should appear.
  // There should be at most total (5) dot circles — no particles.
  const smallR = allRadii(f).filter(r => r >= 1 && r <= 4);
  assert.ok(smallR.length < 4,
    `non-final dot (current=2, total=5) must NOT trigger firework;` +
    ` found ${smallR.length} small-r circles`);
});

test('M10 firework particles have faded by t = ENTRANCE_DUR + SPARK_DELAY + SPARK_FADE + 0.02', () => {
  // Spec: "fade in 8f" — particles should be gone (opacity ~0) after SPARK_FADE has elapsed.
  // We check circle count drops back to the dot count after the fade completes.
  assert.ok(move, 'chapter-dots.js must export { move }');
  const afterFadeT = ENTRANCE_DUR + SPARK_DELAY + SPARK_FADE + 0.02;
  const f = move.frame(afterFadeT, 3.0, { current: 1, total: 1 }, blueTokens);
  // After particle fade, only the 1 dot circle should remain (no extra particles)
  const totalCircles = circleCount(f);
  const smallR = allRadii(f).filter(r => r >= 1 && r <= 4);
  assert.ok(smallR.length < 4,
    `after spark fade (t=${afterFadeT.toFixed(3)}) particles must have faded;` +
    ` total circles=${totalCircles}, small-r=${smallR.length}`);
});

// ── Section 8: validate() ─────────────────────────────────────────────────────

test('M10 validate({current:1, total:5}) returns {ok:true}', () => {
  assert.ok(move, 'chapter-dots.js must export { move }');
  assert.deepStrictEqual(move.validate({ current: 1, total: 5 }), { ok: true });
});

test('M10 validate({current:5, total:5}) returns {ok:true} (final dot is valid)', () => {
  assert.ok(move, 'chapter-dots.js must export { move }');
  const r = move.validate({ current: 5, total: 5 });
  assert.strictEqual(r.ok, true);
});

test('M10 validate({current:6, total:5}) returns {ok:false, reason:string} — current > total', () => {
  assert.ok(move, 'chapter-dots.js must export { move }');
  const r = move.validate({ current: 6, total: 5 });
  assert.strictEqual(r.ok, false, 'current > total must be invalid');
  assert.ok(typeof r.reason === 'string' && r.reason.length > 0, 'reason must be a non-empty string');
});

test('M10 validate({current:0, total:5}) returns {ok:false} — current < 1', () => {
  assert.ok(move, 'chapter-dots.js must export { move }');
  assert.strictEqual(move.validate({ current: 0, total: 5 }).ok, false);
});

test('M10 validate({current:1, total:0}) returns {ok:false} — total < 1', () => {
  assert.ok(move, 'chapter-dots.js must export { move }');
  assert.strictEqual(move.validate({ current: 1, total: 0 }).ok, false);
});

test('M10 validate({}) returns {ok:false} — missing required params', () => {
  assert.ok(move, 'chapter-dots.js must export { move }');
  assert.strictEqual(move.validate({}).ok, false);
});

// ── Section 9: spans() ────────────────────────────────────────────────────────

test('M10 spans(d) returns a non-empty array of [start, end] pairs', () => {
  assert.ok(move, 'chapter-dots.js must export { move }');
  const s = move.spans(2.0, { current: 1, total: 5 });
  assert.ok(Array.isArray(s) && s.length > 0, 'spans() must return a non-empty array');
  for (const span of s) {
    assert.ok(Array.isArray(span) && span.length === 2,
      `each span must be [start, end]; got ${JSON.stringify(span)}`);
    assert.ok(span[0] >= 0,  `span start must be >= 0; got ${span[0]}`);
    assert.ok(span[1] > span[0],
      `span end must be > start; got [${span[0]}, ${span[1]}]`);
  }
});

test('M10 spans() covers entrance animation (first span starts at 0)', () => {
  assert.ok(move, 'chapter-dots.js must export { move }');
  const s = move.spans(2.0, { current: 1, total: 5 });
  assert.strictEqual(s[0][0], 0, 'first span must start at t=0 (entrance)');
});

// ── Section 10: Purity — source file checks ───────────────────────────────────

const MOVE_FILE = path.join(ROOT, 'src/moves/lib/chapter-dots.js');

test('M10 chapter-dots.js exists at src/moves/lib/chapter-dots.js', () => {
  assert.ok(fs.existsSync(MOVE_FILE),
    `chapter-dots.js must exist at ${MOVE_FILE}`);
});

test('M10 chapter-dots.js has no forbidden patterns (Date/Math.random/fetch/@keyframes/animation:/foreignObject)', () => {
  assert.ok(fs.existsSync(MOVE_FILE), 'chapter-dots.js must exist first');
  const raw = fs.readFileSync(MOVE_FILE, 'utf8');
  // Strip single-line comments before checking
  const src = raw.split('\n').map(l => l.replace(/\/\/.*$/, '')).join('\n');
  const FORBIDDEN = [
    { pattern: /\bnew Date\b|\bDate\.now\b|\bDate\.parse\b/, label: 'Date' },
    { pattern: /Math\.random\b/,                              label: 'Math.random' },
    { pattern: /\bfetch\(/,                                   label: 'fetch(' },
    { pattern: /@keyframes/,                                  label: '@keyframes' },
    { pattern: /animation\s*:/,                               label: 'animation:' },
    { pattern: /foreignObject/,                               label: 'foreignObject' },
  ];
  for (const { pattern, label } of FORBIDDEN) {
    assert.doesNotMatch(src, pattern,
      `chapter-dots.js contains forbidden: ${label}`);
  }
});

test('M10 chapter-dots.js all imports are relative (purity: no absolute imports from src/media)', () => {
  assert.ok(fs.existsSync(MOVE_FILE), 'chapter-dots.js must exist first');
  const src = fs.readFileSync(MOVE_FILE, 'utf8');
  const IMPORT_RE = /\bfrom\s+['"]([^'"]+)['"]/g;
  let m;
  while ((m = IMPORT_RE.exec(src)) !== null) {
    const spec = m[1];
    assert.ok(
      spec.startsWith('./') || spec.startsWith('../'),
      `import "${spec}" must be relative — never import from src/media or node_modules directly`,
    );
  }
});

// ── Section 11: FACE_ZONES compliance (quality bar: never cover face zone) ───

test('M10 canvas placed at y=24 stays within caption zone (y=0–160)', () => {
  // Spec: "Position: y=24 (top edge), x-centered at 540"
  // Spec canvas height = 48px → element spans y=24 to y=72 — well within caption zone [0, 160].
  assert.ok(move, 'chapter-dots.js must export { move }');
  const { h } = move.size({ current: 1, total: 5 }, blueTokens);
  const elementBottom = 24 + h;
  assert.ok(
    elementBottom <= FACE_ZONES.caption.y + (FACE_ZONES.card.y - FACE_ZONES.caption.y),
    `chapter-dots at y=24 ends at y=${elementBottom}; must be <= ${FACE_ZONES.card.y} (caption zone end)`,
  );
});

// ── Section 12: Content hugging (quality bar: inner empty area < 45%) ────────

test('M10 dot row fills > 55% of canvas width for N=5 (content hugging)', () => {
  // Dot row for 5 dots: 5×16 + 4×12 = 128px.
  // Canvas 200px → fill ratio = 128/200 = 64% > 55% → empty horizontal area = 36% < 45%.
  assert.ok(move, 'chapter-dots.js must export { move }');
  const { w } = move.size({ current: 1, total: 5 }, blueTokens);
  const rowW = dotRowWidth(5);
  const fillRatio = rowW / w;
  assert.ok(fillRatio > 0.55,
    `dot row (${rowW}px) must fill > 55% of canvas width (${w}px); ratio=${fillRatio.toFixed(2)}`);
});

// ── Section 13: Determinism (quality bar: same params → byte-identical frames) ─

test('M10 frame() is deterministic — same params produce byte-identical SVG', () => {
  assert.ok(move, 'chapter-dots.js must export { move }');
  const params = { current: 3, total: 5 };
  const f1 = move.frame(0.5, 2.0, params, blueTokens);
  const f2 = move.frame(0.5, 2.0, params, blueTokens);
  assert.strictEqual(f1, f2, 'frame() must be byte-identical across two calls with same inputs');
});

test('M10 frame() with firework is deterministic', () => {
  assert.ok(move, 'chapter-dots.js must export { move }');
  const sparkT = ENTRANCE_DUR + SPARK_DELAY + 0.01;
  const f1 = move.frame(sparkT, 3.0, { current: 1, total: 1 }, blueTokens);
  const f2 = move.frame(sparkT, 3.0, { current: 1, total: 1 }, blueTokens);
  assert.strictEqual(f1, f2,
    'frame() including firework particles must be deterministic (no Math.random)');
});

// ── Section 14: Neo card style (quality bar: works in all 3 styles) ──────────

test('M10 neo frame returns SVG without throwing', () => {
  assert.ok(move, 'chapter-dots.js must export { move }');
  let f;
  assert.doesNotThrow(() => {
    f = move.frame(0.5, 2.0, { current: 2, total: 5 }, neoTokens);
  });
  assert.ok(f && f.startsWith('<svg'), 'neo frame must return an SVG string');
});

test('M10 neo frame uses neo accent colour for active dot', () => {
  assert.ok(move, 'chapter-dots.js must export { move }');
  const f = move.frame(0.5, 2.0, { current: 2, total: 5 }, neoTokens);
  assert.ok(f.includes(neoTokens.accent),
    `neo frame must include neo accent ${neoTokens.accent} for the active dot`);
});

// ── Section 15: Real user path test (quality bar item 6) ─────────────────────
//
// Simulates: saved timeline → approved → renderMoveOverlays → overlay in output.
// This test is NOT mocks-only: it calls renderMoveOverlays with a real DB and the
// real chapter-dots move (not a fixture), like the existing moves real-path test.
//
// Skipped when chapter-dots is not yet implemented (to avoid obscuring the reason).
// The PNG rendering step requires the resvg worker (svgToPngAsync).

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

test('M10 real path: approved chapter-dots timeline → renderMoveOverlays → overlay produced', {
  skip: (!move && 'chapter-dots.js not yet created') || noRenderer,
  timeout: 60_000,
}, async () => {
  // Register chapter-dots with the real registry (idempotent)
  if (!registry.list().some(m => m.id === 'chapter-dots')) {
    registry.register(move);
  }

  const db = freshDb('chapter-dots-realpath');
  const settings = settingsFor(db, {
    production: { motion: 'none', sfx: { enabled: false }, voice: { provider: 'sapi' } },
  });

  const item = createContentItem(db, {
    title: 'Chapter dots real path test', series: 'ai-in-30', pillar: 'tutorial',
  });
  const pkg = packageFromIdea(getIdea('counter-arguments'), settings);
  const ver = addVersion(db, item.id, pkg, { createdBy: 'test' });

  // Insert an approved move_timeline with a chapter-dots entry (explicit start/end, no anchor)
  const movesJson = JSON.stringify([{
    uid:         'cd-rp-1',
    move:        'chapter-dots',
    moveVersion: 1,
    params:      { current: 2, total: 5 },
    place:       { zone: 'top', layer: 'above' },
    start:       0.5,
    end:         3.0,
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
    `renderMoveOverlays must produce overlays for chapter-dots;` +
    ` got 0. warning: ${moveQcWarning ?? 'none'}`);

  const cdOverlay = overlays.find(o =>
    o.moveId === 'cd-rp-1' ||
    (o.sequence?.pattern ?? '').includes('mv_')
  );
  assert.ok(cdOverlay,
    `overlays array must contain the chapter-dots overlay; got: ${JSON.stringify(overlays)}`);

  assert.ok(
    typeof cdOverlay.x === 'number' && typeof cdOverlay.y === 'number',
    'overlay must have numeric x/y position from zone picker',
  );

  assert.ok(cdOverlay.y < FACE_ZONES.face.y,
    `overlay y (${cdOverlay.y}) must be above the face zone (${FACE_ZONES.face.y}) — never covers the face`,
  );
});
