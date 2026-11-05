// Acceptance tests — vibha-apple-toggles (apple-toggles card move).
// Idea from the open-source Vibha-Ramprakash/claude-video-effects set (MIT, effect apple-toggles).
// We write our own SVG move in our card styles; do not copy her code or white-iOS-only look.
//
// Spec:
//   C:/Users/Gaurav/Documents/AI-PopUp-work/skills/aipop-motion/specs/vibha-nov04/apple-toggles.md
// Reference strips (10-fps motion strips):
//   C:/Users/Gaurav/Documents/AI-PopUp-work/references/_analysis/inc-motion-rahux.png
//   C:/Users/Gaurav/Documents/AI-PopUp-work/references/_analysis/inc-motion-turban.png
// Bar:
//   C:/Users/Gaurav/Documents/AI-PopUp-work/references/_analysis/BAR-8-REFS-nov04.md
//
// Every test is RED until src/moves/lib/apple-toggles.js is implemented.
// Tests marked "[quality bar N]" enforce the universal requirements in BAR-8-REFS-nov04.md.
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
const { cardStyle }       = await import('../src/media/card-style.js');
const { svgToPngAsync }   = await import('../src/media/slides.js');
const { proposeInstances } = await import('../src/moves/director/rules.js');
const { renderMoveOverlays } = await import('../src/moves/index.js');
const { createRouter, fail: httpFail, send } = await import('../src/web/http.js');
const { registerMoves }   = await import('../src/web/api-moves.js');
const { paths }           = await import('../src/config.js');
const { newId, nowIso }   = await import('../src/core/util.js');
const { freshDb, settingsFor } = await import('./helpers.js');
const { createContentItem, addVersion } = await import('../src/content/store.js');
const { packageFromIdea } = await import('../src/scripting/template.js');
const { getIdea }         = await import('../src/research/ideas.js');

// ── apple-toggles move import — RED until file exists ────────────────────────

let move = null;
try {
  ({ move } = await import('../src/moves/lib/apple-toggles.js'));
} catch { /* apple-toggles.js not yet written — every test that calls move.x() will fail */ }

// ── Style token bundles ───────────────────────────────────────────────────────

const BLUE = styleTokens(cardStyle('blue'));
const PINK = styleTokens(cardStyle('pink'));
const NEO  = styleTokens(cardStyle('neo'));
const ALL_STYLES  = [BLUE, PINK, NEO];
const STYLE_IDS   = ['blue', 'pink', 'neo'];

// ── Spec constants (30 fps) ───────────────────────────────────────────────────

const FPS          = 30;
const CANVAS_W     = 1080;

// Card geometry (spec line 1)
const CARD_W_PX    = Math.round(0.72 * CANVAS_W);        // spec: 72% of canvas = 778 px
const ROW_H_MAX    = 135;                                 // spec: min(135, 500/rows) for 2–3 rows
const ROW_H_4      = 125;                                 // spec: min(135, 500/4) = 125 for 4 rows
const ROW_H_5      = 100;                                 // spec: min(135, 500/5) = 100 for 5 rows
const CARD_RX_PX   = Math.round(0.055 * CARD_W_PX);      // spec: 5.5% of width ≈ 43 px

// Switch geometry (spec line 2)
const SWITCH_W     = Math.round(0.135 * CANVAS_W);       // spec: 13.5% of W = 146 px
const SWITCH_H     = Math.round(0.08  * CANVAS_W);       // spec: 8% of W    =  86 px
const SWITCH_DUR   = 0.2;                                 // spec: 0.2 s = 6 frames, settle easing
const OFF_GREY_HEX = '#e9e9eb';                           // spec: OFF grey (233,233,235)

// Entrance and exit (spec line 3)
const ENTRANCE_DUR    = DURATIONS.short;                  // standard 10/30 = 0.333 s
const ENTRANCE_F_DONE = 11;                               // spec: done by frame 11 (0.38 s)
const ENTRANCE_DONE_T = ENTRANCE_F_DONE / FPS;            // 0.3667 s
const ENTRANCE_SCALE_0 = 0.6;                             // spec: scale pop 0.6 → 1.0
const EXIT_DUR        = 0.2;                              // spec: 0.2 s fade

// Neo padding
const NEO_PAD      = 18;                                  // panelPad for outline-offset style

// Default tick times (spec: 0.45 + 0.34 * rowIndex)
const defaultTick = (i) => 0.45 + 0.34 * i;

// Standard clip durations for tests
const CLIP_SHORT = 4.0;  // enough for 2-row default ticks (0.45 + 0.79 + 0.2 + 0.5 hold)
const CLIP_LONG  = 6.0;  // enough for 5-row default ticks (0.45 + 0.34*4 = 1.81 + buffer)

// ── SVG parsing helpers ───────────────────────────────────────────────────────

/** Opacity of the first outer <g opacity="..."> element. */
function outerOpacity(svg) {
  const m = svg.match(/<g\b[^>]*\bopacity="([0-9.]+)"/);
  return m ? parseFloat(m[1]) : null;
}

/** First scale() value from any transform attribute (outer group scale). */
function outerScale(svg) {
  const m = svg.match(/transform="[^"]*\bscale\(([^),]+)/);
  return m ? parseFloat(m[1]) : null;
}

/** All font-size values across all text elements. */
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

/** Whether the SVG contains the specified hex fill value (case-insensitive). */
function hasFill(svg, hexColor) {
  return new RegExp(`fill="${hexColor}"`, 'i').test(svg)
    || new RegExp(`fill='${hexColor}'`, 'i').test(svg);
}

/** All cx values of <circle> elements (potential switch knobs). */
function allCircleCx(svg) {
  return [...svg.matchAll(/<circle\b[^>]*\bcx="([0-9.]+)"/g)].map((m) => parseFloat(m[1]));
}

/** Whether the SVG contains the given row label text. */
function containsRowLabel(svg, label) {
  return svg.includes(label);
}

/** Count of <rect> elements in the SVG (card body, switch tracks, separators). */
function rectCount(svg) {
  return (svg.match(/<rect\b/g) || []).length;
}

// ── Section 1: Move contract ──────────────────────────────────────────────────

test('AT-01 contract: exports move object with id = "apple-toggles" [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  assert.strictEqual(move.id, 'apple-toggles');
});

test('AT-02 contract: version is a positive integer [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  assert.ok(
    Number.isInteger(move.version) && move.version >= 1,
    `version must be a positive integer >= 1; got ${move?.version}`,
  );
});

test('AT-03 contract: exports defaults, paramsSchema, validate, size, frame, spans [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  for (const key of ['defaults', 'paramsSchema', 'validate', 'size', 'frame', 'spans']) {
    assert.ok(key in move, `move must export "${key}"`);
  }
  assert.strictEqual(typeof move.validate, 'function', 'validate must be a function');
  assert.strictEqual(typeof move.size,     'function', 'size must be a function');
  assert.strictEqual(typeof move.frame,    'function', 'frame must be a function');
  assert.strictEqual(typeof move.spans,    'function', 'spans must be a function');
});

test('AT-04 contract: defaults contains rows array [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  assert.ok(Object.hasOwn(move.defaults, 'rows'), 'defaults must have a rows field');
  assert.ok(Array.isArray(move.defaults.rows), 'defaults.rows must be an array');
});

// ── Section 2: validate() ─────────────────────────────────────────────────────

test('AT-10 validate: accepts 2 valid rows [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  const r = move.validate({ rows: ['2FA', 'Auto-update'] });
  assert.ok(r.ok, `validate must accept 2 rows; got: ${JSON.stringify(r)}`);
});

test('AT-11 validate: accepts 5 valid rows [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  const r = move.validate({ rows: ['2FA', 'Auto-update', 'Backups', 'VPN', 'Firewall'] });
  assert.ok(r.ok, `validate must accept 5 rows; got: ${JSON.stringify(r)}`);
});

test('AT-12 validate: rejects < 2 rows [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  const r = move.validate({ rows: ['2FA'] });
  assert.ok(!r.ok, 'validate must reject fewer than 2 rows');
  assert.ok(typeof r.reason === 'string' && r.reason.length > 0, 'reason must be a non-empty string');
});

test('AT-13 validate: rejects > 5 rows [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  const r = move.validate({ rows: ['a', 'b', 'c', 'd', 'e', 'f'] });
  assert.ok(!r.ok, 'validate must reject more than 5 rows');
  assert.ok(typeof r.reason === 'string' && r.reason.length > 0, 'reason must be non-empty');
});

test('AT-14 validate: rejects row string longer than 28 characters [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  const longLabel = 'A'.repeat(29); // 29 chars, one over the 28-char limit
  const r = move.validate({ rows: [longLabel, 'Auto-update'] });
  assert.ok(!r.ok, 'validate must reject a row string longer than 28 characters');
});

test('AT-15 validate: rejects empty row string [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  const r = move.validate({ rows: ['', 'Auto-update'] });
  assert.ok(!r.ok, 'validate must reject an empty row string');
});

test('AT-16 validate: accepts valid ticks (ascending, within range) [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  const r = move.validate({
    rows:  ['2FA', 'Auto-update'],
    ticks: [0.5, 1.0],
  });
  assert.ok(r.ok, `validate must accept valid ascending ticks; got: ${JSON.stringify(r)}`);
});

test('AT-17 validate: rejects non-ascending ticks [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  const r = move.validate({
    rows:  ['2FA', 'Auto-update'],
    ticks: [1.0, 0.5],   // descending — invalid
  });
  assert.ok(!r.ok, 'validate must reject non-ascending ticks');
});

test('AT-18 validate: rejects ticks array with wrong length [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  const r = move.validate({
    rows:  ['2FA', 'Auto-update', 'VPN'],
    ticks: [0.5, 1.0],  // only 2 ticks for 3 rows
  });
  assert.ok(!r.ok, 'validate must reject ticks array whose length ≠ rows.length');
});

test('AT-19 validate: accepts valid off array [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  const r = move.validate({ rows: ['2FA', 'Auto-update', 'VPN'], off: [1] });
  assert.ok(r.ok, `validate must accept a valid off array; got: ${JSON.stringify(r)}`);
});

test('AT-20 validate: rejects off array with out-of-range index [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  // 2 rows → valid indices 0 and 1; index 2 is out of range
  const r = move.validate({ rows: ['2FA', 'Auto-update'], off: [2] });
  assert.ok(!r.ok, 'validate must reject off index out of range');
});

// ── Section 3: size() — card geometry (spec line 1) ──────────────────────────

test('AT-30 spec-line-1 size: card width = 778 px for blue and pink [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  for (const [tok, id] of [[BLUE, 'blue'], [PINK, 'pink']]) {
    const s = move.size({ rows: ['2FA', 'Auto-update'] }, tok);
    assert.strictEqual(s.w, CARD_W_PX,
      `${id}: width must be ${CARD_W_PX} (72% of 1080); got ${s.w}`);
  }
});

test('AT-31 spec-line-1 size: 2-row card height = 270 px (2×135) [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  const s = move.size({ rows: ['2FA', 'Auto-update'] }, BLUE);
  assert.strictEqual(s.h, 2 * ROW_H_MAX,
    `2-row height must be ${2 * ROW_H_MAX} px; got ${s.h}`);
});

test('AT-32 spec-line-1 size: 3-row card height = 405 px (3×135) [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  const s = move.size({ rows: ['2FA', 'Auto-update', 'VPN'] }, BLUE);
  assert.strictEqual(s.h, 3 * ROW_H_MAX,
    `3-row height must be ${3 * ROW_H_MAX} px; got ${s.h}`);
});

test('AT-33 spec-line-1 size: 4-row card height = 500 px (4×125) [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  const s = move.size({ rows: ['2FA', 'Auto-update', 'VPN', 'Backups'] }, BLUE);
  assert.strictEqual(s.h, 4 * ROW_H_4,
    `4-row height must be ${4 * ROW_H_4} px; got ${s.h}`);
});

test('AT-34 spec-line-1 size: 5-row card height = 500 px (5×100) [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  const s = move.size({ rows: ['2FA', 'Auto-update', 'VPN', 'Backups', 'Firewall'] }, BLUE);
  assert.strictEqual(s.h, 5 * ROW_H_5,
    `5-row height must be ${5 * ROW_H_5} px; got ${s.h}`);
});

test('AT-35 spec-line-1 size: neo adds panelPad (18 px) to both dimensions [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  const blue = move.size({ rows: ['2FA', 'Auto-update'] }, BLUE);
  const neo  = move.size({ rows: ['2FA', 'Auto-update'] }, NEO);
  assert.strictEqual(neo.w, blue.w + NEO_PAD,
    `neo width must be blue+${NEO_PAD}; got neo=${neo.w} blue=${blue.w}`);
  assert.strictEqual(neo.h, blue.h + NEO_PAD,
    `neo height must be blue+${NEO_PAD}; got neo=${neo.h} blue=${blue.h}`);
});

test('AT-36 quality-bar-4 size: 5-row card fits inside CARD ZONE (y 160-700) [RED until file exists]', () => {
  // size().h + 160 (top of card zone) must not exceed 700 (bottom of card zone).
  assert.ok(move, 'apple-toggles.js must export { move }');
  const s = move.size({ rows: ['a', 'b', 'c', 'd', 'e'] }, BLUE);
  const cardBottom = FACE_ZONES.card.y + s.h;
  assert.ok(
    cardBottom <= FACE_ZONES.face.y,
    `5-row card bottom (y=${cardBottom}) would reach FACE ZONE (y=${FACE_ZONES.face.y}); height must fit within card zone`,
  );
});

// ── Section 4: frame() — basic contract ──────────────────────────────────────

test('AT-40 contract: frame() returns SVG string for all styles at mid-hold [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  const params = { rows: ['2FA', 'Auto-update'] };
  for (let i = 0; i < ALL_STYLES.length; i++) {
    const svg = move.frame(1.5, CLIP_SHORT, params, ALL_STYLES[i]);
    assert.ok(
      typeof svg === 'string' && svg.startsWith('<svg'),
      `${STYLE_IDS[i]}: frame() must return an SVG string starting with "<svg"; got: ${typeof svg}`,
    );
  }
});

test('AT-41 contract: frame() SVG contains all row labels at mid-hold [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  const labels = ['2FA', 'Auto-update', 'VPN'];
  const svg = move.frame(1.5, CLIP_SHORT, { rows: labels }, BLUE);
  for (const label of labels) {
    assert.ok(
      containsRowLabel(svg, label),
      `SVG at mid-hold must contain row label "${label}"`,
    );
  }
});

test('AT-42 contract: frame() SVG width/height attributes match size() [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  const params = { rows: ['2FA', 'Auto-update'] };
  const { w, h } = move.size(params, BLUE);
  const svg = move.frame(1.5, CLIP_SHORT, params, BLUE);
  const wMatch = svg.match(/<svg[^>]+width="(\d+)"/);
  const hMatch = svg.match(/<svg[^>]+height="(\d+)"/);
  assert.ok(wMatch, 'SVG must have a width attribute');
  assert.ok(hMatch, 'SVG must have a height attribute');
  assert.strictEqual(Number(wMatch[1]), w, `SVG width must match size().w = ${w}`);
  assert.strictEqual(Number(hMatch[1]), h, `SVG height must match size().h = ${h}`);
});

// ── Section 5: Entrance animation (spec line 3) — quality bar #1 ─────────────

test('AT-50 quality-bar-1 entrance: outer opacity < 0.15 at t=0 (all 3 styles) [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  const params = { rows: ['2FA', 'Auto-update'] };
  for (let i = 0; i < ALL_STYLES.length; i++) {
    const svg = move.frame(0, CLIP_SHORT, params, ALL_STYLES[i]);
    const op  = outerOpacity(svg);
    assert.ok(op !== null, `${STYLE_IDS[i]}: opacity attribute not found in outer group at t=0`);
    assert.ok(op < 0.15,
      `${STYLE_IDS[i]}: opacity at t=0 must be < 0.15 (uses shared entrance helper); got ${op}`);
  }
});

test('AT-51 spec-line-3 entrance: outer scale at t=0 is ~0.6 (not standard 0.9) [RED until file exists]', () => {
  // Spec: "scale pop 0.6 -> 1.0" — starts at 0.6, more dramatic than the default cardFrameState (0.9).
  assert.ok(move, 'apple-toggles.js must export { move }');
  const svg = move.frame(0, CLIP_SHORT, { rows: ['2FA', 'Auto-update'] }, BLUE);
  const sc  = outerScale(svg);
  assert.ok(sc !== null, 'scale transform not found in outer group at t=0');
  assert.ok(sc >= 0.55 && sc <= 0.68,
    `spec: entrance scale starts at 0.6 (pop 0.6→1.0); standard cardFrameState starts at 0.9 — ` +
    `this must start at ~0.6; got ${sc}`);
});

test('AT-52 spec-line-3 entrance: scale settles to ≈1.0 by frame 11 (0.367 s) [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  const svg = move.frame(ENTRANCE_DONE_T, CLIP_SHORT, { rows: ['2FA', 'Auto-update'] }, BLUE);
  const sc  = outerScale(svg);
  assert.ok(sc !== null, 'scale transform not found after entrance');
  assert.ok(sc >= 0.95 && sc <= 1.08,
    `by frame 11 (${ENTRANCE_DONE_T.toFixed(4)} s), scale must be ≈1.0 (settled); got ${sc}`);
});

test('AT-53 spec-line-3 entrance: opacity settles to ≥ 0.95 by ENTRANCE_DUR + 2f [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  const tSettled = ENTRANCE_DUR + 2 / FPS;
  const svg = move.frame(tSettled, CLIP_SHORT, { rows: ['2FA', 'Auto-update'] }, BLUE);
  const op  = outerOpacity(svg);
  assert.ok(op !== null, 'opacity not found after entrance');
  assert.ok(op >= 0.95, `opacity must settle to ≥ 0.95 at t=${tSettled.toFixed(3)} s; got ${op}`);
});

test('AT-54 spec-line-3 exit: card opacity fades during exit window [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  const tMidExit = CLIP_SHORT - EXIT_DUR / 2;
  const svg = move.frame(tMidExit, CLIP_SHORT, { rows: ['2FA', 'Auto-update'] }, BLUE);
  const op  = outerOpacity(svg);
  assert.ok(op !== null, 'opacity not found during exit window');
  assert.ok(op < 0.8,
    `opacity at exit midpoint (t=${tMidExit.toFixed(3)} s) must be < 0.8 (fading); got ${op}`);
});

test('AT-55 spec-line-3 exit: is animated — SVG differs between exit-start and exit-midpoint [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  const tStart = CLIP_SHORT - EXIT_DUR;
  const tMid   = CLIP_SHORT - EXIT_DUR / 2;
  const svgStart = move.frame(tStart, CLIP_SHORT, { rows: ['2FA', 'Auto-update'] }, BLUE);
  const svgMid   = move.frame(tMid,   CLIP_SHORT, { rows: ['2FA', 'Auto-update'] }, BLUE);
  assert.notStrictEqual(svgStart, svgMid,
    'SVG must differ between exit-start and exit-midpoint (exit must be animated, not a hard cut)');
});

// ── Section 6: Switch toggle state (spec lines 2 and 5) ──────────────────────

test('AT-60 spec-line-5 switch: row 0 is OFF before its default tick (t < 0.45 s) [RED until file exists]', () => {
  // Spec: "A row whose tick has not happened is OFF at every frame before its tick."
  // Default tick for row 0 = 0.45 s. At t = 0.3 s (after entrance settled, before tick),
  // the first switch should still show the OFF state (grey track).
  assert.ok(move, 'apple-toggles.js must export { move }');
  const tBeforeTick = 0.3;
  assert.ok(tBeforeTick < defaultTick(0), 'test time must be before default tick 0');
  const svgBeforeTick = move.frame(tBeforeTick, CLIP_SHORT, { rows: ['2FA', 'Auto-update'] }, BLUE);
  // The SVG should contain the OFF grey colour (233,233,235) in the first switch track.
  assert.ok(
    hasFill(svgBeforeTick, OFF_GREY_HEX),
    `before tick 0 (t=${tBeforeTick} s), SVG must contain OFF grey fill (${OFF_GREY_HEX}) for the first switch track`,
  );
});

test('AT-61 spec-line-5 switch: row 0 is fully ON after tick + switch dur [RED until file exists]', () => {
  // Spec: "after its tick + 0.2 s it is fully ON"
  assert.ok(move, 'apple-toggles.js must export { move }');
  const tAfterTick = defaultTick(0) + SWITCH_DUR + 0.05;
  const svgBefore = move.frame(defaultTick(0) - 0.1, CLIP_SHORT, { rows: ['2FA', 'Auto-update'] }, BLUE);
  const svgAfter  = move.frame(tAfterTick,            CLIP_SHORT, { rows: ['2FA', 'Auto-update'] }, BLUE);
  // After the transition, the SVG should differ (knob moved to ON position, track color changed).
  assert.notStrictEqual(svgBefore, svgAfter,
    `SVG must change between before-tick and after-tick+switch_dur: row 0 must have flipped ON`);
  // The grey colour should be less prominent or absent (track is now accent-coloured).
  // Check that the knob circles moved rightward (OFF cx < ON cx on average).
  const cxBefore = allCircleCx(svgBefore);
  const cxAfter  = allCircleCx(svgAfter);
  assert.ok(cxBefore.length > 0, 'SVG must contain circle elements (switch knobs)');
  assert.ok(cxAfter.length > 0, 'SVG must contain circle elements after tick');
  // After row 0 flips ON, its knob should be further right than before.
  const maxCxBefore = Math.max(...cxBefore);
  const maxCxAfter  = Math.max(...cxAfter);
  assert.ok(maxCxAfter > maxCxBefore,
    `after tick, the max circle cx (${maxCxAfter}) must be greater than before tick (${maxCxBefore}): row 0 knob moved to ON position`);
});

test('AT-62 spec-line-2 switch: knob animates during the 0.2 s transition window [RED until file exists]', () => {
  // Spec: knob travels in 0.2 s (6 frames) with settle easing.
  // SVG at tick+0.05 and tick+0.15 must differ (animation in progress).
  assert.ok(move, 'apple-toggles.js must export { move }');
  const tick0 = defaultTick(0);
  const svgMid1 = move.frame(tick0 + 0.05, CLIP_SHORT, { rows: ['2FA', 'Auto-update'] }, BLUE);
  const svgMid2 = move.frame(tick0 + 0.15, CLIP_SHORT, { rows: ['2FA', 'Auto-update'] }, BLUE);
  assert.notStrictEqual(svgMid1, svgMid2,
    'SVG at tick+0.05 s must differ from tick+0.15 s (switch knob animating; settle easing is frame-by-frame)');
});

test('AT-63 spec-line-2 switch: track colour blends from OFF grey to accent during transition [RED until file exists]', () => {
  // Spec: track colour blends OFF grey (233,233,235) → onColor in 6 frames.
  // Before the tick, grey fill is present. After the transition, grey fill for that track is gone.
  assert.ok(move, 'apple-toggles.js must export { move }');
  const tBefore = defaultTick(0) - 0.1;
  const tAfter  = defaultTick(0) + SWITCH_DUR + 0.05;
  const svgBefore = move.frame(tBefore, CLIP_SHORT, { rows: ['2FA', 'Auto-update'] }, BLUE);
  const svgAfter  = move.frame(tAfter,  CLIP_SHORT, { rows: ['2FA', 'Auto-update'] }, BLUE);

  // Count how many times the OFF grey colour appears in each frame.
  const greyRe = new RegExp(OFF_GREY_HEX.replace('#', '#'), 'gi');
  const greyCountBefore = (svgBefore.match(greyRe) || []).length;
  const greyCountAfter  = (svgAfter.match(greyRe)  || []).length;

  // After the first switch flips ON, the grey fill count should decrease.
  assert.ok(
    greyCountBefore > greyCountAfter,
    `grey fill (${OFF_GREY_HEX}) count must decrease after row-0 flips ON: before=${greyCountBefore}, after=${greyCountAfter}`,
  );
});

test('AT-64 spec-line-5 switch: custom ticks override defaults [RED until file exists]', () => {
  // Custom ticks [1.0, 2.0] — row 0 must still be OFF at t=0.9 s (before tick=1.0),
  // even though default tick 0 is 0.45 s.
  assert.ok(move, 'apple-toggles.js must export { move }');
  const params = { rows: ['2FA', 'Auto-update'], ticks: [1.0, 2.0] };
  const tDefault = defaultTick(0) + SWITCH_DUR + 0.05; // 0.65 s — AFTER default tick, BEFORE custom tick
  const svgAtDefault = move.frame(tDefault, CLIP_SHORT, params, BLUE);
  // Row 0 should still be OFF: grey fill should be present (custom tick 1.0 not yet reached).
  assert.ok(
    hasFill(svgAtDefault, OFF_GREY_HEX),
    `with custom tick 1.0 s, row 0 must still be OFF at t=${tDefault.toFixed(3)} s ` +
    `(default tick 0.45 s must NOT be used when ticks are explicitly supplied)`,
  );
});

test('AT-65 spec-line-5 off: a row in the off array never turns ON [RED until file exists]', () => {
  // Spec: "a row listed in `off` never turns ON."
  // With off=[0] (first row stays OFF), even after its tick time the grey fill must remain.
  assert.ok(move, 'apple-toggles.js must export { move }');
  const params = { rows: ['2FA', 'Auto-update', 'VPN'], off: [0] };
  // Test long after all default ticks have passed.
  const tAllDone = defaultTick(2) + SWITCH_DUR + 0.5;
  const svgAllDone = move.frame(tAllDone, CLIP_LONG, params, BLUE);
  // Row 0 (2FA) is in off list → its track must still show the grey colour.
  assert.ok(
    hasFill(svgAllDone, OFF_GREY_HEX),
    `row 0 is in off=[0]; its track must remain grey (${OFF_GREY_HEX}) even after all ticks; ` +
    `at t=${tAllDone.toFixed(3)} s the grey fill must still be present`,
  );
});

test('AT-66 spec-line-5 off: rows NOT in off array do turn ON [RED until file exists]', () => {
  // With off=[0] (only first row stays OFF), rows 1 and 2 should flip ON.
  assert.ok(move, 'apple-toggles.js must export { move }');
  const params = { rows: ['2FA', 'Auto-update', 'VPN'], off: [0] };
  const tBeforeAny = 0.3; // before any ticks
  const tAllDone   = defaultTick(2) + SWITCH_DUR + 0.5;
  const svgBefore = move.frame(tBeforeAny, CLIP_LONG, params, BLUE);
  const svgAfter  = move.frame(tAllDone,   CLIP_LONG, params, BLUE);
  // The SVG should change (rows 1+2 flipped even if row 0 stayed OFF).
  assert.notStrictEqual(svgBefore, svgAfter,
    'SVG must change between pre-ticks and post-all-ticks (rows 1+2 must flip ON even when row 0 is in off=[0])');
  // Verify: knob circles moved rightward overall.
  const cxBefore = allCircleCx(svgBefore);
  const cxAfter  = allCircleCx(svgAfter);
  assert.ok(cxAfter.some((cx, i) => cx > (cxBefore[i] ?? 0)),
    'at least one knob cx must increase (row 1 or 2 flipped ON; row 0 stays OFF)');
});

// ── Section 7: Row separators and label text (spec line 4) ───────────────────

test('AT-70 spec-line-4 label: all font-sizes >= TYPE_SCALE.minimum (28 px) at mid-hold [RED until file exists]', () => {
  // Quality bar #2: text >= TYPE_SCALE minimum and readable on a phone.
  assert.ok(move, 'apple-toggles.js must export { move }');
  for (let i = 0; i < ALL_STYLES.length; i++) {
    const svg   = move.frame(1.5, CLIP_SHORT, { rows: ['2FA', 'Auto-update'] }, ALL_STYLES[i]);
    const sizes = allFontSizes(svg);
    assert.ok(sizes.length > 0, `${STYLE_IDS[i]}: SVG must have at least one font-size attribute`);
    for (const sz of sizes) {
      assert.ok(sz >= TYPE_SCALE.minimum,
        `${STYLE_IDS[i]}: font-size ${sz} px is below TYPE_SCALE.minimum (${TYPE_SCALE.minimum} px); unreadable on phone`);
    }
  }
});

test('AT-71 spec-line-4 label: ideal label font-size ≥ 48 px (spec: ideal 54 px) [RED until file exists]', () => {
  // Spec: "label text size >= TYPE_SCALE minimum (28 px), ideal 54 px at 1080 width"
  // The largest label text should be at least 48px (allowing small tolerance from spec's 54px ideal).
  assert.ok(move, 'apple-toggles.js must export { move }');
  const svg   = move.frame(1.5, CLIP_SHORT, { rows: ['2FA', 'Auto-update'] }, BLUE);
  const sizes = allFontSizes(svg);
  const maxSz = sizes.length ? Math.max(...sizes) : 0;
  assert.ok(maxSz >= 48,
    `max label font-size must be ≥ 48 px (spec ideal: 54 px; must be clearly readable); got ${maxSz} px`);
});

test('AT-72 spec-line-4 separator: SVG contains rect elements for row separators and switch tracks [RED until file exists]', () => {
  // The SVG must have multiple rects: at minimum the card body, switch tracks, and row separator hairlines.
  // A 3-row card has 2 hairlines, 3 switch tracks, and the card background = at least 6 rects.
  assert.ok(move, 'apple-toggles.js must export { move }');
  const svg = move.frame(1.5, CLIP_SHORT, { rows: ['2FA', 'Auto-update', 'VPN'] }, BLUE);
  const n   = rectCount(svg);
  assert.ok(n >= 5,
    `3-row card SVG must have ≥ 5 rect elements (card bg + 3 switch tracks + 2 hairlines); got ${n}`);
});

// ── Section 8: Neo card style (quality bar #3) ────────────────────────────────

test('AT-80 quality-bar-3 neo: frame() returns SVG without throwing [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  let svg;
  assert.doesNotThrow(() => {
    svg = move.frame(1.5, CLIP_SHORT, { rows: ['2FA', 'Auto-update'] }, NEO);
  });
  assert.ok(svg && svg.startsWith('<svg'), 'neo frame() must return a valid SVG string');
});

test('AT-81 quality-bar-3 neo: SVG has 8 px black (#111111) stroke — continuous outline [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  const svg = move.frame(1.5, CLIP_SHORT, { rows: ['2FA', 'Auto-update'] }, NEO);
  assert.ok(hasNeoBlackOutline(svg),
    'neo card must have stroke="#111111" stroke-width="8" (continuous black outline)');
});

test('AT-82 quality-bar-3 neo: SVG has hard-offset shadow rect (fill="#111111") [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  const svg = move.frame(1.5, CLIP_SHORT, { rows: ['2FA', 'Auto-update'] }, NEO);
  assert.ok(hasNeoOffsetShadow(svg),
    'neo card must have the hard-offset shadow rect with fill="#111111"');
});

test('AT-83 quality-bar-3 styles: all 3 card styles render PNG without error [RED until file exists]', async () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  const params = { rows: ['2FA', 'Auto-update'] };
  for (let i = 0; i < ALL_STYLES.length; i++) {
    const svg = move.frame(1.5, CLIP_SHORT, params, ALL_STYLES[i]);
    assert.ok(svg.startsWith('<svg'),
      `${STYLE_IDS[i]}: frame() must return an SVG string`);
    const png = await svgToPngAsync(svg);
    assert.ok(png.length > 200,
      `${STYLE_IDS[i]}: svgToPngAsync must return a non-trivial PNG (> 200 bytes); got ${png.length}`);
  }
});

// ── Section 9: Zone placement (quality bar #4) ────────────────────────────────

test('AT-90 quality-bar-4 zone: card width 778 px ≤ CANVAS_W – 16 (keeps 8 px side gutters) [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  const s = move.size({ rows: ['2FA', 'Auto-update'] }, BLUE);
  assert.ok(s.w <= CANVAS_W - 16,
    `card width (${s.w} px) must be ≤ ${CANVAS_W - 16} to keep 8 px side gutters`);
});

test('AT-91 quality-bar-4 zone: card zone — card does not cover the face zone [RED until file exists]', () => {
  // face zone starts at y=700. Card placed at card zone top (y=160) must not extend into face zone.
  assert.ok(move, 'apple-toggles.js must export { move }');
  for (const rows of [['a', 'b'], ['a', 'b', 'c'], ['a', 'b', 'c', 'd'], ['a', 'b', 'c', 'd', 'e']]) {
    const s = move.size({ rows }, BLUE);
    const cardBottom = FACE_ZONES.card.y + s.h;
    assert.ok(
      cardBottom <= FACE_ZONES.face.y,
      `${rows.length}-row card: bottom (${cardBottom}) must not reach face zone (y=${FACE_ZONES.face.y})`,
    );
  }
});

// ── Section 10: Determinism (quality bar #5) ─────────────────────────────────

test('AT-100 quality-bar-5 determinism: same params → byte-identical SVG across two calls [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  const params = { rows: ['2FA', 'Auto-update'] };
  // Sample times: t=0, mid-entrance, mid-transition of row 0 tick, settled hold.
  const times = [0, ENTRANCE_DUR + 0.1, defaultTick(0) + 0.1, 2.5];
  for (let i = 0; i < ALL_STYLES.length; i++) {
    for (const t of times) {
      const a = move.frame(t, CLIP_SHORT, params, ALL_STYLES[i]);
      const b = move.frame(t, CLIP_SHORT, params, ALL_STYLES[i]);
      assert.strictEqual(a, b,
        `${STYLE_IDS[i]} t=${t.toFixed(3)}: non-deterministic — same params produced different SVG`);
    }
  }
});

test('AT-101 quality-bar-5 determinism: deterministic across tick boundary [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  const params = { rows: ['2FA', 'Auto-update', 'VPN'] };
  for (let row = 0; row < 3; row++) {
    const t = defaultTick(row) + SWITCH_DUR / 2; // mid-transition of each switch
    const a = move.frame(t, CLIP_LONG, params, BLUE);
    const b = move.frame(t, CLIP_LONG, params, BLUE);
    assert.strictEqual(a, b,
      `row ${row} mid-transition (t=${t.toFixed(3)} s): non-deterministic`);
  }
});

// ── Section 11: Never frozen / final hold (quality bar #7) ───────────────────

test('AT-110 quality-bar-7 hold: final state is held ≥ 0.5 s before exit [RED until file exists]', () => {
  // Spec quality extra: "Hold the final state for at least 0.5 s before the exit."
  // After all ticks complete (last_tick + SWITCH_DUR), the card must be stable
  // (non-identical frames only from the subtle float motion), and the exit must
  // not start for at least 0.5 s after that point.
  assert.ok(move, 'apple-toggles.js must export { move }');
  const params = { rows: ['2FA', 'Auto-update'] };
  const tAllOn  = defaultTick(1) + SWITCH_DUR;   // 0.79 + 0.2 = 0.99 s — all ON
  const tHoldEnd = CLIP_SHORT - EXIT_DUR;         // last moment before exit

  // The window between tAllOn and tHoldEnd must be >= 0.5 s.
  assert.ok(
    tHoldEnd - tAllOn >= 0.5,
    `clip must have ≥ 0.5 s of hold (all-ON → exit-start); ` +
    `tAllOn=${tAllOn.toFixed(3)}, tHoldEnd=${tHoldEnd.toFixed(3)}, window=${(tHoldEnd - tAllOn).toFixed(3)} s`,
  );

  // The card must still be fully visible just before exit starts.
  const svgBeforeExit = move.frame(tHoldEnd - 0.05, CLIP_SHORT, params, BLUE);
  const op = outerOpacity(svgBeforeExit);
  assert.ok(op !== null, 'opacity must be present just before exit');
  assert.ok(op >= 0.9,
    `opacity just before exit (t=${(tHoldEnd - 0.05).toFixed(3)} s) must be ≥ 0.9 (hold state); got ${op}`);
});

test('AT-111 quality-bar-7 never-frozen: SVG changes in 0.5 s windows from entrance to exit [RED until file exists]', () => {
  // Spec quality extra: "between the last tick and the exit, something still moves subtly
  // (a 1 px shadow breathe or a 2-3 % card float using `float` easing)".
  // Check three non-overlapping 0.5 s windows in the hold phase: each pair of adjacent frames must differ.
  assert.ok(move, 'apple-toggles.js must export { move }');
  const params  = { rows: ['2FA', 'Auto-update'] };
  const tAllOn  = defaultTick(1) + SWITCH_DUR + 0.1;  // settled after last flip
  const tHoldEnd = CLIP_SHORT - EXIT_DUR - 0.05;

  if (tHoldEnd - tAllOn < 0.5) {
    // Clip is too short to test; skip gracefully (structural guard only).
    return;
  }

  // Test 3 specific pairs of times 0.5 s apart in the hold window.
  const testPoints = [
    [tAllOn,       tAllOn + 0.5],
    [tAllOn + 0.5, Math.min(tAllOn + 1.0, tHoldEnd)],
  ];

  for (const [t1, t2] of testPoints) {
    if (t2 > tHoldEnd) continue;
    const svg1 = move.frame(t1, CLIP_SHORT, params, BLUE);
    const svg2 = move.frame(t2, CLIP_SHORT, params, BLUE);
    assert.notStrictEqual(svg1, svg2,
      `quality bar #7 (never frozen): SVG at t=${t1.toFixed(3)} s and t=${t2.toFixed(3)} s must differ ` +
      `(subtle motion between last tick and exit — float easing, shadow breathe, or similar)`);
  }
});

// ── Section 12: spans() ───────────────────────────────────────────────────────

test('AT-120 contract: spans() returns a non-empty array starting at t=0 [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  const s = move.spans(CLIP_SHORT, { rows: ['2FA', 'Auto-update'] });
  assert.ok(Array.isArray(s) && s.length > 0, 'spans() must return a non-empty array');
  assert.strictEqual(s[0][0], 0, `first span must start at t=0; got ${s[0][0]}`);
});

test('AT-121 contract: spans() covers entrance + all tick transitions [RED until file exists]', () => {
  // Minimum expected coverage: entrance (DURATIONS.short) + 2 switch transitions (2 × 0.2 s)
  assert.ok(move, 'apple-toggles.js must export { move }');
  const s = move.spans(CLIP_SHORT, { rows: ['2FA', 'Auto-update'] });
  const totalCovered = s.reduce((acc, [a, b]) => acc + (b - a), 0);
  const minExpected = ENTRANCE_DUR + 2 * SWITCH_DUR;
  assert.ok(
    totalCovered >= minExpected - 0.05,
    `spans() total coverage must be ≥ ${minExpected.toFixed(3)} s ` +
    `(entrance + 2 switch transitions); got ${totalCovered.toFixed(3)} s`,
  );
});

test('AT-122 contract: more rows → spans() covers more time [RED until file exists]', () => {
  assert.ok(move, 'apple-toggles.js must export { move }');
  const s2 = move.spans(CLIP_LONG, { rows: ['a', 'b'] });
  const s5 = move.spans(CLIP_LONG, { rows: ['a', 'b', 'c', 'd', 'e'] });
  const sum = (arr) => arr.reduce((acc, [a, b]) => acc + (b - a), 0);
  assert.ok(sum(s5) >= sum(s2),
    `5-row spans (${sum(s5).toFixed(3)} s) must be ≥ 2-row spans (${sum(s2).toFixed(3)} s)`);
});

// ── Section 13: Purity — source file checks ───────────────────────────────────

const MOVE_FILE = path.join(ROOT, 'src/moves/lib/apple-toggles.js');

test('AT-130 purity: apple-toggles.js exists at src/moves/lib/apple-toggles.js [RED until file exists]', () => {
  assert.ok(fs.existsSync(MOVE_FILE),
    `apple-toggles.js must exist at ${MOVE_FILE}`);
});

test('AT-131 purity: no forbidden patterns (Date/Math.random/fetch/@keyframes/animation:/foreignObject) [RED until file exists]', () => {
  if (!fs.existsSync(MOVE_FILE)) return; // source check runs only after file exists
  const raw = fs.readFileSync(MOVE_FILE, 'utf8');
  const src = raw.split('\n').map((l) => l.replace(/\/\/.*$/, '')).join('\n');
  const FORBIDDEN = [
    { pattern: /\bnew Date\b|\bDate\.now\b|\bDate\.parse\b/, label: 'Date'          },
    { pattern: /Math\.random\b/,                              label: 'Math.random'   },
    { pattern: /\bfetch\(/,                                   label: 'fetch('        },
    { pattern: /@keyframes/,                                  label: '@keyframes'    },
    { pattern: /animation\s*:/,                               label: 'animation:'    },
    { pattern: /foreignObject/,                               label: 'foreignObject' },
  ];
  for (const { pattern, label } of FORBIDDEN) {
    assert.doesNotMatch(src, pattern, `apple-toggles.js contains forbidden: ${label}`);
  }
});

test('AT-132 purity: all imports in apple-toggles.js are relative [RED until file exists]', () => {
  if (!fs.existsSync(MOVE_FILE)) return;
  const src = fs.readFileSync(MOVE_FILE, 'utf8');
  for (const m of src.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)) {
    const spec = m[1];
    assert.ok(
      spec.startsWith('./') || spec.startsWith('../'),
      `import "${spec}" must be relative — no absolute imports from node_modules or src/media`,
    );
  }
});

// ── Section 14: Director — settings ON detection (quality bar #6 prerequisite) ─

test('AT-140 director: narration with 2+ "ON karo" items proposes apple-toggles [RED until director rule added]', () => {
  // Spec: "Use: security tips ('2FA ON', 'Auto-update ON'), checklists, 'settings I changed'".
  // When the transcript has 2+ "[label] ON karo" patterns in sequence, the director must
  // propose apple-toggles with those labels as rows.
  const words = [
    { text: '2FA',         start: 0.5,  end: 0.8,  idx: 0 },
    { text: 'ON',          start: 0.9,  end: 1.1,  idx: 1 },
    { text: 'karo',        start: 1.2,  end: 1.4,  idx: 2 }, // hinglish-ok: Hinglish action word parsed from narration transcript
    { text: 'auto',        start: 1.8,  end: 2.0,  idx: 3 },
    { text: 'update',      start: 2.1,  end: 2.3,  idx: 4 },
    { text: 'ON',          start: 2.4,  end: 2.6,  idx: 5 },
    { text: 'karo',        start: 2.7,  end: 2.9,  idx: 6 }, // hinglish-ok: Hinglish action word parsed from narration transcript
  ];
  const scenes = [{ id: 's1', words }];
  const proposals = proposeInstances(scenes, words);

  const hit = proposals.find((p) => p.move === 'apple-toggles');
  assert.ok(
    hit,
    `director must propose apple-toggles for narration with 2+ "ON karo" patterns; ` +
    `got moves: [${proposals.map((p) => p.move).join(', ')}]`,
  );
});

test('AT-141 director: apple-toggles rows are taken from spoken labels before each ON [RED until director rule added]', () => {
  const words = [
    { text: '2FA',    start: 0.5,  end: 0.8,  idx: 0 },
    { text: 'ON',     start: 0.9,  end: 1.1,  idx: 1 },
    { text: 'karo',   start: 1.2,  end: 1.4,  idx: 2 }, // hinglish-ok: Hinglish action word parsed from narration transcript
    { text: 'backup', start: 1.8,  end: 2.0,  idx: 3 },
    { text: 'ON',     start: 2.1,  end: 2.3,  idx: 4 },
    { text: 'karo',   start: 2.4,  end: 2.6,  idx: 5 }, // hinglish-ok: Hinglish action word parsed from narration transcript
  ];
  const scenes = [{ id: 's1', words }];
  const proposals = proposeInstances(scenes, words);
  const hit = proposals.find((p) => p.move === 'apple-toggles');
  assert.ok(hit, 'apple-toggles must be proposed');
  assert.ok(
    Array.isArray(hit.params.rows) && hit.params.rows.length >= 2,
    `apple-toggles params.rows must be a non-empty array of ≥ 2 labels; got: ${JSON.stringify(hit.params.rows)}`,
  );
  // The rows must contain the spoken labels (2FA, backup) — not invented.
  const rowStr = hit.params.rows.map((r) => r.toLowerCase()).join(' ');
  assert.ok(
    rowStr.includes('2fa') || rowStr.includes('backup'),
    `rows must include spoken labels "2FA" and/or "backup" from the transcript; got: ${JSON.stringify(hit.params.rows)}`,
  );
});

test('AT-142 director: apple-toggles ticks are set from ON word timings [RED until director rule added]', () => {
  // Spec: "ticks are seconds from the move start, supplied by the director from word times."
  // The director sets ticks from the start times of the ON tokens, relative to the anchor.
  const anchorStart = 0.5;
  const words = [
    { text: '2FA',    start: anchorStart, end: 0.8,  idx: 0 },
    { text: 'ON',     start: 0.9,         end: 1.1,  idx: 1 },
    { text: 'karo',   start: 1.2,         end: 1.4,  idx: 2 }, // hinglish-ok: Hinglish action word from narration
    { text: 'backup', start: 1.8,         end: 2.0,  idx: 3 },
    { text: 'ON',     start: 2.1,         end: 2.3,  idx: 4 },
    { text: 'karo',   start: 2.4,         end: 2.6,  idx: 5 }, // hinglish-ok: Hinglish action word from narration
  ];
  const scenes = [{ id: 's1', words }];
  const proposals = proposeInstances(scenes, words);
  const hit = proposals.find((p) => p.move === 'apple-toggles');
  assert.ok(hit, 'apple-toggles must be proposed');
  if (hit.params.ticks !== undefined) {
    // If ticks are supplied, they must be non-null, ascending, and within the duration.
    assert.ok(Array.isArray(hit.params.ticks), 'ticks must be an array');
    for (let i = 1; i < hit.params.ticks.length; i++) {
      assert.ok(
        hit.params.ticks[i] > hit.params.ticks[i - 1],
        `ticks must be ascending: ticks[${i}]=${hit.params.ticks[i]} <= ticks[${i - 1}]=${hit.params.ticks[i - 1]}`,
      );
    }
  }
});

test('AT-143 director: single ON does NOT trigger apple-toggles (need ≥ 2 items) [RED until director rule added]', () => {
  // A single "X ON karo" is not enough for a settings card — need 2+ rows.
  const words = [
    { text: '2FA',   start: 0.5, end: 0.8, idx: 0 },
    { text: 'ON',    start: 0.9, end: 1.1, idx: 1 },
    { text: 'karo',  start: 1.2, end: 1.4, idx: 2 }, // hinglish-ok: Hinglish action word from narration
    { text: 'yaar',  start: 1.6, end: 1.9, idx: 3 }, // hinglish-ok: Hinglish filler from narration
  ];
  const scenes = [{ id: 's1', words }];
  const proposals = proposeInstances(scenes, words);
  const hit = proposals.find((p) => p.move === 'apple-toggles');
  assert.ok(
    !hit,
    `director must NOT propose apple-toggles for a single "ON karo" — need ≥ 2 rows; ` +
    `got: ${JSON.stringify(hit)}`,
  );
});

test('AT-144 director: unrelated narration does NOT trigger apple-toggles', () => {
  // Plain narration with no ON/settings pattern must not produce apple-toggles.
  const words = [
    { text: 'Aaj',      start: 0.0, end: 0.2, idx: 0 },
    { text: 'hum',      start: 0.3, end: 0.4, idx: 1 },
    { text: 'tokens',   start: 0.5, end: 0.7, idx: 2 },
    { text: 'ke',       start: 0.8, end: 0.9, idx: 3 },
    { text: 'baare',    start: 1.0, end: 1.2, idx: 4 },
    { text: 'mein',     start: 1.3, end: 1.5, idx: 5 }, // hinglish-ok: Hinglish preposition from narration
    { text: 'padenge',  start: 1.6, end: 1.9, idx: 6 }, // hinglish-ok: Hinglish verb from narration
  ];
  const scenes = [{ id: 's1', words }];
  const proposals = proposeInstances(scenes, words);
  const hit = proposals.find((p) => p.move === 'apple-toggles');
  assert.ok(
    !hit,
    `director must NOT propose apple-toggles for unrelated narration; ` +
    `got: ${JSON.stringify(hit)}`,
  );
});

// ── Section 15: Real user path (quality bar #6) ───────────────────────────────
//
// director suggest → save → approve → renderMoveOverlays produces an apple-toggles
// overlay in the output (not mocks only).
// RED: proposeInstances does not yet handle apple-toggles; renderMoveOverlays has no apple-toggles.

function makeAppleTogglesFixture(testName) {
  const db = freshDb(testName);
  settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const item = createContentItem(db, {
    title: 'AT real path test',
    series: 'ai-in-30',
    pillar: 'tutorial',
  });
  const source = packageFromIdea(getIdea('token-basics'), settingsFor(db));

  // Scene s2 has 3 "X ON karo" patterns → should trigger apple-toggles.
  const scenes = [
    {
      ...source.scenes[0],
      id: 's1',
      role: 'hook',
      narration: 'Aaj security settings ke baare mein baat karenge.',
      claimIds: [],
      delivery: undefined,
    },
    {
      ...source.scenes[0],
      id: 's2',
      role: 'context',
      narration: '2FA ON karo, auto update ON karo, notifications bhi ON karo.',
      claimIds: [],
      delivery: undefined,
    },
    {
      ...source.scenes[0],
      id: 's3',
      role: 'cta',
      narration: 'Subscribe karo aur bell icon dabao.',
      claimIds: [],
      delivery: undefined,
    },
  ];

  const version = addVersion(db, item.id,
    { ...source, scenes, claims: [], presenter: { mode: 'camera', assetId: null, focusY: 0.4, layout: 'face' } },
    { createdBy: 'test' },
  );

  // Build word timings: 0.35 s/word, 0.08 s gap, 0.4 s scene gap.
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
    newId('ast'), 'presenter_video', '/fake/clip.mp4', 'clip.mp4', 'abc01',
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

test('AT-150 quality-bar-6 real path: suggest→save→approve→render produces apple-toggles overlay [RED until director + move]', async (t) => {
  const { db, item, version, words } = makeAppleTogglesFixture('at-real-path');
  const server = makeMovesServer(db);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => { server.closeAllConnections(); server.close(r); }));

  const id = encodeURIComponent(item.id);

  // Step 1: suggest — must include an apple-toggles proposal.
  const suggestRes = await serverReq(server, 'POST', `/api/content/${id}/moves/suggest`, {});
  assert.strictEqual(suggestRes.status, 200,
    `suggest must return 200; got ${suggestRes.status}: ${JSON.stringify(suggestRes.json)}`);
  const suggestions = suggestRes.json?.data?.suggestions ?? [];
  const togglesSug  = suggestions.find((s) => s.move === 'apple-toggles');
  assert.ok(togglesSug,
    `director must suggest apple-toggles for narration with "X ON karo" patterns; ` +
    `got moves: [${suggestions.map((s) => s.move).join(', ')}]`);
  assert.ok(
    Array.isArray(togglesSug.params?.rows) && togglesSug.params.rows.length >= 2,
    `apple-toggles suggestion must have rows array with ≥ 2 entries; got: ${JSON.stringify(togglesSug.params)}`,
  );

  // Step 2: save.
  const saveRes = await serverReq(server, 'POST', `/api/content/${id}/moves/save`, {
    versionId: version.id,
    moves: suggestions,
  });
  assert.strictEqual(saveRes.status, 200,
    `save must return 200; got ${saveRes.status}: ${JSON.stringify(saveRes.json?.error)}`);

  // Step 3: approve.
  const approveRes = await serverReq(server, 'POST', `/api/content/${id}/moves/approve`, {
    versionId: version.id,
  });
  assert.strictEqual(approveRes.status, 200,
    `approve must return 200; got ${approveRes.status}: ${JSON.stringify(approveRes.json?.error)}`);
  assert.strictEqual(approveRes.json?.data?.status, 'approved');

  // Step 4: renderMoveOverlays — must produce ≥ 1 apple-toggles overlay on disk.
  const spoken = { words: words.map((w, i) => ({ ...w, idx: i })) };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'at-rp-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });

  let result;
  try {
    result = await renderMoveOverlays(db, version.id, dir, null, spoken, {});
  } catch (err) {
    assert.fail(`renderMoveOverlays must not throw: ${err.message}`);
  }

  assert.ok(Array.isArray(result.overlays), 'result.overlays must be an array');
  assert.ok(result.overlays.length > 0,
    'renderMoveOverlays must produce ≥ 1 overlay from the apple-toggles suggestion');

  for (const ov of result.overlays) {
    const dur = ov.end - ov.start;
    assert.ok(dur >= 1.5,
      `apple-toggles overlay (${ov.start.toFixed(2)}–${ov.end.toFixed(2)} s) = ${dur.toFixed(2)} s; must be ≥ 1.5 s`);
  }

  for (const ov of result.overlays.filter((o) => o.file)) {
    assert.ok(fs.existsSync(ov.file), `overlay file must exist on disk: ${ov.file}`);
    assert.ok(fs.statSync(ov.file).size > 200,
      `overlay PNG at ${ov.file} must be a non-trivial file`);
  }

  // Overlay must be placed in the CARD ZONE (never in the face zone).
  for (const ov of result.overlays.filter((o) => typeof o.y === 'number')) {
    assert.ok(
      ov.y >= FACE_ZONES.card.y && ov.y < FACE_ZONES.face.y,
      `apple-toggles overlay y (${ov.y}) must be in CARD ZONE (${FACE_ZONES.card.y}–${FACE_ZONES.face.y})`,
    );
  }
});

// ── Section 16: Beats reference strips (quality bar #8) ──────────────────────
//
// Reference reels (inc-motion-rahux.png, inc-motion-turban.png, BAR-8-REFS-nov04.md):
//   • Settings/UI cards appear with NO entrance animation (hard-cut in).
//   • Switches appear instantly — no knob-travel animation.
//   • Cards freeze on a final state — no ambient motion between beats.
// Our implementation must be CLEARLY BETTER on all three axes.

test('AT-160 quality-bar-8 beats ref: entrance is animated, not hard-cut (refs had instant pop) [RED until file exists]', () => {
  // Reference flaw: UI cards in rahux.ai and turban strips appear with no entrance animation.
  // New spec: scale pop 0.6→1.0 over DURATIONS.short — frames at t=0, t=ENTRANCE_DUR/2, t=ENTRANCE_DUR differ.
  assert.ok(move, 'apple-toggles.js must export { move }');
  const params = { rows: ['2FA', 'Auto-update'] };
  const svgT0   = move.frame(0,              CLIP_SHORT, params, BLUE);
  const svgMid  = move.frame(ENTRANCE_DUR / 2, CLIP_SHORT, params, BLUE);
  const svgDone = move.frame(ENTRANCE_DUR + 0.05, CLIP_SHORT, params, BLUE);
  assert.notStrictEqual(svgT0,  svgMid,  'frame at t=0 must differ from mid-entrance (entrance is animated)');
  assert.notStrictEqual(svgMid, svgDone, 'mid-entrance frame must differ from settled frame');
});

test('AT-161 quality-bar-8 beats ref: switch transition is animated across 6 frames (refs had instant ON) [RED until file exists]', () => {
  // Reference flaw: switches in reference reels appear in final state with no knob-travel animation.
  // New spec: knob travels left→right in 0.2 s (6 frames) with settle easing.
  assert.ok(move, 'apple-toggles.js must export { move }');
  const params  = { rows: ['2FA', 'Auto-update'] };
  const tick0   = defaultTick(0);
  const times   = [tick0, tick0 + 0.067, tick0 + 0.133, tick0 + 0.2];
  const svgs    = times.map((t) => move.frame(t, CLIP_SHORT, params, BLUE));
  // Each frame must differ from the previous (animation is frame-by-frame, not instant).
  for (let i = 1; i < svgs.length; i++) {
    assert.notStrictEqual(svgs[i - 1], svgs[i],
      `SVG at t=${times[i - 1].toFixed(3)} s must differ from t=${times[i].toFixed(3)} s ` +
      `(switch transition is animated over 6 frames; reference had instant state change)`);
  }
});

test('AT-162 quality-bar-8 beats ref: card has ambient motion after last tick (refs were frozen) [RED until file exists]', () => {
  // Reference flaw: cards in reference reels freeze completely after their last state.
  // New spec quality extra: "between the last tick and the exit, something still moves subtly
  // (a 1 px shadow breathe or a 2-3% card float using `float` easing)".
  assert.ok(move, 'apple-toggles.js must export { move }');
  const params   = { rows: ['2FA', 'Auto-update'] };
  const tAllOn   = defaultTick(1) + SWITCH_DUR + 0.1; // settled after all ticks
  const tHoldEnd = CLIP_SHORT - EXIT_DUR - 0.1;        // well before exit
  if (tHoldEnd <= tAllOn) return; // guard against short clips in edge cases

  // Sample frames 1 s apart in the hold window; they must differ (ambient motion).
  const tA = tAllOn;
  const tB = Math.min(tAllOn + 1.0, tHoldEnd);
  if (tB <= tA) return;
  const svgA = move.frame(tA, CLIP_SHORT, params, BLUE);
  const svgB = move.frame(tB, CLIP_SHORT, params, BLUE);
  assert.notStrictEqual(svgA, svgB,
    `hold phase: SVG at t=${tA.toFixed(3)} s must differ from t=${tB.toFixed(3)} s ` +
    `(ambient float/shadow motion; reference reels froze completely after last state — ours must beat them)`);
});
