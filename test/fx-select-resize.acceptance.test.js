// Acceptance tests — vibha-select-resize (SVG move, id: select-resize, kind: card).
// Idea from the Vibha-Ramprakash/claude-video-effects set (MIT, effect `select-resize`, 2 Nov 2026).
// We write our OWN implementation in the SVG move system; do not copy her code.
//
// Spec source:
//   C:/Users/Gaurav/Documents/AI-PopUp-work/skills/aipop-motion/specs/vibha-nov04/select-resize.md
//
// Reference strips for the visual judge:
//   C:/Users/Gaurav/Documents/AI-PopUp-work/references/_analysis/inc-motion-rahux.png
//   C:/Users/Gaurav/Documents/AI-PopUp-work/references/_analysis/inc-motion-turban.png
//
// Every test here is RED until src/moves/lib/select-resize.js is implemented.
//
// Run:
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test \
//     --test-concurrency=1 test/moves-*.test.js test/fx-*.test.js \
//     test/csp-no-inline-style.test.js

import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT  = path.resolve(here, '..');

// ── shared move-system imports ────────────────────────────────────────────────

const {
  styleTokens, DURATIONS, TYPE_SCALE, FACE_ZONES,
} = await import('../src/moves/shared/motion.js');
const { cardStyle }            = await import('../src/media/card-style.js');
const { proposeInstances }     = await import('../src/moves/director/rules.js');
const { renderMoveOverlays }   = await import('../src/moves/index.js');
const { newId, nowIso }        = await import('../src/core/util.js');
const { freshDb }              = await import('./helpers.js');
const { paths, ensureDataDirs } = await import('../src/config.js');

// ── select-resize move import — RED until file exists ─────────────────────────

let move = null;
try {
  ({ move } = await import('../src/moves/lib/select-resize.js'));
} catch { /* select-resize.js not yet written — all tests that call move.x() will fail */ }

// ── style token bundles ───────────────────────────────────────────────────────

const BLUE = styleTokens(cardStyle('blue'));
const PINK = styleTokens(cardStyle('pink'));
const NEO  = styleTokens(cardStyle('neo'));

// ── spec constants (30 fps, 1080×1920 canvas) ─────────────────────────────────

const FPS             = 30;
const CANVAS_W        = 1080;

// Spec line 1: font + position constraints
const FONT_MAX_PX     = Math.round(0.20 * CANVAS_W);   // 216 px = 20 % of W
const FONT_MIN_PX     = 120;
const TEXT_MAX_W      = Math.floor(0.78 * CANVAS_W);   // 842 px = 78 % of W
const CENTER_X        = 540;
const CENTER_Y        = 400;
const CARD_ZONE_Y_MIN = FACE_ZONES.card.y;              // 160
const CARD_ZONE_Y_MAX = FACE_ZONES.face.y;              // 700
const NEO_PAD         = 18;                             // panelPad for outline-offset

// Spec line 2: timeline (frames are authoritative; seconds derived)
const FADE_IN_END_S         = 0.08;                     // spec: "t=0-0.08 s fade in"
const SCALE_START_F         = 8;                        // spec: "frames 8-28"
const SCALE_END_F           = 28;
const SCALE_START_S         = SCALE_START_F / FPS;      // 8/30 ≈ 0.267 s
const SCALE_END_S           = SCALE_END_F   / FPS;      // 28/30 ≈ 0.933 s
const SCALE_FROM            = 0.55;                     // spec: 55 %
const SCALE_TO              = 1.00;                     // spec: 100 %
const BOX_FILL_FADE_START_S = 0.9;                      // spec: "t=0.9-1.2 s"
const BOX_FILL_FADE_END_S   = 1.2;
const BOX_FILL_FADE_FINAL   = 0.30;                     // spec: fades to 30 % opacity
const EXIT_DUR_S            = 0.2;                      // spec: "last 0.2 s, then fades out"

// Spec line 3: selection box
const DASH_LENGTH_MIN_PX  = Math.round(0.015 * CANVAS_W) - 2; // ~14 px lower bound
const DASH_LENGTH_MAX_PX  = Math.round(0.015 * CANVAS_W) + 4; // ~20 px upper bound
const HANDLE_SIZE_MIN_PX  = Math.round(0.018 * CANVAS_W) - 3; // ~16 px
const HANDLE_SIZE_MAX_PX  = Math.round(0.018 * CANVAS_W) + 4; // ~23 px

// Spec line 5: cursor
const CURSOR_W_MIN_PX = Math.round(0.045 * CANVAS_W) - 6;  // ~43 px
const CURSOR_W_MAX_PX = Math.round(0.045 * CANVAS_W) + 8;  // ~57 px

// Clip durations
const CLIP_DUR      = 2.5;
const CLIP_DUR_LONG = 3.5;

// ── sample params ─────────────────────────────────────────────────────────────

const P_BASIC = { text: '50' };             // hinglish-ok: on-video number hook
const P_UNIT  = { text: '415', unit: 'TWh' }; // hinglish-ok: on-video stat with unit
const P_WORD  = { text: '2X' };             // hinglish-ok: on-video multiplier hook

// ── SVG parsing helpers ───────────────────────────────────────────────────────

/** Opacity of the first outer <g opacity="..."> element. */
function outerOpacity(svg) {
  const m = svg.match(/<g\b[^>]*\bopacity="([0-9.]+)"/);
  return m ? parseFloat(m[1]) : null;
}

/** First scale() value in any transform attribute. */
function outerScale(svg) {
  const m = svg.match(/transform="[^"]*\bscale\(([^),]+)/);
  return m ? parseFloat(m[1]) : null;
}

/** All scale(N) values across the full SVG. */
function allScales(svg) {
  return [...svg.matchAll(/\bscale\(([0-9.]+)\)/g)].map(m => parseFloat(m[1]));
}

/** All font-size values in the SVG. */
function allFontSizes(svg) {
  return [...svg.matchAll(/\bfont-size="([0-9.]+)"/g)].map(m => parseFloat(m[1]));
}

/** Whether the SVG has a stroke-dasharray attribute (dashed line = selection box). */
function hasDashArray(svg) {
  return /stroke-dasharray="[^"]*[0-9]/.test(svg);
}

/** Whether the SVG has a neo 8px black (#111111) outline. */
function hasNeoBlackOutline(svg) {
  return /stroke="#111111"[^>]*stroke-width="8"/.test(svg)
      || /stroke-width="8"[^>]*stroke="#111111"/.test(svg);
}

/** Whether the SVG has the neo hard-offset shadow rect (fill="#111111"). */
function hasNeoOffsetShadow(svg) {
  return /fill="#111111"/.test(svg) || /fill='#111111'/.test(svg);
}

/** Whether the SVG contains any <path> or <polygon> element (cursor arrow). */
function hasSvgArrow(svg) {
  return svg.includes('<path') || svg.includes('<polygon');
}

/** All rect widths found in the SVG. */
function allRectWidths(svg) {
  return [...svg.matchAll(/<rect\b[^>]*\bwidth="([0-9.]+)"/g)].map(m => parseFloat(m[1]));
}

/** All rect heights found in the SVG. */
function allRectHeights(svg) {
  return [...svg.matchAll(/<rect\b[^>]*\bheight="([0-9.]+)"/g)].map(m => parseFloat(m[1]));
}

/** Extract translateY from first translate(X,Y) in the outer <g> transform. */
function outerTranslateY(svg) {
  const m = svg.match(/<g\b[^>]*transform="[^"]*translate\([^,]+,([0-9.-]+)\)/);
  return m ? parseFloat(m[1]) : null;
}

// ── Section 1: Move contract ───────────────────────────────────────────────────

test('select-resize move exports id = "select-resize"', () => {
  assert.ok(move, 'select-resize.js must export { move }');
  assert.strictEqual(move.id, 'select-resize');
});

test('select-resize move.version is a positive integer', () => {
  assert.ok(move, 'select-resize.js must export { move }');
  assert.ok(Number.isInteger(move.version) && move.version >= 1,
    `version must be a positive integer; got ${move?.version}`);
});

test('select-resize move.defaults has text field', () => {
  assert.ok(move, 'select-resize.js must export { move }');
  assert.ok(Object.hasOwn(move.defaults, 'text'), 'defaults must have text');
});

test('select-resize move exports validate, size, frame, spans as functions', () => {
  assert.ok(move, 'select-resize.js must export { move }');
  assert.strictEqual(typeof move.validate, 'function', 'validate must be a function');
  assert.strictEqual(typeof move.size,     'function', 'size must be a function');
  assert.strictEqual(typeof move.frame,    'function', 'frame must be a function');
  assert.strictEqual(typeof move.spans,    'function', 'spans must be a function');
});

// ── Section 2: validate() ─────────────────────────────────────────────────────

test('validate({text:"50"}) returns {ok:true}', () => {
  assert.ok(move);
  const r = move.validate({ text: '50' });
  assert.strictEqual(r.ok, true, `valid params must pass; got ${JSON.stringify(r)}`);
});

test('validate with unit returns {ok:true}', () => {
  assert.ok(move);
  assert.strictEqual(move.validate({ text: '415', unit: 'TWh' }).ok, true);
});

test('validate with accent returns {ok:true}', () => {
  assert.ok(move);
  assert.strictEqual(move.validate({ text: '2X', accent: '#FF0000' }).ok, true);
});

test('validate({}) returns {ok:false} — missing text', () => {
  assert.ok(move);
  assert.strictEqual(move.validate({}).ok, false);
});

test('validate with empty text returns {ok:false}', () => {
  assert.ok(move);
  assert.strictEqual(move.validate({ text: '' }).ok, false);
});

test('validate with text over 12 chars returns {ok:false} — spec: 1-12 characters', () => {
  assert.ok(move);
  const r = move.validate({ text: 'ThisIsTooLongXX' }); // 15 chars
  assert.strictEqual(r.ok, false, '13+ char text must be rejected');
  assert.ok(typeof r.reason === 'string' && r.reason.length > 0, 'reason must be non-empty');
});

test('validate with unit over 14 chars returns {ok:false} — spec: unit 1-14 characters', () => {
  assert.ok(move);
  const r = move.validate({ text: '50', unit: 'TerraWattHoursFull' }); // 18 chars
  assert.strictEqual(r.ok, false, '15+ char unit must be rejected');
});

test('validate with non-string text returns {ok:false}', () => {
  assert.ok(move);
  assert.strictEqual(move.validate({ text: 42 }).ok, false);
});

// ── Section 3: size() ─────────────────────────────────────────────────────────

test('size() returns {w, h} with positive values for blue', () => {
  assert.ok(move);
  const sz = move.size(P_BASIC, BLUE);
  assert.ok(sz.w > 0 && sz.h > 0, `size must have positive w,h; got ${JSON.stringify(sz)}`);
});

test('size() neo adds panelPad (18px) to both w and h (quality bar: neo outline)', () => {
  assert.ok(move);
  const blue = move.size(P_BASIC, BLUE);
  const neo  = move.size(P_BASIC, NEO);
  assert.strictEqual(neo.w, blue.w + NEO_PAD,
    `neo.w must be blue.w + ${NEO_PAD}; got neo=${neo.w} blue=${blue.w}`);
  assert.strictEqual(neo.h, blue.h + NEO_PAD,
    `neo.h must be blue.h + ${NEO_PAD}; got neo=${neo.h} blue=${blue.h}`);
});

test('size() null tokens returns base dimensions (backwards compat)', () => {
  assert.ok(move);
  const base     = move.size(P_BASIC);
  const withNull = move.size(P_BASIC, null);
  assert.strictEqual(withNull.w, base.w);
  assert.strictEqual(withNull.h, base.h);
});

test('size() with unit param: h >= h without unit (unit row adds height)', () => {
  assert.ok(move);
  const noUnit   = move.size(P_BASIC, BLUE);
  const withUnit = move.size(P_UNIT,  BLUE);
  assert.ok(withUnit.h >= noUnit.h,
    `size with unit (${withUnit.h}px) must be >= without (${noUnit.h}px)`);
});

// ── Section 4: frame() — basic contract ───────────────────────────────────────

for (const [name, tokens] of [['blue', BLUE], ['pink', PINK], ['neo', NEO]]) {
  test(`frame() for ${name}: returns SVG string without throwing`, () => {
    assert.ok(move, 'select-resize.js must export { move }');
    let f;
    assert.doesNotThrow(() => {
      f = move.frame(0.5, CLIP_DUR, P_BASIC, tokens);
    });
    assert.ok(typeof f === 'string' && f.startsWith('<svg'),
      `frame() must return an SVG string for ${name}`);
  });
}

test('frame() SVG width/height attributes match size() for blue', () => {
  assert.ok(move);
  const { w, h } = move.size(P_BASIC, BLUE);
  const f = move.frame(0.5, CLIP_DUR, P_BASIC, BLUE);
  const wm = f.match(/<svg[^>]+width="(\d+)"/);
  const hm = f.match(/<svg[^>]+height="(\d+)"/);
  assert.ok(wm, 'SVG must have a width attribute');
  assert.ok(hm, 'SVG must have a height attribute');
  assert.strictEqual(Number(wm[1]), w, `SVG width must be ${w}`);
  assert.strictEqual(Number(hm[1]), h, `SVG height must be ${h}`);
});

// ── Section 5: Spec line 1 — font size constraints ────────────────────────────

test('Spec 1 — font size in frame() is at most FONT_MAX_PX (216 px = 20% of W)', () => {
  assert.ok(move);
  const f = move.frame(1.0, CLIP_DUR, P_BASIC, BLUE);
  const sizes = allFontSizes(f);
  assert.ok(sizes.length > 0, 'SVG must contain at least one font-size');
  const maxSz = Math.max(...sizes);
  assert.ok(maxSz <= FONT_MAX_PX,
    `max font-size ${maxSz}px must be <= FONT_MAX_PX (${FONT_MAX_PX}px); spec: at most 20% of W`);
});

test('Spec 1 — font size in frame() is at least FONT_MIN_PX (120 px)', () => {
  assert.ok(move);
  const f = move.frame(1.0, CLIP_DUR, P_BASIC, BLUE);
  const sizes = allFontSizes(f);
  const numberSizes = sizes.filter(s => s >= 60); // number text is large; unit text may be smaller
  assert.ok(numberSizes.length > 0,
    'SVG must contain a text element with font-size >= 60px for the number');
  const maxSz = Math.max(...numberSizes);
  assert.ok(maxSz >= FONT_MIN_PX,
    `main number font-size (${maxSz}px) must be >= FONT_MIN_PX (${FONT_MIN_PX}px)`);
});

test('Spec 1 — all text font-size >= TYPE_SCALE.minimum (28 px) — quality bar #2', () => {
  assert.ok(move);
  const f = move.frame(1.0, CLIP_DUR, P_BASIC, BLUE);
  const sizes = allFontSizes(f);
  assert.ok(sizes.length > 0, 'SVG must have font-size attributes');
  for (const sz of sizes) {
    assert.ok(sz >= TYPE_SCALE.minimum,
      `font-size ${sz}px is below TYPE_SCALE.minimum (${TYPE_SCALE.minimum}px) — unreadable on phone`);
  }
});

test('Spec 1 — validate() rejects 13-char text that cannot fit at 120 px minimum', () => {
  // A 13-char number string exceeds the 1-12 char limit and is rejected.
  assert.ok(move);
  const r = move.validate({ text: '1234567890123' });
  assert.strictEqual(r.ok, false,
    '13-char text must be rejected; spec: 1-12 characters');
});

// ── Section 6: Spec line 1 — position in CARD ZONE ───────────────────────────

test('Spec 1 — size().h fits inside CARD ZONE when placed at y=160 (bottom <= 700)', () => {
  assert.ok(move);
  const sz = move.size(P_BASIC, BLUE);
  const bottom = CARD_ZONE_Y_MIN + sz.h;
  assert.ok(bottom <= CARD_ZONE_Y_MAX,
    `card bottom (${bottom}px) must be <= CARD_ZONE_Y_MAX (${CARD_ZONE_Y_MAX}px); ` +
    `size.h=${sz.h}; whole move must stay inside y 160-700`);
});

test('Spec 1 — size().h fits inside CARD ZONE for all 3 styles', () => {
  assert.ok(move);
  for (const [name, tok] of [['blue', BLUE], ['pink', PINK], ['neo', NEO]]) {
    const sz = move.size(P_BASIC, tok);
    const bottom = CARD_ZONE_Y_MIN + sz.h;
    assert.ok(bottom <= CARD_ZONE_Y_MAX,
      `${name}: card bottom (${bottom}px) must be <= ${CARD_ZONE_Y_MAX}px (CARD ZONE)`);
  }
});

test('Spec 1 — size().w <= CANVAS_W - 16 (8px side gutters, quality bar)', () => {
  assert.ok(move);
  const sz = move.size(P_BASIC, BLUE);
  assert.ok(sz.w <= CANVAS_W - 16,
    `size.w (${sz.w}px) must be <= ${CANVAS_W - 16}px (8px each side at 1080 canvas)`);
});

// ── Section 7: Spec line 2 — entrance animation ──────────────────────────────

test('Spec 2 — quality bar #1: opacity < 0.15 at t=0 (entrance not started)', () => {
  assert.ok(move);
  const f = move.frame(0, CLIP_DUR, P_BASIC, BLUE);
  const op = outerOpacity(f);
  assert.ok(op !== null, 'outer <g> must have an opacity attribute at t=0');
  assert.ok(op < 0.15,
    `opacity at t=0 must be < 0.15 (quality bar: entrance from near-zero); got ${op}`);
});

test('Spec 2 — outer group scale at t=0 is in [0.85, 0.95] (standard cardFrameState entrance)', () => {
  assert.ok(move);
  const f = move.frame(0, CLIP_DUR, P_BASIC, BLUE);
  const sc = outerScale(f);
  assert.ok(sc !== null, 'outer <g> must have a scale transform at t=0');
  assert.ok(sc >= 0.85 && sc <= 0.95,
    `outer scale at t=0 must be in [0.85, 0.95] (standard cardFrameState 0.9 start); got ${sc}`);
});

test('Spec 2 — card is fully opaque shortly after entrance (quality bar: settles by spec frame)', () => {
  assert.ok(move);
  // Standard entrance = DURATIONS.short (10/30 s). Check at 10/30 + 2 frames.
  const arrivalT = DURATIONS.short + 2 / FPS;
  const f = move.frame(arrivalT, CLIP_DUR, P_BASIC, BLUE);
  const op = outerOpacity(f);
  assert.ok(op !== null, 'opacity not found after entrance');
  assert.ok(op > 0.95,
    `opacity must settle to >= 0.95 at t=${arrivalT.toFixed(3)}s; got ${op}`);
});

// ── Section 8: Spec line 2 — scale phase (frames 8-28) ───────────────────────

test('Spec 2 — content scale at frame 8 start is near 55% (SCALE_FROM)', () => {
  // At t=SCALE_START_S, the content group starts its scale from 55%.
  // The outer group scale is ~1.0 by this point (entrance ~10f done).
  // So any scale value in [0.45, 0.65] in the SVG must be the content scale.
  assert.ok(move);
  const f = move.frame(SCALE_START_S, CLIP_DUR, P_BASIC, BLUE);
  const scales = allScales(f);
  const nearFrom = scales.filter(s => s >= 0.45 && s <= 0.65);
  assert.ok(nearFrom.length > 0,
    `at t=${SCALE_START_S.toFixed(3)}s (frame 8), a content scale near 55% must exist in SVG; ` +
    `found scales: [${scales.map(s => s.toFixed(3)).join(', ')}]`);
});

test('Spec 2 — content is at full scale at frame 28 (SCALE_TO = 100%)', () => {
  // At t=SCALE_END_S, the content scale has reached 100%.
  // No scale value below 0.95 should be for the content group.
  assert.ok(move);
  const f = move.frame(SCALE_END_S + 0.05, CLIP_DUR, P_BASIC, BLUE);
  const scales = allScales(f);
  const tooSmall = scales.filter(s => s < 0.95 && s > 0.1);
  assert.ok(tooSmall.length === 0,
    `at t=${(SCALE_END_S + 0.05).toFixed(3)}s (after frame 28), no content scale below 0.95 expected; ` +
    `found suspicious scales: [${tooSmall.map(s => s.toFixed(3)).join(', ')}]`);
});

test('Spec 2 — SVG differs between frame 8 and frame 28 (scale animates)', () => {
  assert.ok(move);
  const f8  = move.frame(SCALE_START_S,       CLIP_DUR, P_BASIC, BLUE);
  const f28 = move.frame(SCALE_END_S - 0.01,  CLIP_DUR, P_BASIC, BLUE);
  assert.notStrictEqual(f8, f28,
    'SVG at frame 8 must differ from frame 28 — scale animation must be in progress');
});

test('Spec 2 — selection box grows between frame 8 and frame 28 (box follows scale)', () => {
  // The selection box wraps the number and must scale with it.
  // A rect (the selection box) should be visually larger at frame 28 vs frame 8.
  assert.ok(move);
  const f8  = move.frame(SCALE_START_S, CLIP_DUR, P_BASIC, BLUE);
  const f28 = move.frame(SCALE_END_S,   CLIP_DUR, P_BASIC, BLUE);
  const widths8  = allRectWidths(f8).filter(w => w > 50 && w < 900);
  const widths28 = allRectWidths(f28).filter(w => w > 50 && w < 900);
  if (widths8.length > 0 && widths28.length > 0) {
    const max8  = Math.max(...widths8);
    const max28 = Math.max(...widths28);
    assert.ok(max28 > max8,
      `selection box width at frame 28 (${max28}px) must be > frame 8 (${max8}px) — box follows scale`);
  } else {
    // If no mid-size rects found, verify SVGs differ (box content changes)
    assert.notStrictEqual(f8, f28, 'selection box must change between frame 8 and frame 28');
  }
});

// ── Section 9: Spec line 2 — box fill fade (t=0.9-1.2 s) ────────────────────

test('Spec 2 — SVG differs between mid-box-fill-fade and before fade starts', () => {
  // Box fill opacity animates from 100% to 30% over t=0.9-1.2s.
  // The SVG must differ between t=BOX_FILL_FADE_START_S and t=BOX_FILL_FADE_END_S.
  assert.ok(move);
  const fBefore = move.frame(BOX_FILL_FADE_START_S - 0.05, CLIP_DUR_LONG, P_BASIC, BLUE);
  const fAfter  = move.frame(BOX_FILL_FADE_END_S   + 0.05, CLIP_DUR_LONG, P_BASIC, BLUE);
  assert.notStrictEqual(fBefore, fAfter,
    'SVG before box fill fade must differ from SVG after fade — fill opacity must have changed');
});

// ── Section 10: Spec line 2 — exit (last 0.2 s fades out) ────────────────────

test('Spec 2 — exit: opacity is < 0.3 near end of clip (quality bar: exit animates)', () => {
  assert.ok(move);
  const d    = CLIP_DUR;
  const near = d - 0.05;
  const op   = outerOpacity(move.frame(near, d, P_BASIC, BLUE));
  assert.ok(op !== null, 'opacity not found near clip end');
  assert.ok(op < 0.3,
    `opacity at t=${near.toFixed(3)}s (near clip end) must be < 0.3 (exit fading); got ${op}`);
});

test('Spec 2 — exit: translateY grows during exit vs hold (card slides down)', () => {
  assert.ok(move);
  const d     = CLIP_DUR_LONG;
  const holdT = d * 0.4;
  const exitT = d - 0.05;
  const yHold = outerTranslateY(move.frame(holdT, d, P_BASIC, BLUE));
  const yExit = outerTranslateY(move.frame(exitT, d, P_BASIC, BLUE));
  assert.ok(yHold != null && yExit != null,
    'outer <g> must have translate in both hold and exit frames');
  assert.ok(parseFloat(yExit) > parseFloat(yHold) + 2,
    `exit translateY (${yExit}) must exceed hold (${yHold}) by > 2px for the slide-down`);
});

// ── Section 11: Spec line 3 — selection box elements ─────────────────────────

test('Spec 3 — selection box has dashed stroke (stroke-dasharray present at mid-hold)', () => {
  assert.ok(move);
  const f = move.frame(1.0, CLIP_DUR, P_BASIC, BLUE);
  assert.ok(hasDashArray(f),
    'SVG at mid-hold must contain stroke-dasharray (spec: dashed selection box)');
});

test('Spec 3 — selection box stroke width is in [1.5, 2.5] px range', () => {
  assert.ok(move);
  const f = move.frame(1.0, CLIP_DUR, P_BASIC, BLUE);
  const widths = [...f.matchAll(/\bstroke-width="([0-9.]+)"/g)]
    .map(m => parseFloat(m[1]))
    .filter(w => w >= 1.0 && w <= 3.0); // narrow range = dashed selection border
  assert.ok(widths.length > 0,
    `SVG must contain a stroke-width in [1.5, 2.5] px for the selection box; ` +
    `spec: "1.5-2 px dashed line"`);
});

test('Spec 3 — four handle elements present in SVG (white square handles at corners)', () => {
  // Four square handles means at least four small rect elements near the corners.
  // We detect them as small rects (width in [HANDLE_SIZE_MIN_PX, HANDLE_SIZE_MAX_PX]).
  assert.ok(move);
  const f = move.frame(1.0, CLIP_DUR, P_BASIC, BLUE);
  const smallRects = [...f.matchAll(/<rect\b([^>]*)>/g)].filter(m => {
    const wm = m[1].match(/\bwidth="([0-9.]+)"/);
    const hm = m[1].match(/\bheight="([0-9.]+)"/);
    if (!wm || !hm) return false;
    const w = parseFloat(wm[1]);
    const h = parseFloat(hm[1]);
    return w >= HANDLE_SIZE_MIN_PX && w <= HANDLE_SIZE_MAX_PX
        && h >= HANDLE_SIZE_MIN_PX && h <= HANDLE_SIZE_MAX_PX;
  });
  assert.ok(smallRects.length >= 4,
    `SVG must contain >= 4 small square handle rects (${HANDLE_SIZE_MIN_PX}-${HANDLE_SIZE_MAX_PX}px); ` +
    `spec: "four white square handles (1.8% of W)"; found: ${smallRects.length}`);
});

test('Spec 3 — selection box stroke uses accent colour (from token or params)', () => {
  // The dashed border should reference the accent colour from styleTokens.
  // For blue, accent is #3A5BFF (or similar). We check that an accent-like colour appears.
  assert.ok(move);
  const f = move.frame(1.0, CLIP_DUR, P_BASIC, BLUE);
  // Any <rect> or <path> with a stroke that is NOT black and NOT white uses the accent.
  const accentStroke = /stroke="#(?!111111|000000|FFFFFF|ffffff)[0-9A-Fa-f]{6}"/.test(f);
  assert.ok(accentStroke,
    'SVG must contain an accent-coloured stroke for the selection box; spec: "dashed line in the accent"');
});

// ── Section 12: Spec line 4 — number text ────────────────────────────────────

test('Spec 4 — number text is present in SVG at mid-hold', () => {
  assert.ok(move);
  const f = move.frame(1.0, CLIP_DUR, P_BASIC, BLUE);
  assert.ok(f.includes('50'),
    'SVG at mid-hold must contain the number text "50"');
});

test('Spec 4 — unit text is present when unit param given', () => {
  assert.ok(move);
  const f = move.frame(1.0, CLIP_DUR, P_UNIT, BLUE);
  assert.ok(f.includes('TWh'),
    'SVG at mid-hold must contain the unit text "TWh" when unit param is given');
});

test('Spec 4 — number uses a text colour (fill attribute on number text element)', () => {
  assert.ok(move);
  const f = move.frame(1.0, CLIP_DUR, P_BASIC, BLUE);
  const textFills = [...f.matchAll(/<text\b([^>]*)>/g)]
    .map(m => m[1])
    .filter(attrs => attrs.includes('fill="'));
  assert.ok(textFills.length > 0,
    'SVG text elements must have a fill attribute (number text colour)');
});

test('Spec 4 neo — continuous black outline on number card (quality bar #3)', () => {
  assert.ok(move);
  const f = move.frame(1.0, CLIP_DUR, P_BASIC, NEO);
  assert.ok(hasNeoBlackOutline(f),
    'neo SVG must have stroke="#111111" stroke-width="8" (continuous black outline)');
});

test('Spec 4 neo — hard-offset shadow rect (fill="#111111") present (quality bar #3)', () => {
  assert.ok(move);
  const f = move.frame(1.0, CLIP_DUR, P_BASIC, NEO);
  assert.ok(hasNeoOffsetShadow(f),
    'neo SVG must contain the hard-offset shadow rect (fill="#111111")');
});

test('Spec 4 neo — neo shadow rect is inside the outer opacity group (M06 regression guard)', () => {
  // The shadow rect must appear AFTER the outer <g opacity= tag in the SVG
  // so it fades with the card and is not visible at t=0.
  assert.ok(move);
  const f    = move.frame(0, CLIP_DUR, P_BASIC, NEO);
  const gIdx = f.indexOf('<g opacity=');
  const shIdx = f.indexOf('fill="#111111"');
  assert.ok(gIdx  !== -1, 'SVG must contain an outer <g opacity=...>');
  assert.ok(shIdx !== -1, 'neo SVG must contain the shadow rect fill="#111111"');
  assert.ok(shIdx > gIdx,
    'neo shadow rect must be INSIDE the outer opacity group (not a sibling before it)');
});

// ── Section 13: Spec line 5 — cursor arrow ───────────────────────────────────

test('Spec 5 — cursor arrow element present in SVG at mid-hold', () => {
  // Spec: "original shape drawn in SVG" — must be a <path> or <polygon>, not an emoji or image.
  assert.ok(move);
  const f = move.frame(1.0, CLIP_DUR, P_BASIC, BLUE);
  assert.ok(hasSvgArrow(f),
    'SVG at mid-hold must contain a <path> or <polygon> element for the cursor arrow');
});

test('Spec 5 — cursor element width is approximately 4.5% of W (43-57 px range)', () => {
  // spec: "width 4.5% of W" = ~49px. We allow ±6px tolerance.
  // The cursor is an SVG <path> or <polygon>; its bounding width is encoded
  // in the path data or in a surrounding <g> transform.
  // We check for a viewBox, width attribute, or g-width pattern near the cursor.
  assert.ok(move);
  const f = move.frame(1.0, CLIP_DUR, P_BASIC, BLUE);
  // Look for an explicit width attribute on a group or symbol near a path/polygon element
  const cursorWidths = [...f.matchAll(/\bwidth="([0-9.]+)"/g)]
    .map(m => parseFloat(m[1]))
    .filter(w => w >= CURSOR_W_MIN_PX && w <= CURSOR_W_MAX_PX);
  assert.ok(cursorWidths.length > 0,
    `SVG must contain an element with width in [${CURSOR_W_MIN_PX}, ${CURSOR_W_MAX_PX}]px ` +
    `for the cursor arrow; spec: "width 4.5% of W = ~49px"; ` +
    `found widths: [${[...f.matchAll(/\bwidth="([0-9.]+)"/g)].map(m=>m[1]).join(', ')}]`);
});

test('Spec 5 — cursor has white fill (white fill + dark outline per spec)', () => {
  assert.ok(move);
  const f = move.frame(1.0, CLIP_DUR, P_BASIC, BLUE);
  const hasWhiteFill = /fill="#(?:FFFFFF|ffffff|FFF|fff)"/.test(f)
                    || /fill="white"/.test(f);
  assert.ok(hasWhiteFill,
    'SVG must contain white fill (#FFFFFF) on the cursor arrow; spec: "white fill + dark outline"');
});

test('Spec 5 — cursor position changes between frame 8 and frame 28 (moves with handle)', () => {
  // The cursor is at the bottom-right handle. As the number scales 55%→100%, the
  // bottom-right handle position moves. So cursor coordinates must change.
  assert.ok(move);
  const f8  = move.frame(SCALE_START_S, CLIP_DUR, P_BASIC, BLUE);
  const f28 = move.frame(SCALE_END_S,   CLIP_DUR, P_BASIC, BLUE);
  assert.notStrictEqual(f8, f28,
    'cursor position must change between frame 8 and frame 28 as it tracks the bottom-right handle');
});

// ── Section 14: Spec line 6 — all 3 card styles ──────────────────────────────

test('Spec 6 — pink frame returns SVG without throwing', () => {
  assert.ok(move);
  let f;
  assert.doesNotThrow(() => { f = move.frame(0.5, CLIP_DUR, P_BASIC, PINK); });
  assert.ok(f && f.startsWith('<svg'), 'pink frame must return SVG string');
});

test('Spec 6 — neo frame returns SVG without throwing', () => {
  assert.ok(move);
  let f;
  assert.doesNotThrow(() => { f = move.frame(0.5, CLIP_DUR, P_BASIC, NEO); });
  assert.ok(f && f.startsWith('<svg'), 'neo frame must return SVG string');
});

test('Spec 6 — neo accent stripe is inset by outlineWidth (8px) — not at x=0 or y=0', () => {
  // Neo rule: accent stripe must not cover the black outline at the perimeter.
  assert.ok(move);
  const f = move.frame(1.0, CLIP_DUR, P_BASIC, NEO);
  // Any thin rect (height < 20) at x=0 or y=0 would cover the outline.
  const thinAtEdge = [...f.matchAll(/<rect\b([^>]*)>/g)].filter(m => {
    const attrs = m[1];
    const hm = attrs.match(/\bheight="([0-9.]+)"/);
    const ym = attrs.match(/\by="([0-9.]+)"/);
    if (!hm || !ym) return false;
    const h = parseFloat(hm[1]);
    const y = parseFloat(ym[1]);
    return h < 20 && y < 2; // thin rect starting at or near y=0 covers the outline
  });
  assert.ok(thinAtEdge.length === 0,
    'neo: no accent stripe/thin-rect should start at y<2 (would cover the 8px black outline)');
});

// ── Section 15: Spec line 7 — number equals spoken text ──────────────────────

test('Spec 7 — SVG contains params.text exactly as given (number not invented)', () => {
  assert.ok(move);
  const f = move.frame(1.0, CLIP_DUR, { text: '415' }, BLUE); // hinglish-ok: on-video stat
  assert.ok(f.includes('415'),
    'SVG must contain the exact text from params (spec: "number shown equals the spoken number")');
});

test('Spec 7 — SVG does NOT invent numbers when text param changes', () => {
  assert.ok(move);
  const f1 = move.frame(1.0, CLIP_DUR, { text: '50' },  BLUE); // hinglish-ok: on-video hook
  const f2 = move.frame(1.0, CLIP_DUR, { text: '100' }, BLUE); // hinglish-ok: on-video hook
  assert.ok(f1.includes('50'),  'f1 must contain "50"');
  assert.ok(f2.includes('100'), 'f2 must contain "100"');
  assert.ok(!f1.includes('100'), 'f1 must NOT contain "100" (must not invent numbers)');
  assert.ok(!f2.includes('50'),  'f2 must NOT contain "50"');
});

// ── Section 16: Quality bar #5 — deterministic ───────────────────────────────

test('Quality bar 5 — frame() same params → byte-identical SVG (deterministic)', () => {
  assert.ok(move);
  const a = move.frame(0.5, CLIP_DUR, P_BASIC, BLUE);
  const b = move.frame(0.5, CLIP_DUR, P_BASIC, BLUE);
  assert.strictEqual(a, b, 'frame() must be byte-identical across two calls with same inputs');
});

test('Quality bar 5 — deterministic at t=0, frame 8, frame 28, mid-hold, near-exit', () => {
  assert.ok(move);
  const times = [0, SCALE_START_S, SCALE_END_S, CLIP_DUR * 0.6, CLIP_DUR - EXIT_DUR_S - 0.05];
  for (const t of times) {
    if (t < 0 || t >= CLIP_DUR) continue;
    const a = move.frame(t, CLIP_DUR, P_BASIC, BLUE);
    const b = move.frame(t, CLIP_DUR, P_BASIC, BLUE);
    assert.strictEqual(a, b, `frame() at t=${t.toFixed(3)}s must be deterministic`);
  }
});

test('Quality bar 5 — deterministic for neo style', () => {
  assert.ok(move);
  const a = move.frame(1.0, CLIP_DUR, P_BASIC, NEO);
  const b = move.frame(1.0, CLIP_DUR, P_BASIC, NEO);
  assert.strictEqual(a, b, 'neo frame() must be byte-identical across calls');
});

// ── Section 17: Quality bar #7 — never frozen ────────────────────────────────

test('Quality bar 7 — never frozen: SVG changes every 0.5s during scale phase', () => {
  // No 0.5s window may show byte-identical frames during the animation.
  assert.ok(move);
  const checkPairs = [
    [SCALE_START_S, SCALE_START_S + 0.5],
    [SCALE_START_S + 0.1, SCALE_START_S + 0.6],
  ];
  for (const [t1, t2] of checkPairs) {
    if (t2 >= CLIP_DUR) continue;
    const f1 = move.frame(t1, CLIP_DUR, P_BASIC, BLUE);
    const f2 = move.frame(t2, CLIP_DUR, P_BASIC, BLUE);
    assert.notStrictEqual(f1, f2,
      `frames at t=${t1.toFixed(3)}s and t=${t2.toFixed(3)}s must differ (never frozen: 0.5s window)`);
  }
});

test('Quality bar 7 — never frozen: cursor drifts during hold (SVG changes in hold period)', () => {
  // After drag (t > SCALE_END_S + 0.1), cursor drifts 6-10px.
  // SVG must differ between two hold times 0.5s apart.
  assert.ok(move);
  const holdStart = SCALE_END_S + 0.1;
  const holdEnd   = CLIP_DUR_LONG - EXIT_DUR_S - 0.05;
  if (holdEnd - holdStart < 0.5) return; // guard for short clips
  const f1 = move.frame(holdStart,         CLIP_DUR_LONG, P_BASIC, BLUE);
  const f2 = move.frame(holdStart + 0.5,   CLIP_DUR_LONG, P_BASIC, BLUE);
  assert.notStrictEqual(f1, f2,
    'during hold, SVG must change over 0.5s (cursor drift + handle pulse — never frozen)');
});

test('Quality bar 7 — hold >= 0.5s before exit (final state held long enough to read)', () => {
  // Scale ends at SCALE_END_S (~0.933s). Exit starts at d - EXIT_DUR_S.
  // For d=CLIP_DUR=2.5: hold = 2.5 - 0.2 - 0.933 = 1.367s — clearly >= 0.5s.
  // We test that at d - EXIT_DUR_S - 0.5s, the card is still at full opacity (hold period).
  assert.ok(move);
  const d        = CLIP_DUR;
  const checkT   = d - EXIT_DUR_S - 0.5;
  if (checkT <= SCALE_END_S) return; // guard: insufficient clip duration for this check
  const op = outerOpacity(move.frame(checkT, d, P_BASIC, BLUE));
  assert.ok(op !== null, 'opacity not found in hold period');
  assert.ok(op > 0.90,
    `at t=${checkT.toFixed(3)}s (0.5s before exit starts), opacity must be > 0.90 (still in hold); ` +
    `got ${op} — hold period must be >= 0.5s`);
});

// ── Section 18: spans() ───────────────────────────────────────────────────────

test('spans() returns non-empty array of [start, end] pairs', () => {
  assert.ok(move);
  const s = move.spans(CLIP_DUR, P_BASIC);
  assert.ok(Array.isArray(s) && s.length > 0, 'spans() must return a non-empty array');
  for (const span of s) {
    assert.ok(Array.isArray(span) && span.length === 2,
      `each span must be [start, end]; got ${JSON.stringify(span)}`);
    assert.ok(span[0] >= 0, `span start must be >= 0; got ${span[0]}`);
    assert.ok(span[1] > span[0], `span end must be > start; got [${span[0]}, ${span[1]}]`);
  }
});

test('spans() covers entrance (first span starts at t=0)', () => {
  assert.ok(move);
  const s = move.spans(CLIP_DUR, P_BASIC);
  assert.strictEqual(s[0][0], 0, 'first span must start at t=0 (entrance)');
});

test('spans() covers scale phase [SCALE_START_S, SCALE_END_S] (frames 8-28)', () => {
  assert.ok(move);
  const s = move.spans(CLIP_DUR, P_BASIC);
  const coversScale = s.some(([start, end]) => start <= SCALE_START_S && end >= SCALE_END_S);
  assert.ok(coversScale,
    `spans() must cover the scale phase [${SCALE_START_S.toFixed(3)}, ${SCALE_END_S.toFixed(3)}]s (frames 8-28)`);
});

// ── Section 19: Quality bar #6 — real user path ──────────────────────────────
//
// A saved timeline with select-resize → renderMoveOverlays → overlay produced.
// Skipped when select-resize module is unavailable (file not yet created).

test('Quality bar 6 — real path: approved select-resize timeline → renderMoveOverlays → overlay',
  { skip: !move && 'select-resize.js not yet created', timeout: 30_000 },
  async (t) => {
    ensureDataDirs();
    const { registry } = await import('../src/moves/registry.js');
    if (!registry.list().some(m => m.id === 'select-resize')) {
      registry.register(move);
    }

    const db = freshDb('sr-realpath');
    db.exec(`CREATE TABLE IF NOT EXISTS move_timelines (
      id TEXT PRIMARY KEY, content_id TEXT NOT NULL, version_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft', director TEXT,
      moves_json TEXT NOT NULL DEFAULT '[]', checks_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    )`);

    const spoken  = { words: [{ idx: 0, text: '50', start: 0, end: 0.4 }] };
    const dur     = CLIP_DUR;
    const params  = { text: '50' }; // hinglish-ok: on-video number hook
    const movesJson = JSON.stringify([{
      uid: 'sr-rp-1', move: 'select-resize', moveVersion: move.version,
      anchor: { wordIdx: 0, phrase: '50' },
      params,
      place:    { zone: 'card', layer: 'above' },
      status:   'keep',
      duration: dur,
      rules:    [],
      start: 0, end: dur,
    }]);
    db.run(`INSERT INTO move_timelines VALUES (?,?,?,?,?,?,?,?,?)`,
      newId('mt'), 'c-sr', 'v-sr', 'approved', 'baseline',
      movesJson, '[]', nowIso(), nowIso());

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-rp-'));
    t.after(() => { try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {} });

    const { overlays, moveQcWarning } = await renderMoveOverlays(
      db, 'v-sr', tmpDir, null, spoken, cardStyle('blue'),
    );

    assert.ok(Array.isArray(overlays) && overlays.length > 0,
      `renderMoveOverlays must produce overlays for select-resize; ` +
      `got 0. warning: ${moveQcWarning ?? 'none'}`);

    const overlay = overlays.find(o =>
      o.moveId === 'sr-rp-1' ||
      (o.sequence?.pattern ?? '').includes('mv_'),
    );
    assert.ok(overlay,
      `overlays array must contain the select-resize overlay; got: ${JSON.stringify(overlays)}`);

    assert.ok(typeof overlay.x === 'number' && typeof overlay.y === 'number',
      'overlay must have numeric x/y position from zone picker');

    assert.ok(
      overlay.y >= CARD_ZONE_Y_MIN && overlay.y < CARD_ZONE_Y_MAX,
      `overlay y (${overlay.y}) must be in CARD ZONE (${CARD_ZONE_Y_MIN}–${CARD_ZONE_Y_MAX}) — ` +
      `spec: "whole move inside y 160-700"`);
  },
);

// ── Section 20: Quality bar #8 — reference strips comparison ─────────────────
//
// inc-motion-rahux.png: cursor travelling to a button, counters ticking.
// inc-motion-turban.png: cursor clicking a card.
//
// These are the closest cursor/interaction beats in the reference strips.
// The spec requires our implementation to be "clearly smoother and better timed".
// Structural tests verify properties that make it better:

test('Ref comparison — entrance uses smooth easing (opacity between 0 and 1 at mid-entrance)', () => {
  // References show abrupt/instant card appearances (no entrance easing).
  // Our implementation must have smooth easing: opacity is in (0, 1) at mid-entrance.
  assert.ok(move);
  const entranceT = DURATIONS.short / 2;
  const op = outerOpacity(move.frame(entranceT, CLIP_DUR, P_BASIC, BLUE));
  assert.ok(op !== null, 'opacity not found at mid-entrance');
  assert.ok(op > 0.05 && op < 0.95,
    `at mid-entrance t=${entranceT.toFixed(3)}s, opacity must be in (0.05, 0.95) for smooth easing; ` +
    `references show instant appearance — ours must be clearly smoother; got ${op}`);
});

test('Ref comparison — exit is animated (opacity < 0.5 near end, not an instant cut)', () => {
  // References show hard cuts with no exit animation.
  assert.ok(move);
  const d    = CLIP_DUR;
  const near = d - 0.08;
  const op   = outerOpacity(move.frame(near, d, P_BASIC, BLUE));
  assert.ok(op !== null, 'opacity not found near exit');
  assert.ok(op < 0.5,
    `opacity must be < 0.5 near end (animated exit, not hard cut); ` +
    `references: hard cuts — ours must be better; got ${op}`);
});

test('Ref comparison — cursor is present throughout the scale phase (not just static)', () => {
  // References show static cursor overlays with no tracking to the target.
  // Our cursor must move with the handle — SVG differs between frame 8 and frame 28.
  assert.ok(move);
  const f8  = move.frame(SCALE_START_S, CLIP_DUR, P_BASIC, BLUE);
  const f28 = move.frame(SCALE_END_S,   CLIP_DUR, P_BASIC, BLUE);
  assert.ok(hasSvgArrow(f8),  'cursor must be present at frame 8');
  assert.ok(hasSvgArrow(f28), 'cursor must be present at frame 28');
  assert.notStrictEqual(f8, f28,
    'SVG at frame 8 and frame 28 must differ — cursor tracks the handle (better than static ref)');
});

test('Ref comparison — something moves during hold (not a frozen slide)', () => {
  // References freeze for the entire hold: no micro-animations.
  // Our hold has cursor drift + handle pulse → SVG changes over 0.5s.
  assert.ok(move);
  const holdMid = SCALE_END_S + 0.3;
  if (holdMid + 0.5 >= CLIP_DUR_LONG - EXIT_DUR_S) return; // guard
  const fa = move.frame(holdMid,       CLIP_DUR_LONG, P_BASIC, BLUE);
  const fb = move.frame(holdMid + 0.5, CLIP_DUR_LONG, P_BASIC, BLUE);
  assert.notStrictEqual(fa, fb,
    'hold must not be frozen — cursor drift or handle pulse must keep SVG changing over 0.5s; ' +
    'references: fully static hold — ours must be better');
});

// ── Section 21: Director — proposes select-resize for number hooks ─────────────
//
// The spec says "Use: number hooks ('50 °C', '415 TWh', '2X')".
// When a dramatic standalone number with a unit is spoken, the director should
// propose select-resize.  RED until rules.js is extended.

test('Director — proposes select-resize for number hook narration ("50 degrees")', () => {
  const words = [
    { text: '50',      start: 0.0,  end: 0.35, idx: 0 },
    { text: 'degrees', start: 0.43, end: 0.78, idx: 1 },
    { text: 'tak',     start: 0.86, end: 1.21, idx: 2 }, // hinglish-ok: Hinglish "until/to"
  ];
  const scenes = [{ text: '50 degrees tak', words }];
  const proposals = proposeInstances(scenes, words);
  const hits = proposals.filter(p => p.move === 'select-resize');
  assert.ok(hits.length > 0,
    `director must propose select-resize for a number hook narration ("50 degrees"); ` +
    `got moves: [${proposals.map(p => p.move).join(', ')}]`);
});

test('Director — select-resize params.text equals the spoken number', () => {
  const words = [
    { text: '415',  start: 0.0,  end: 0.40, idx: 0 },
    { text: 'TWh',  start: 0.48, end: 0.83, idx: 1 },
    { text: 'hai',  start: 0.91, end: 1.26, idx: 2 }, // hinglish-ok: Hinglish "is/equals"
  ];
  const scenes = [{ text: '415 TWh hai', words }];
  const proposals = proposeInstances(scenes, words);
  const hit = proposals.find(p => p.move === 'select-resize');
  assert.ok(hit, 'select-resize must be proposed for number + unit narration');
  assert.ok(
    typeof hit.params.text === 'string' && hit.params.text.length > 0,
    `params.text must be a non-empty string from the transcript; got "${hit.params.text}"`,
  );
  assert.ok(
    hit.params.text.includes('415') || hit.params.text.includes('TWh'),
    `params.text must contain the spoken number "415"; got "${hit.params.text}"`,
  );
});

test('Director — select-resize proposal has duration >= 1.5 s (enough for full animation)', () => {
  // Scale phase ends at SCALE_END_S (~0.933s); need hold time + exit (~0.2s).
  // Minimum useful duration ≈ 1.5s.
  const words = [
    { text: '2X',   start: 0.0,  end: 0.35, idx: 0 },
    { text: 'zyada', start: 0.43, end: 0.78, idx: 1 }, // hinglish-ok: Hinglish "more/greater"
  ];
  const scenes = [{ text: '2X zyada', words }];
  const proposals = proposeInstances(scenes, words);
  const hit = proposals.find(p => p.move === 'select-resize');
  assert.ok(hit, 'select-resize must be proposed');
  assert.ok(hit.duration >= 1.5,
    `select-resize duration must be >= 1.5s; got ${hit.duration}`);
});

// ── Section 22: Purity — source file checks ───────────────────────────────────

const MOVE_FILE = path.join(ROOT, 'src/moves/lib/select-resize.js');

test('select-resize.js exists at src/moves/lib/select-resize.js', () => {
  assert.ok(fs.existsSync(MOVE_FILE),
    `select-resize.js must exist at ${MOVE_FILE}`);
});

test('select-resize.js has no forbidden patterns (Date/Math.random/fetch/@keyframes/animation:/foreignObject)', () => {
  assert.ok(fs.existsSync(MOVE_FILE), 'select-resize.js must exist first');
  const raw = fs.readFileSync(MOVE_FILE, 'utf8');
  // Strip line comments before scanning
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
      `select-resize.js contains forbidden: ${label}`);
  }
});

test('select-resize.js all imports are relative (purity: no absolute imports)', () => {
  assert.ok(fs.existsSync(MOVE_FILE), 'select-resize.js must exist first');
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
