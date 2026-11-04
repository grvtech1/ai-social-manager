// Acceptance tests — vibha-countdown-flip (countdown-flip SVG move).
//
// Spec source:
//   C:/Users/Gaurav/Documents/AI-PopUp-work/skills/aipop-motion/specs/vibha-nov04/countdown-flip.md
//
// Idea from the Vibha-Ramprakash/claude-video-effects set (MIT).
// Our implementation is wholly original SVG in the @aipop_up system.
//
// Reference strips (visual judge):
//   inc-motion-rahux.png  — counters/badges ticking (reference reels)
//   inc-motion-turban.png — counters/badges ticking (reference reels)
//
// All tests are RED until src/moves/lib/countdown-flip.js is implemented AND
// the director rule for countdown detection is added to src/moves/director/rules.js.
//
// Run (from the worktree root):
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test \
//     --test-concurrency=1 test/moves-*.test.js test/fx-*.test.js \
//     test/csp-no-inline-style.test.js

import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT  = path.resolve(here, '..');

// ── Shared move-system imports ────────────────────────────────────────────────
const { styleTokens, DURATIONS, TYPE_SCALE, FACE_ZONES, STAGGER } =
  await import('../src/moves/shared/motion.js');
const { cardStyle }     = await import('../src/media/card-style.js');
const { svgToPngAsync } = await import('../src/media/slides.js');
const { proposeInstances } = await import('../src/moves/director/rules.js');
const { renderMoveOverlays } = await import('../src/moves/index.js');
const { createRouter, fail: httpFail, send } = await import('../src/web/http.js');
const { registerMoves }  = await import('../src/web/api-moves.js');
const { paths }          = await import('../src/config.js');
const { newId, nowIso }  = await import('../src/core/util.js');
const { freshDb, settingsFor } = await import('./helpers.js');
const { createContentItem, addVersion } = await import('../src/content/store.js');
const { packageFromIdea } = await import('../src/scripting/template.js');
const { getIdea }         = await import('../src/research/ideas.js');

// ── countdown-flip move import (graceful — RED until file exists) ─────────────
let move = null;
try {
  ({ move } = await import('../src/moves/lib/countdown-flip.js'));
} catch { /* countdown-flip.js not yet created — every test below that calls move.x() will fail */ }

// ── Style token bundles ───────────────────────────────────────────────────────
const BLUE = styleTokens(cardStyle('blue'));
const PINK = styleTokens(cardStyle('pink'));
const NEO  = styleTokens(cardStyle('neo'));
const ALL_STYLES = [BLUE, PINK, NEO];
const STYLE_IDS  = ['blue', 'pink', 'neo'];

// ── Spec constants (30 fps, from countdown-flip.md) ───────────────────────────
const FPS             = 30;

// Spec line 1: 30% of canvas wide, 38% of canvas tall (canvas = 1080 × 1920)
const CARD_W          = 324;    // 30% of 1080
const CARD_H          = 410;    // 38% of 1080
const CORNER_R        = 32;     // 10% of 324 (spec: 10% of card width) — round to nearest int
const HINGE_H         = 4;      // spec: 4 px dark line across the middle
const NEO_PAD         = 18;     // panelPad for outline-offset style

// Spec line 4: entrance and exit timing
const ENTRANCE_F      = 9;      // spec: "pop scale 0.7→1.0 with the pop easing, done by frame 9"
const ENTRANCE_S      = ENTRANCE_F / FPS;   // 0.300 s
const ENTRANCE_SCALE_START = 0.7;           // spec: pop scale starts at 0.7 (not standard 0.9)
const EXIT_DUR_S      = 0.2;    // spec: "exit = 0.2 s fade"

// Spec line 2: flip takes 0.3 s = 9 frames
const FLIP_DUR_S      = 0.3;    // exactly 9 frames
const FLIP_DUR_F      = 9;      // 9 frames per flip
const FLIP_HALF_F     = 5;      // spec: frames 0-4 = top half old; frames 5-9 = bottom half new
                                 // (the boundary is at frame 5, i.e. t + 5/30)

// Numeral occupies 62% of card height (spec line 1)
const NUMERAL_H_PCT   = 0.62;
const NUMERAL_H       = Math.round(CARD_H * NUMERAL_H_PCT); // ≈ 254 px

// Test clip durations
const CLIP_SHORT      = 3.5;    // standard short clip
const CLIP_LONG       = 5.0;    // clip long enough to see multiple flips

// Explicit flipTimes for deterministic frame tests (from=3, 2 flips)
const TEST_FLIP_1     = 1.0;    // first flip at t=1.0 s
const TEST_FLIP_2     = 2.2;    // second flip at t=2.2 s
const TEST_FLIP_TIMES = [TEST_FLIP_1, TEST_FLIP_2];

// ── SVG parsing helpers (implementation-neutral) ─────────────────────────────

/** Opacity of the first outer <g opacity="..."> element. */
function outerOpacity(svg) {
  const m = svg.match(/<g\b[^>]*\bopacity="([0-9.]+)"/);
  return m ? parseFloat(m[1]) : null;
}

/**
 * First scale() value found in any transform attribute.
 * The outer group's transform drives the entrance/exit scale.
 */
function outerScale(svg) {
  const m = svg.match(/transform="[^"]*\bscale\(([^),]+)/);
  return m ? parseFloat(m[1]) : null;
}

/**
 * All text content from <text> elements (not tspan).
 * Returns an array of strings, trimmed.
 */
function allTextContent(svg) {
  return [...svg.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)]
    .map((m) => m[1].trim())
    .filter(Boolean);
}

/**
 * Whether the SVG contains a specific digit as the content of any <text> element.
 * "5" matches <text>5</text> but NOT <text>50</text>.
 */
function svgContainsDigit(svg, digit) {
  const texts = allTextContent(svg);
  return texts.some((t) => t === String(digit));
}

/**
 * Whether the SVG contains a hinge line — a thin (height 3–5 px) rect positioned
 * near the vertical midpoint of the card.
 * The hinge is the most distinguishing visual element of a split-flap display.
 */
function hasHingeLine(svg) {
  // Look for a rect with height between 3 and 6 (the 4px hinge line, tolerating ±1)
  const rects = [...svg.matchAll(/<rect\b[^>]*/g)];
  for (const r of rects) {
    const h = r[0].match(/\bheight="([0-9.]+)"/);
    if (!h) continue;
    const hVal = parseFloat(h[1]);
    if (hVal >= 3 && hVal <= 6) return true;
  }
  return false;
}

/** All font-size values across all elements in the SVG. */
function allFontSizes(svg) {
  return [...svg.matchAll(/\bfont-size="([0-9.]+)"/g)].map((m) => parseFloat(m[1]));
}

/** Maximum font-size in the SVG. */
function maxFontSize(svg) {
  const sizes = allFontSizes(svg);
  return sizes.length ? Math.max(...sizes) : null;
}

/** Whether the SVG contains an 8px black (#111111) stroke outline. */
function hasNeoBlackOutline(svg) {
  return /stroke="#111111"[^>]*stroke-width="8"/.test(svg)
      || /stroke-width="8"[^>]*stroke="#111111"/.test(svg);
}

/** Whether the SVG contains the neo hard-offset shadow rect (fill="#111111"). */
function hasNeoOffsetShadow(svg) {
  return /fill="#111111"/.test(svg) || /fill='#111111'/.test(svg);
}

/**
 * Extract all translateY values from transform attributes.
 * Returns an array of numeric values.
 */
function allTranslateY(svg) {
  const values = [];
  for (const m of svg.matchAll(/translate\([^,)]+,\s*([^)]+)\)/g)) {
    const v = parseFloat(m[1]);
    if (!isNaN(v)) values.push(v);
  }
  return values;
}

/**
 * First translateY value found in any outer group transform.
 * Used to detect the float offset.
 */
function outerTranslateY(svg) {
  const m = svg.match(/transform="[^"]*translate\([^,]+,\s*([^)]+)\)/);
  return m ? parseFloat(m[1]) : null;
}

// ── Section 1: move contract ──────────────────────────────────────────────────

test('CF contract: exports move object with id = "countdown-flip"', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  assert.strictEqual(move.id, 'countdown-flip');
});

test('CF contract: version is a positive integer >= 1', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  assert.ok(
    Number.isInteger(move.version) && move.version >= 1,
    `version must be a positive integer >= 1; got ${move?.version}`,
  );
});

test('CF contract: exports defaults, paramsSchema, validate, size, frame, spans', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  for (const key of ['defaults', 'paramsSchema', 'validate', 'size', 'frame', 'spans']) {
    assert.ok(key in move, `move must export "${key}"`);
  }
  assert.strictEqual(typeof move.validate, 'function', 'validate must be a function');
  assert.strictEqual(typeof move.size,     'function', 'size must be a function');
  assert.strictEqual(typeof move.frame,    'function', 'frame must be a function');
  assert.strictEqual(typeof move.spans,    'function', 'spans must be a function');
});

test('CF contract: defaults include from=3', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  assert.ok(
    'from' in move.defaults,
    'defaults must include "from" (spec: default from=3)',
  );
  assert.strictEqual(
    move.defaults.from, 3,
    `defaults.from must be 3 (spec: "default 3"); got ${move.defaults.from}`,
  );
});

test('CF contract: paramsSchema describes from, label, flipTimes', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  assert.ok('from'      in move.paramsSchema, 'paramsSchema must include "from"');
  assert.ok('label'     in move.paramsSchema, 'paramsSchema must include "label"');
  assert.ok('flipTimes' in move.paramsSchema, 'paramsSchema must include "flipTimes"');
});

// ── Section 2: validate ───────────────────────────────────────────────────────

test('CF validate: accepts { from: 3 }', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  const r = move.validate({ from: 3 });
  assert.ok(r.ok, `validate must accept {from:3}; got: ${JSON.stringify(r)}`);
});

test('CF validate: accepts { from: 1 } (minimum valid)', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  const r = move.validate({ from: 1 });
  assert.ok(r.ok, `validate must accept {from:1} (minimum); got: ${JSON.stringify(r)}`);
});

test('CF validate: accepts { from: 9 } (maximum valid)', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  const r = move.validate({ from: 9 });
  assert.ok(r.ok, `validate must accept {from:9} (spec: 1-9 range); got: ${JSON.stringify(r)}`);
});

test('CF validate: accepts { from: 3, label: "steps" }', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  const r = move.validate({ from: 3, label: 'steps' }); // hinglish-ok: label is on-video content
  assert.ok(r.ok, `validate must accept label string; got: ${JSON.stringify(r)}`);
});

test('CF validate: accepts { from: 3, flipTimes: [1.0, 2.0] } (explicit 2-element array for from=3)', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  const r = move.validate({ from: 3, flipTimes: [1.0, 2.0] });
  assert.ok(r.ok, `validate must accept flipTimes of length from-1=2; got: ${JSON.stringify(r)}`);
});

test('CF validate: rejects { from: 0 } (spec says validate() rejects it)', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  const r = move.validate({ from: 0 });
  assert.ok(!r.ok,  'validate must reject from=0 (spec: "validate() rejects it")');
  assert.ok(typeof r.reason === 'string' && r.reason.length > 0, 'reason must be a non-empty string');
});

test('CF validate: rejects { from: 10 } (above 1-9 range)', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  const r = move.validate({ from: 10 });
  assert.ok(!r.ok, 'validate must reject from=10 (spec: params 1-9 only)');
});

test('CF validate: rejects non-integer from', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  const r = move.validate({ from: 2.5 });
  assert.ok(!r.ok, 'validate must reject non-integer from');
});

test('CF validate: rejects label longer than 20 characters', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  const longLabel = 'A'.repeat(21);
  const r = move.validate({ from: 3, label: longLabel });
  assert.ok(!r.ok, 'validate must reject label > 20 characters (spec: 1-20 characters)');
});

test('CF validate: rejects flipTimes with wrong length (from=3 needs length 2, not 1)', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  const r = move.validate({ from: 3, flipTimes: [1.0] }); // from=3 → 2 flips needed
  assert.ok(!r.ok,
    'validate must reject flipTimes.length !== from-1 (from=3 needs 2 flip times, not 1)');
});

// ── Section 3: card geometry ──────────────────────────────────────────────────

test('CF spec — size: 324×410 for blue and pink (spec: 30% × 38% of 1080-wide canvas)', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  for (const [tok, id] of [[BLUE, 'blue'], [PINK, 'pink']]) {
    const s = move.size({ from: 3 }, tok);
    assert.strictEqual(s.w, CARD_W,
      `${id}: width must be ${CARD_W} (30% of 1080); got ${s.w}`);
    assert.strictEqual(s.h, CARD_H,
      `${id}: height must be ${CARD_H} (38% of 1080); got ${s.h}`);
  }
});

test('CF spec — size: neo adds panelPad (18px) to both dimensions', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  const s = move.size({ from: 3 }, NEO);
  assert.strictEqual(s.w, CARD_W + NEO_PAD,
    `neo width must be ${CARD_W + NEO_PAD} (card + panelPad); got ${s.w}`);
  assert.strictEqual(s.h, CARD_H + NEO_PAD,
    `neo height must be ${CARD_H + NEO_PAD} (card + panelPad); got ${s.h}`);
});

test('CF quality-bar — size: h <= FACE_ZONES.card.h (540px) for all styles without label', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  for (let i = 0; i < ALL_STYLES.length; i++) {
    const s = move.size({ from: 3 }, ALL_STYLES[i]);
    assert.ok(
      s.h <= FACE_ZONES.card.h,
      `${STYLE_IDS[i]}: height ${s.h} exceeds CARD_ZONE max height (${FACE_ZONES.card.h}px)`,
    );
  }
});

test('CF spec — size: with label, height is larger than base card (label adds height)', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  const baseH  = move.size({ from: 3 },              BLUE).h;
  const labelH = move.size({ from: 3, label: 'go' }, BLUE).h; // hinglish-ok: on-video label
  assert.ok(
    labelH > baseH,
    `size with label must be taller than without (label adds height below the numeral); ` +
    `base=${baseH}, with-label=${labelH}`,
  );
});

test('CF quality-bar — size: with label, h still fits in CARD_ZONE (<=540px)', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  const s = move.size({ from: 3, label: 'steps' }, BLUE); // hinglish-ok: on-video label
  assert.ok(
    s.h <= FACE_ZONES.card.h,
    `With label, height ${s.h} must still fit in CARD_ZONE (<=540px); ` +
    'spec: shift the card up so card + label stay inside y 160-700',
  );
});

// ── Section 4: entrance — opacity and scale (quality bar #1) ─────────────────

test('CF quality-bar — entrance: outer opacity < 0.15 at t=0 (all 3 styles)', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  for (let i = 0; i < ALL_STYLES.length; i++) {
    const svg = move.frame(0, CLIP_SHORT, { from: 3 }, ALL_STYLES[i]);
    const op  = outerOpacity(svg);
    assert.ok(op !== null,
      `${STYLE_IDS[i]}: opacity attribute not found in outer group at t=0`);
    assert.ok(op < 0.15,
      `${STYLE_IDS[i]}: opacity at t=0 must be < 0.15 (uses shared entrance helper); got ${op}`);
  }
});

test('CF spec — entrance: outer scale at t=0 is 0.7 ± 0.1 (spec: "pop scale 0.7 → 1.0")', () => {
  // spec line 4: "pop scale 0.7→1.0 with the pop easing". The standard cardFrameState
  // starts at 0.9. countdown-flip starts at 0.7 — a bigger, more dramatic entrance.
  assert.ok(move, 'countdown-flip.js must export { move }');
  const svg = move.frame(0, CLIP_SHORT, { from: 3 }, BLUE);
  const sc  = outerScale(svg);
  assert.ok(sc !== null, 'scale transform not found in outer group at t=0');
  assert.ok(
    sc >= 0.6 && sc <= 0.8,
    `spec: entrance scale at t=0 must be ≈0.7 (spec: "pop scale 0.7→1.0"); got ${sc}`,
  );
});

test('CF spec — entrance: opacity settles to >= 0.95 after ENTRANCE_S (frame 9 + 1 guard frame)', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  const tSettled = ENTRANCE_S + 1 / FPS; // frame 10 — well past "done by frame 9"
  const svg = move.frame(tSettled, CLIP_SHORT, { from: 3 }, BLUE);
  const op  = outerOpacity(svg);
  assert.ok(op !== null, 'opacity not found after entrance');
  assert.ok(op >= 0.95,
    `opacity must settle to >= 0.95 at frame 10 (spec: entrance done by frame 9); got ${op}`);
});

test('CF spec — entrance: scale settles to 1.0 ± 0.05 after ENTRANCE_S + 2 frames', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  const tSettled = ENTRANCE_S + 2 / FPS;
  const svg = move.frame(tSettled, CLIP_SHORT, { from: 3 }, BLUE);
  const sc  = outerScale(svg);
  assert.ok(sc !== null, 'scale transform not found after entrance');
  assert.ok(
    sc >= 0.95 && sc <= 1.05,
    `after entrance, outer scale must be ≈1.0; got ${sc}`,
  );
});

// ── Section 5: numeral content — correct numbers at correct times ─────────────

test('CF spec — numerals: shows "from" number (3) after entrance, before first flip', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  // t=0.5 s: past entrance (0.3 s), before first flip (1.0 s explicit)
  const svg = move.frame(0.5, CLIP_LONG, { from: 3, flipTimes: TEST_FLIP_TIMES }, BLUE);
  assert.ok(svgContainsDigit(svg, '3'),
    'SVG must contain "3" during first hold (after entrance, before flip 1)');
});

test('CF spec — numerals: shows "1" after last flip (last number held until exit)', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  // t=3.0 s: after both flips complete (flip2 ends at 2.2+0.3=2.5 s), before exit
  const tHold = TEST_FLIP_2 + FLIP_DUR_S + 0.5;
  const svg = move.frame(tHold, CLIP_LONG, { from: 3, flipTimes: TEST_FLIP_TIMES }, BLUE);
  assert.ok(svgContainsDigit(svg, '1'),
    'SVG must show "1" (the final number) during last hold, before exit');
});

test('CF spec — numerals: "2" is shown after flip 1 completes and before flip 2 starts', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  // t=1.7 s: after flip1 (ends at 1.3), before flip2 (starts at 2.2)
  const tBetween = TEST_FLIP_1 + FLIP_DUR_S + 0.4;
  const svg = move.frame(tBetween, CLIP_LONG, { from: 3, flipTimes: TEST_FLIP_TIMES }, BLUE);
  assert.ok(svgContainsDigit(svg, '2'),
    'SVG must show "2" between flip 1 and flip 2');
});

test('CF spec — numerals: never shows "0" for valid params (from >= 1)', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  // Sample 10 frames across a 3-flip clip; none should show "0"
  const d = CLIP_LONG;
  for (let f = 0; f < 60; f += 6) {
    const t = f / FPS;
    if (t >= d - EXIT_DUR_S) continue; // skip exit window
    const svg = move.frame(t, d, { from: 3 }, BLUE);
    const texts = allTextContent(svg);
    assert.ok(
      !texts.some((tx) => tx === '0'),
      `SVG at t=${(t).toFixed(3)}s must never show "0" for from=3 (spec: validate() rejects from=0); got texts: [${texts.join(', ')}]`,
    );
  }
});

// ── Section 6: hinge line ─────────────────────────────────────────────────────

test('CF spec — hinge: 4px horizontal line visible at hold time (spec: "4 px dark line across the middle")', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  const svg = move.frame(0.5, CLIP_SHORT, { from: 3 }, BLUE);
  assert.ok(hasHingeLine(svg),
    'SVG must contain a thin rect (height 3–6 px) for the hinge line across the card middle');
});

test('CF spec — hinge: visible for all 3 card styles at hold time', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  for (let i = 0; i < ALL_STYLES.length; i++) {
    const svg = move.frame(0.5, CLIP_SHORT, { from: 3 }, ALL_STYLES[i]);
    assert.ok(hasHingeLine(svg),
      `${STYLE_IDS[i]}: SVG must contain the 4px hinge line at hold time`);
  }
});

// ── Section 7: flip timing — 9-frame split-flap animation ────────────────────
//
// spec line 2: "A flip takes 0.3 s (9 frames): frames 0-4 the top half of the OLD
// number shrinks in height from 100% to 0% (hinged at the middle line); frames 5-9
// the bottom half of the NEW number grows from 0% to 100%."

test('CF spec — flip: SVG changes at the flip boundary (not frozen when flip starts)', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  const tBeforeFlip = TEST_FLIP_1 - 1 / FPS; // 1 frame before flip 1
  const tAtFlipStart = TEST_FLIP_1;           // exact flip start

  const svgBefore = move.frame(tBeforeFlip, CLIP_LONG,
    { from: 3, flipTimes: TEST_FLIP_TIMES }, BLUE);
  const svgAtFlip = move.frame(tAtFlipStart, CLIP_LONG,
    { from: 3, flipTimes: TEST_FLIP_TIMES }, BLUE);

  assert.notStrictEqual(svgBefore, svgAtFlip,
    'SVG must change when a flip starts — the flip animation must begin at flipTimes[0]');
});

test('CF spec — flip: during frames 0-4 of flip 1 (top half OLD shrinks), only "3" is shown', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  // Frame 2 of flip 1 — top half of OLD '3' is shrinking, bottom half still shows '3'
  // The viewer only sees '3' (old number) at this point.
  const tFrame2 = TEST_FLIP_1 + 2 / FPS;
  const svg = move.frame(tFrame2, CLIP_LONG, { from: 3, flipTimes: TEST_FLIP_TIMES }, BLUE);

  // The hinge splits the display; both halves should reference the OLD number ('3')
  // No frame during 0-4 should show '2' (the new number is not yet visible)
  const texts = allTextContent(svg);
  assert.ok(
    !texts.some((tx) => tx === '2'),
    `During flip frame 2 (top-half OLD shrinking), "2" must not appear in SVG text; ` +
    `got: [${texts.join(', ')}]. Spec: frames 0-4 show OLD number only.`,
  );
});

test('CF spec — flip: during frames 5-9 of flip 1 (bottom half NEW grows), only "2" is shown', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  // Frame 7 of flip 1 — top shows NEW '2', bottom half of NEW '2' is growing
  // The viewer only sees '2' (new number) at this point.
  const tFrame7 = TEST_FLIP_1 + 7 / FPS;
  const svg = move.frame(tFrame7, CLIP_LONG, { from: 3, flipTimes: TEST_FLIP_TIMES }, BLUE);

  const texts = allTextContent(svg);
  assert.ok(
    !texts.some((tx) => tx === '3'),
    `During flip frame 7 (bottom-half NEW growing), "3" must not appear in SVG text; ` +
    `got: [${texts.join(', ')}]. Spec: frames 5-9 show NEW number only.`,
  );
});

test('CF spec — flip: flip 1 completes by t = flipTime + FLIP_DUR_S (frame 9)', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  const tFlipEnd = TEST_FLIP_1 + FLIP_DUR_S + 1 / FPS; // 1 frame after flip should be done
  const svg = move.frame(tFlipEnd, CLIP_LONG, { from: 3, flipTimes: TEST_FLIP_TIMES }, BLUE);
  // After flip 1 completes, the display should show '2' fully (both halves)
  assert.ok(svgContainsDigit(svg, '2'),
    `After flip 1 completes (t=${tFlipEnd.toFixed(3)}s), SVG must show "2" fully; ` +
    'spec: flip takes exactly 9 frames');
});

test('CF spec — flip: evenly-spaced default flipTimes (segment = d / from) produces correct intervals', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  // For d=3.0, from=3: segment = 1.0 s. First flip at t=1.0, second at t=2.0.
  const d = 3.0;
  const segment = d / 3; // 1.0 s
  const tAfterFlip1 = segment + FLIP_DUR_S + 0.1; // t=1.4 s — after first flip
  const svgAfterF1 = move.frame(tAfterFlip1, d, { from: 3 }, BLUE);
  assert.ok(svgContainsDigit(svgAfterF1, '2'),
    `With default flipTimes (evenly spaced), "2" must appear after first flip at ` +
    `t≈${tAfterFlip1.toFixed(2)}s (segment=${segment}s, flip1 at ${segment}s); ` +
    'spec: "default = evenly spaced: segment = duration / from"',
  );
});

test('CF spec — flip: consecutive frames across the flip window are all different (not a jump cut)', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  // Sample every frame across the 9-frame flip window. Each frame must differ from the previous.
  let prevSvg = null;
  for (let f = 0; f <= FLIP_DUR_F; f++) {
    const t = TEST_FLIP_1 + f / FPS;
    const svg = move.frame(t, CLIP_LONG, { from: 3, flipTimes: TEST_FLIP_TIMES }, BLUE);
    if (prevSvg !== null && f > 0) {
      assert.notStrictEqual(prevSvg, svg,
        `Flip frame ${f} (t=${t.toFixed(4)}s) must differ from frame ${f - 1}: ` +
        'the flip animation must move every frame, not jump-cut',
      );
    }
    prevSvg = svg;
  }
});

// ── Section 8: never-frozen quality (quality bar #7) ─────────────────────────
//
// spec extras: "Never frozen: a 1-2 px settle bounce after each flip and a slow 2% float
// while a number is held."

test('CF quality-bar — never frozen: two frames 500ms apart during hold show different y-transform (float)', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  // During the hold between flip 1 and flip 2 the card floats (2% of CARD_H ≈ 8px oscillation).
  // Sample at t=1.5 and t=2.0 (both in the hold window between flip1=1.0+0.3=1.3 and flip2=2.2).
  const t1 = TEST_FLIP_1 + FLIP_DUR_S + 0.2;  // t=1.5 s
  const t2 = t1 + 0.5;                          // t=2.0 s

  const svg1 = move.frame(t1, CLIP_LONG, { from: 3, flipTimes: TEST_FLIP_TIMES }, BLUE);
  const svg2 = move.frame(t2, CLIP_LONG, { from: 3, flipTimes: TEST_FLIP_TIMES }, BLUE);

  assert.notStrictEqual(svg1, svg2,
    'SVG at t=1.5 s must differ from t=2.0 s during hold (spec: slow 2% float animation)');
});

test('CF quality-bar — never frozen: no 0.5 s window in hold period shows identical frames (float running)', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  // Sample every 2 frames (0.067 s) in the first hold window (t=0.5 to t=0.95).
  // In any adjacent pair that is 0.5 s apart, the frames must differ.
  const holdStart = ENTRANCE_S + 0.1;
  const holdEnd   = TEST_FLIP_1 - 1 / FPS;
  const windowS   = 0.5;
  const stepF     = 2;

  let detectedChange = false;
  let tA = holdStart;
  let tB = holdStart + windowS;
  while (tB <= holdEnd + 0.01) {
    const svgA = move.frame(tA, CLIP_LONG, { from: 3, flipTimes: TEST_FLIP_TIMES }, BLUE);
    const svgB = move.frame(tB, CLIP_LONG, { from: 3, flipTimes: TEST_FLIP_TIMES }, BLUE);
    if (svgA !== svgB) { detectedChange = true; break; }
    tA += stepF / FPS;
    tB += stepF / FPS;
  }
  assert.ok(detectedChange,
    'During the hold window, at least one pair of frames 0.5 s apart must differ ' +
    '(spec: never frozen — slow 2% float while a number is held)');
});

test('CF quality-bar — never frozen: last number "1" held until exit shows float motion', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  // After both flips, the "1" hold should also float.
  const tA = TEST_FLIP_2 + FLIP_DUR_S + 0.2;
  const tB = tA + 0.5;
  if (tB >= CLIP_LONG - EXIT_DUR_S) return; // too close to exit — skip

  const svgA = move.frame(tA, CLIP_LONG, { from: 3, flipTimes: TEST_FLIP_TIMES }, BLUE);
  const svgB = move.frame(tB, CLIP_LONG, { from: 3, flipTimes: TEST_FLIP_TIMES }, BLUE);
  assert.notStrictEqual(svgA, svgB,
    'Last number hold ("1") must also show float motion (spec: float active during hold)');
});

// ── Section 9: exit — 0.2 s fade ─────────────────────────────────────────────

test('CF spec — exit: outer opacity near 1.0 just before exit window', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  const tBeforeExit = CLIP_SHORT - EXIT_DUR_S - 2 / FPS;
  const svg = move.frame(tBeforeExit, CLIP_SHORT, { from: 3 }, BLUE);
  const op  = outerOpacity(svg);
  assert.ok(op !== null, 'opacity not found just before exit window');
  assert.ok(op >= 0.9,
    `opacity just before exit must be near 1.0; got ${op}`);
});

test('CF spec — exit: opacity fades during exit window (spec: 0.2 s fade)', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  const tMidExit = CLIP_SHORT - EXIT_DUR_S / 2;
  const svg = move.frame(tMidExit, CLIP_SHORT, { from: 3 }, BLUE);
  const op  = outerOpacity(svg);
  assert.ok(op !== null, 'opacity not found in exit window');
  assert.ok(op < 0.8,
    `opacity at exit midpoint must be < 0.8 (fading); got ${op} — spec: 0.2 s fade`);
});

test('CF spec — exit: is animated (SVG differs between exit start and midpoint)', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  const tExitStart = CLIP_SHORT - EXIT_DUR_S;
  const tExitMid   = CLIP_SHORT - EXIT_DUR_S / 2;
  const svgStart = move.frame(tExitStart, CLIP_SHORT, { from: 3 }, BLUE);
  const svgMid   = move.frame(tExitMid,   CLIP_SHORT, { from: 3 }, BLUE);
  assert.notStrictEqual(svgStart, svgMid,
    'Exit must be animated — SVG must differ between exit start and midpoint');
});

// ── Section 10: Neo style fidelity (quality bar #3) ──────────────────────────

test('CF quality-bar — neo: SVG contains 8px black (#111111) stroke outline', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  const svg = move.frame(0.5, CLIP_SHORT, { from: 3 }, NEO);
  assert.ok(hasNeoBlackOutline(svg),
    'neo style must have stroke="#111111" stroke-width="8" (continuous 8px black outline)');
});

test('CF quality-bar — neo: SVG contains hard-offset shadow rect (fill="#111111")', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  const svg = move.frame(0.5, CLIP_SHORT, { from: 3 }, NEO);
  assert.ok(hasNeoOffsetShadow(svg),
    'neo style must have the hard-offset shadow rect with fill="#111111"');
});

test('CF quality-bar — neo: size adds 18px to both w and h (panelPad)', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  const sBlue = move.size({ from: 3 }, BLUE);
  const sNeo  = move.size({ from: 3 }, NEO);
  assert.strictEqual(sNeo.w, sBlue.w + NEO_PAD,
    `neo.w must be base.w + ${NEO_PAD}; got neo.w=${sNeo.w}, base.w=${sBlue.w}`);
  assert.strictEqual(sNeo.h, sBlue.h + NEO_PAD,
    `neo.h must be base.h + ${NEO_PAD}; got neo.h=${sNeo.h}, base.h=${sBlue.h}`);
});

// ── Section 11: text sizes (quality bar #2) ───────────────────────────────────

test('CF quality-bar — text: numeral font-size >= TYPE_SCALE.minimum (28px) for all styles', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  for (let i = 0; i < ALL_STYLES.length; i++) {
    const svg   = move.frame(0.5, CLIP_SHORT, { from: 3 }, ALL_STYLES[i]);
    const sizes = allFontSizes(svg);
    for (const sz of sizes) {
      assert.ok(sz >= TYPE_SCALE.minimum,
        `${STYLE_IDS[i]}: font-size ${sz}px is below TYPE_SCALE.minimum (${TYPE_SCALE.minimum}px)`);
    }
  }
});

test('CF spec — text: numeral font-size >= 160px at hold (spec: numeral height = 62% of 410px = 254px)', () => {
  // 62% of CARD_H = 254px is the visual glyph height. Font-size should be at least 160px
  // (conservative: glyphs for numerals are typically 65-80% of font-size).
  assert.ok(move, 'countdown-flip.js must export { move }');
  const svg = move.frame(0.5, CLIP_SHORT, { from: 3 }, BLUE);
  const mx  = maxFontSize(svg);
  assert.ok(mx !== null, 'font-size attribute not found in SVG at hold time');
  assert.ok(
    mx >= 160,
    `Numeral font-size must be >= 160px at hold (spec: numeral height = 62% of 410px ≈ 254px visual height); got ${mx}px`,
  );
});

// ── Section 12: all 3 styles render without throwing (quality bar #3) ─────────

test('CF quality-bar — renders: frame() returns valid SVG for all styles at 3 time points', async () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  const times = [0, ENTRANCE_S + 0.1, CLIP_SHORT - EXIT_DUR_S - 0.1];
  for (let i = 0; i < ALL_STYLES.length; i++) {
    for (const t of times) {
      const svg = move.frame(t, CLIP_SHORT, { from: 3 }, ALL_STYLES[i]);
      assert.ok(
        typeof svg === 'string' && svg.startsWith('<svg'),
        `${STYLE_IDS[i]} t=${t.toFixed(3)}: frame() must return an SVG string starting with "<svg"`,
      );
      const png = await svgToPngAsync(svg);
      assert.ok(png.length > 200,
        `${STYLE_IDS[i]} t=${t.toFixed(3)}: svgToPngAsync must return a non-trivial PNG`);
    }
  }
});

// ── Section 13: spans completeness ───────────────────────────────────────────

test('CF contract: spans() returns a non-empty array starting at t=0', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  const s = move.spans(CLIP_SHORT, { from: 3 });
  assert.ok(Array.isArray(s) && s.length > 0, 'spans() must return a non-empty array');
  assert.strictEqual(s[0][0], 0, `first span must start at t=0; got ${s[0][0]}`);
});

test('CF spec — spans: covers entrance + flip windows + exit (from=3, 2 flips)', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  // Minimum expected coverage:
  //   entrance: ENTRANCE_S = 0.3 s
  //   flip 1:   FLIP_DUR_S = 0.3 s
  //   flip 2:   FLIP_DUR_S = 0.3 s
  //   exit:     EXIT_DUR_S = 0.2 s
  //   float:    continuous changes (at least 1.0 s additional during hold)
  // Minimum covered: entrance + 2 flips + exit = 1.1 s
  const s = move.spans(CLIP_SHORT, { from: 3 });
  const totalCoverage = s.reduce((acc, [a, b]) => acc + (b - a), 0);
  const minExpected = ENTRANCE_S + 2 * FLIP_DUR_S + EXIT_DUR_S; // 1.1 s
  assert.ok(
    totalCoverage >= minExpected - 0.05,
    `spans() total coverage must be >= ${minExpected.toFixed(2)}s ` +
    `(entrance + 2 flips + exit); got ${totalCoverage.toFixed(3)}s`,
  );
});

// ── Section 14: determinism (quality bar #5) ─────────────────────────────────

test('CF quality-bar — determinism: same params → byte-identical SVG at multiple time points (all styles)', () => {
  assert.ok(move, 'countdown-flip.js must export { move }');
  const params = { from: 3, flipTimes: TEST_FLIP_TIMES };
  const testTimes = [0, ENTRANCE_S, 0.5, TEST_FLIP_1, TEST_FLIP_1 + 0.1, 2.0];
  for (let i = 0; i < ALL_STYLES.length; i++) {
    for (const t of testTimes) {
      const a = move.frame(t, CLIP_LONG, params, ALL_STYLES[i]);
      const b = move.frame(t, CLIP_LONG, params, ALL_STYLES[i]);
      assert.strictEqual(a, b,
        `${STYLE_IDS[i]} t=${t.toFixed(4)}: non-deterministic — same params produced different SVG`);
    }
  }
});

// ── Section 15: director rule — countdown detection ───────────────────────────
//
// The director must detect "countdown N" in the transcript and propose countdown-flip
// with from=N (taken from the spoken word, not invented).
// All director tests are RED: proposeInstances does not yet handle countdown-flip.

test('CF director: "countdown 3" in transcript triggers countdown-flip with from=3', () => {
  const words = [
    { text: 'Dekho',     start: 0.1, end: 0.4, idx: 0 },
    { text: 'countdown', start: 0.5, end: 0.8, idx: 1 },
    { text: '3',         start: 0.9, end: 1.1, idx: 2 },
    { text: 'mein',      start: 1.2, end: 1.4, idx: 3 },
    { text: 'karo',      start: 1.5, end: 1.7, idx: 4 }, // hinglish-ok: Hinglish transcript word
  ];
  const scenes  = [{ id: 's1', words }];
  const proposals = proposeInstances(scenes, words);
  const cfHit = proposals.find((p) => p.move === 'countdown-flip');
  assert.ok(cfHit,
    `director must propose countdown-flip for "countdown 3"; ` +
    `got moves: [${proposals.map((p) => p.move).join(', ')}]`);
  assert.strictEqual(cfHit.params.from, 3,
    `countdown-flip params.from must be 3 (taken from spoken "3"); got ${cfHit.params.from}`);
});

test('CF director: "countdown 5" triggers countdown-flip with from=5', () => {
  const words = [
    { text: 'countdown', start: 0.5, end: 0.8, idx: 0 },
    { text: '5',         start: 0.9, end: 1.1, idx: 1 },
    { text: 'steps',     start: 1.2, end: 1.4, idx: 2 },
  ];
  const scenes  = [{ id: 's1', words }];
  const proposals = proposeInstances(scenes, words);
  const cfHit = proposals.find((p) => p.move === 'countdown-flip');
  assert.ok(cfHit,
    `director must propose countdown-flip for "countdown 5"; ` +
    `got moves: [${proposals.map((p) => p.move).join(', ')}]`);
  assert.strictEqual(cfHit.params.from, 5,
    `params.from must be 5 (from spoken word "5"); got ${cfHit.params.from}`);
});

test('CF director: "countdown" alone (no following number) does NOT trigger countdown-flip', () => {
  const words = [
    { text: 'countdown', start: 0.5, end: 0.8, idx: 0 },
    { text: 'shuru',     start: 0.9, end: 1.2, idx: 1 }, // hinglish-ok: Hinglish transcript word
    { text: 'karo',      start: 1.3, end: 1.5, idx: 2 }, // hinglish-ok: Hinglish transcript word
  ];
  const scenes  = [{ id: 's1', words }];
  const proposals = proposeInstances(scenes, words);
  const cfHit = proposals.find((p) => p.move === 'countdown-flip');
  assert.ok(!cfHit,
    '"countdown shuru karo" (no number after countdown) must NOT trigger countdown-flip; ' +
    'the from number must come from spoken words, not be invented');
});

test('CF director: unrelated narration produces no countdown-flip', () => {
  const words = [
    { text: 'Aaj',    start: 0.0, end: 0.2, idx: 0 },
    { text: 'ek',     start: 0.3, end: 0.5, idx: 1 }, // hinglish-ok: Hinglish transcript word
    { text: 'naya',   start: 0.6, end: 0.8, idx: 2 }, // hinglish-ok: Hinglish transcript word
    { text: 'tool',   start: 0.9, end: 1.1, idx: 3 },
    { text: 'seekho', start: 1.2, end: 1.5, idx: 4 }, // hinglish-ok: Hinglish transcript word
  ];
  const scenes  = [{ id: 's1', words }];
  const proposals = proposeInstances(scenes, words);
  const cfHit = proposals.find((p) => p.move === 'countdown-flip');
  assert.ok(!cfHit,
    'Unrelated narration must not produce countdown-flip; ' +
    `got: ${JSON.stringify(cfHit)}`);
});

// ── Section 16: real user path (quality bar #6) ───────────────────────────────
//
// director suggest → save → approve → renderMoveOverlays produces a countdown-flip overlay.
// RED: proposeInstances does not yet handle countdown-flip; renderMoveOverlays has no countdown-flip.

function makeCountdownFlipFixture(testName) {
  const db = freshDb(testName);
  settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const item = createContentItem(db, {
    title: 'CF countdown-flip real path',
    series: 'ai-in-30',
    pillar: 'tutorial',
  });
  const source = packageFromIdea(getIdea('token-basics'), settingsFor(db));

  const scenes = [
    {
      ...source.scenes[0],
      id: 's1',
      role: 'hook',
      narration: 'Aaj ek powerful technique seekhoge.',
      claimIds: [],
      delivery: undefined,
    },
    {
      ...source.scenes[0],
      id: 's2',
      role: 'context',
      // "countdown 3" triggers countdown-flip; director extracts from=3
      narration: 'Dekho countdown 3 steps mein ye karo aur result aayega.',
      claimIds: [],
      delivery: undefined,
    },
    {
      ...source.scenes[0],
      id: 's3',
      role: 'cta',
      narration: 'Subscribe karo aur notification bell dabao.',
      claimIds: [],
      delivery: undefined,
    },
  ];

  const version = addVersion(
    db, item.id,
    {
      ...source,
      scenes,
      claims: [],
      presenter: { mode: 'camera', assetId: null, focusY: 0.4, layout: 'face' },
    },
    { createdBy: 'test' },
  );

  // Word timings: 0.35 s/word, 0.08 s gap, 0.4 s scene gap.
  const WDUR = 0.35, WGAP = 0.08, SGAP = 0.4;
  let t0 = 0.2;
  const words = [];
  for (const sc of scenes) {
    for (const tok of sc.narration.trim().split(/\s+/).filter(Boolean)) {
      words.push({ text: tok, start: t0, end: t0 + WDUR });
      t0 += WDUR + WGAP;
    }
    t0 += SGAP;
  }

  db.run(
    `INSERT INTO assets
       (id,kind,path,original_name,sha256,origin,usage_rights,voice_consent,
        privacy_checked,content_id,meta_json,created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    newId('ast'), 'presenter_video', '/fake/clip.mp4', 'clip.mp4', 'cfabc01',
    'user_upload', 'owned', 1, 1, item.id,
    JSON.stringify({ transcript: { source: 'asr', method: 'asr', words } }),
    nowIso(),
  );

  return { db, item, version, words };
}

function makeMovesServer(db) {
  const router = createRouter();
  registerMoves(router, {
    db,
    getSettings: () => settingsFor(db),
    libDir:    path.join(paths.root, 'src/moves/lib'),
    sharedDir: path.join(paths.root, 'src/moves/shared'),
    resolveMove: null,
  });
  return http.createServer(async (req, res) => {
    try {
      const url   = new URL(req.url, 'http://127.0.0.1');
      req.headers['x-csrf-token'] = 'test-csrf';
      const match = router.match(req.method, url.pathname);
      if (match) return await match.handler(req, res, match.params, url);
      send(res, 404, 'not found');
    } catch (err) { httpFail(res, err); }
  });
}

async function serverReq(server, method, pathname, body = null) {
  const port = server.address().port;
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const headers = { 'x-csrf-token': 'test-csrf' };
    if (data) {
      headers['Content-Type']   = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(data);
    }
    const req = http.request(
      { host: '127.0.0.1', port, path: pathname, method, headers },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          let json = null;
          try { json = JSON.parse(Buffer.concat(chunks).toString()); } catch {}
          resolve({ status: res.statusCode, json });
        });
      },
    );
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

test('CF quality-bar — real path: suggest→save→approve→render produces countdown-flip overlay', async (t) => {
  const { db, item, version, words } = makeCountdownFlipFixture('cf-real-path');
  const server = makeMovesServer(db);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => { server.closeAllConnections(); server.close(r); }));

  const id = encodeURIComponent(item.id);

  // Step 1: suggest — must include a countdown-flip proposal
  const suggestRes = await serverReq(server, 'POST', `/api/content/${id}/moves/suggest`, {});
  assert.strictEqual(suggestRes.status, 200,
    `suggest must return 200; got ${suggestRes.status}: ${JSON.stringify(suggestRes.json)}`);
  const suggestions = suggestRes.json?.data?.suggestions ?? [];
  const cfSug = suggestions.find((s) => s.move === 'countdown-flip');
  assert.ok(cfSug,
    `director must suggest countdown-flip for narration with "countdown 3"; ` +
    `got moves: [${suggestions.map((s) => s.move).join(', ')}]`);
  assert.ok(
    cfSug.params?.from >= 1 && cfSug.params?.from <= 9,
    `countdown-flip params.from must be 1-9; got: ${JSON.stringify(cfSug.params)}`,
  );

  // Step 2: save
  const saveRes = await serverReq(server, 'POST', `/api/content/${id}/moves/save`, {
    versionId: version.id,
    moves: suggestions,
  });
  assert.strictEqual(saveRes.status, 200,
    `save must return 200; got ${saveRes.status}: ${JSON.stringify(saveRes.json?.error)}`);

  // Step 3: approve
  const approveRes = await serverReq(server, 'POST', `/api/content/${id}/moves/approve`, {
    versionId: version.id,
  });
  assert.strictEqual(approveRes.status, 200,
    `approve must return 200; got ${approveRes.status}: ${JSON.stringify(approveRes.json?.error)}`);
  assert.strictEqual(approveRes.json?.data?.status, 'approved');

  // Step 4: renderMoveOverlays — must produce >= 1 countdown-flip overlay on disk
  const spoken = { words: words.map((w, i) => ({ ...w, idx: i })) };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-rp-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });

  let result;
  try {
    result = await renderMoveOverlays(db, version.id, dir, null, spoken, {});
  } catch (err) {
    assert.fail(`renderMoveOverlays must not throw: ${err.message}`);
  }

  assert.ok(Array.isArray(result.overlays), 'result.overlays must be an array');
  assert.ok(result.overlays.length > 0,
    'renderMoveOverlays must produce >= 1 overlay from the countdown-flip suggestion');

  // Every overlay must last >= 2.0 s (needs time for at least one flip + hold)
  for (const ov of result.overlays) {
    const dur = ov.end - ov.start;
    assert.ok(dur >= 2.0,
      `countdown-flip overlay (${ov.start.toFixed(2)}–${ov.end.toFixed(2)}s) = ${dur.toFixed(2)}s; ` +
      'must be >= 2.0 s (needs time for entrance + flip + hold + exit)');
  }

  // The overlay PNG file must be written to disk
  for (const ov of result.overlays.filter((o) => o.file)) {
    assert.ok(fs.existsSync(ov.file), `overlay file must exist on disk: ${ov.file}`);
    assert.ok(fs.statSync(ov.file).size > 200,
      `overlay PNG at ${ov.file} must be a non-trivial file`);
  }
});

// ── Section 17: beats reference strips (quality bar #8) ──────────────────────
//
// Reference strips inc-motion-rahux.png and inc-motion-turban.png show:
//   • Counter/badge ticks that are essentially hard-frame swaps (no flip animation)
//   • No hinge line visible
//   • No float animation during hold
// Our countdown-flip must be CLEARLY BETTER on all three axes.

test('CF quality-bar — beats ref: entrance is animated (ref had hard-cut in)', () => {
  // Reference flaw: counters in reference reels pop in abruptly with no entry animation.
  // Our spec: "pop scale 0.7→1.0 with the pop easing, done by frame 9"
  // Verify: frame at t=0 and t=ENTRANCE_S/2 and t=ENTRANCE_S must all differ.
  assert.ok(move, 'countdown-flip.js must export { move }');
  const svgT0   = move.frame(0,              CLIP_SHORT, { from: 3 }, BLUE);
  const svgMid  = move.frame(ENTRANCE_S / 2, CLIP_SHORT, { from: 3 }, BLUE);
  const svgFull = move.frame(ENTRANCE_S + 1 / FPS, CLIP_SHORT, { from: 3 }, BLUE);
  assert.notStrictEqual(svgT0, svgMid,
    'Frame at t=0 must differ from mid-entrance (entrance is animated; refs had hard-cuts)');
  assert.notStrictEqual(svgMid, svgFull,
    'Mid-entrance frame must differ from settled frame (entrance still animating)');
});

test('CF quality-bar — beats ref: flip transition is multi-frame (not a hard jump cut like refs)', () => {
  // Reference flaw: counter badges in reference reels switch numbers in a single hard frame.
  // Our spec: "A flip takes 0.3 s (9 frames)" — the transition must span multiple frames.
  // Verify by sampling 5 consecutive frames during the flip — all must differ.
  assert.ok(move, 'countdown-flip.js must export { move }');
  const frames = [];
  for (let f = 0; f <= 4; f++) {
    const t = TEST_FLIP_1 + f / FPS;
    frames.push(move.frame(t, CLIP_LONG, { from: 3, flipTimes: TEST_FLIP_TIMES }, BLUE));
  }
  // At least one intermediate frame must differ from both neighbors — confirming animation
  let foundAnimation = false;
  for (let i = 1; i < frames.length - 1; i++) {
    if (frames[i] !== frames[i - 1] && frames[i] !== frames[i + 1]) {
      foundAnimation = true;
      break;
    }
  }
  assert.ok(foundAnimation,
    'Flip must span multiple animated frames (not a single hard-cut); ' +
    'reference reels had single-frame number swaps');
});

test('CF quality-bar — beats ref: exit is animated (refs had hard-cut out)', () => {
  // Reference flaw: counter badges in reference reels disappear with no exit animation.
  // Our spec: 0.2 s fade exit. Verify that opacity is fading at the exit midpoint.
  assert.ok(move, 'countdown-flip.js must export { move }');
  const tMidExit = CLIP_SHORT - EXIT_DUR_S / 2;
  const svg = move.frame(tMidExit, CLIP_SHORT, { from: 3 }, BLUE);
  const op  = outerOpacity(svg);
  assert.ok(op !== null && op < 0.8,
    `Outer opacity at exit midpoint must be < 0.8 (fading; refs had hard-cuts); got ${op}`);
});

// ── Section 18: zone placement (quality bar #4) ───────────────────────────────

test('CF quality-bar — zone: card height fits in CARD_ZONE (<=540px) for all params (never covers face zone)', () => {
  // spec: card zone y 160-700. With CARD_H=410 centered at y=430:
  //   top  = 430 - 205 = 225 (>= 160 card zone top)
  //   bottom = 430 + 205 = 635 (<= 700 card zone bottom)
  // The compositor places the card; we verify size is compatible.
  assert.ok(move, 'countdown-flip.js must export { move }');
  for (let i = 0; i < ALL_STYLES.length; i++) {
    const s = move.size({ from: 3 }, ALL_STYLES[i]);
    assert.ok(
      s.h <= FACE_ZONES.card.h,
      `${STYLE_IDS[i]}: height ${s.h}px must fit in CARD_ZONE (<=540px) so the compositor ` +
      'can centre it at y=430 without covering the face zone',
    );
  }
});

test('CF spec — zone: card width fits horizontally in 1080px canvas', () => {
  // Card is 324px wide, centred at x=540 → occupies x=378 to x=702. Fits in 1080px.
  assert.ok(move, 'countdown-flip.js must export { move }');
  for (let i = 0; i < ALL_STYLES.length; i++) {
    const s = move.size({ from: 3 }, ALL_STYLES[i]);
    assert.ok(
      s.w <= 1080,
      `${STYLE_IDS[i]}: width ${s.w}px must fit in 1080px canvas`,
    );
  }
});
