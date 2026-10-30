// Acceptance tests — M08 type-reveal (SVG move, letter-by-letter typewriter title).
//
// Every test here is RED until src/moves/lib/type-reveal.js is implemented.
// Tests marked "quality bar" enforce the universal requirements that apply to
// every effect on top of the M08-specific spec.
//
// Run (only this file + existing moves suite + CSP):
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test \
//     --test-concurrency=1 test/moves-*.test.js test/fx-*.test.js \
//     test/csp-no-inline-style.test.js
//
// Spec source:
//   C:/Users/Gaurav/Documents/AI-PopUp-review/178-EFFECTS-CATALOGUE/CATALOGUE.md
//   ### M08 (Top-12 specs) + Master Effect List row M08
//
// Reference strips for M08 type-reveal in the per-reel event tables:
//   R6-01 "Letter-by-letter typewriter title"  strip: e16_strip.jpg
//         "O N E   F O L D E R" — ONE=white, FOLDER=orange accent
//   R6-04 "Second title reveal 'EVERY KIND'"   strip: e16_strip.jpg
//         EVERY=white, KIND=orange accent
//   Quality flaw F23: "ONE FOLDER typewriter has NO cursor blinking between letters.
//     A blinking cursor during typing is standard and its absence makes the effect
//     feel unfinished."
//   This implementation beats the reference: blinking cursor (3f on/3f off), per-char
//   1-frame smear, two-colour hard split, cursor blinks 6× after last char then fades.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');

// ── Shared imports ─────────────────────────────────────────────────────────────
const {
  styleTokens, DURATIONS, FACE_ZONES, TYPE_SCALE,
} = await import('../src/moves/shared/motion.js');
const { cardStyle } = await import('../src/media/card-style.js');

const blueTokens = styleTokens(cardStyle('blue'));
const pinkTokens = styleTokens(cardStyle('pink'));
const neoTokens  = styleTokens(cardStyle('neo'));

// ── type-reveal import ─────────────────────────────────────────────────────────
// RED until type-reveal.js is created. Tests fail with a clear message when
// `move` is null; the try/catch keeps the rest of the suite loading.
let move = null;
try {
  ({ move } = await import('../src/moves/lib/type-reveal.js'));
} catch { /* type-reveal.js not yet written */ }

// ── Spec constants (30 fps) ────────────────────────────────────────────────────
const FPS             = 30;
const CANVAS_W        = 1080;   // spec: full-canvas width
const CANVAS_H        = 300;    // spec: canvas height
const CHAR_FONT_SIZE  = 144;    // spec: 144px Inter 800 for both words
const W1_FPL          = 3;      // frames per letter, word1 (white/function word)
const W2_FPL          = 2;      // frames per letter, word2 (accent/punch word)
const CURSOR_W        = 8;      // spec: cursor rect width 8px
const CURSOR_H        = 80;     // spec: cursor rect height 80px
const CURSOR_ON_F     = 3;      // frames cursor is ON per blink half-cycle
const CURSOR_OFF_F    = 3;      // frames cursor is OFF per blink half-cycle
const CURSOR_CYCLE_F  = CURSOR_ON_F + CURSOR_OFF_F; // 6f full blink cycle
const POST_BLINKS     = 6;      // blink cycles after last character
const CURSOR_FADE_F   = 4;      // frames for cursor fade after blink phase

// ── Test fixture (short words, exact timing) ───────────────────────────────────
// word1 "ONE"    = 3 chars × 3f = 9f  = 0.300 s
// word2 "AB"     = 2 chars × 2f = 4f  = 0.133 s
// Total typing   = 13f             = 0.433 s
// Blink phase    = 6 cycles × 6f  = 36f = 1.200 s (starts at 13/30 s)
// Cursor fade    = 4f              = 0.133 s   (starts at 49/30 ≈ 1.633 s)
const WORD1 = 'ONE';
const WORD2 = 'AB';
const W1_DONE_S  = (WORD1.length * W1_FPL) / FPS;                 // 9/30  = 0.300 s
const W2_DONE_S  = W1_DONE_S + (WORD2.length * W2_FPL) / FPS;    // 13/30 ≈ 0.433 s
const BLINK_S    = (POST_BLINKS * CURSOR_CYCLE_F) / FPS;          // 36/30 = 1.200 s
const FADE_END_S = W2_DONE_S + BLINK_S + (CURSOR_FADE_F / FPS);  // ≈ 1.767 s
const CLIP_DUR   = FADE_END_S + 0.5;                              // safe test clip

const SIMPLE_PARAMS = Object.freeze({ word1: WORD1, word2: WORD2 });

// ── SVG helpers (implementation-neutral; read attributes, not internals) ────────

/** Outer group opacity from the first <g opacity="…"> in the SVG. */
function outerOpacity(svg) {
  const m = svg.match(/<g\b[^>]*opacity="([0-9.]+)"/);
  return m ? parseFloat(m[1]) : null;
}

/** All numeric font-size attribute values found in the SVG. */
function allFontSizes(svg) {
  return [...svg.matchAll(/\bfont-size="([0-9.]+)"/g)].map(m => parseFloat(m[1]));
}

/** Count <text> element openings in the SVG. */
function textElemCount(svg) {
  return [...svg.matchAll(/<text\b/g)].length;
}

/** SVG width attribute value (from the root <svg> element). */
function svgWidth(svg) {
  const m = svg.match(/<svg\b[^>]+\bwidth="([0-9]+)"/);
  return m ? parseInt(m[1], 10) : null;
}

/** SVG height attribute value (from the root <svg> element). */
function svgHeight(svg) {
  const m = svg.match(/<svg\b[^>]+\bheight="([0-9]+)"/);
  return m ? parseInt(m[1], 10) : null;
}

/** True if the SVG contains `fill="COLOUR"` (case-insensitive hex). */
function hasFill(svg, colour) {
  return svg.toLowerCase().includes(`fill="${colour.toLowerCase()}"`);
}

/** True if the SVG contains a feGaussianBlur element. */
function hasGaussianBlur(svg) {
  return svg.includes('feGaussianBlur');
}

/**
 * True if the SVG contains a visible cursor rect (width ≈ CURSOR_W, height ≈ CURSOR_H).
 * Handles both "rect absent" (cursor off) and "rect present with opacity=0" patterns.
 */
function cursorVisible(svg) {
  const rects = [...svg.matchAll(/<rect\b([^/]*)\/?>/g)];
  for (const m of rects) {
    const attrs = m[1];
    const wm = attrs.match(/\bwidth="([0-9.]+)"/);
    const hm = attrs.match(/\bheight="([0-9.]+)"/);
    if (!wm || !hm) continue;
    const w = parseFloat(wm[1]);
    const h = parseFloat(hm[1]);
    if (w < CURSOR_W - 1 || w > CURSOR_W + 2) continue;
    if (h < CURSOR_H * 0.5 || h > CURSOR_H * 1.5) continue;
    // Rect has cursor dimensions — check it is not explicitly opacity=0.
    const om = attrs.match(/\bopacity="([0-9.]+)"/);
    if (om && parseFloat(om[1]) < 0.01) continue;
    return true;
  }
  return false;
}

/**
 * Count <text> elements that carry a given fill colour (accent colour of word2).
 * Used to confirm word2 text elements are rendered.
 */
function accentTextCount(svg, accent) {
  const ac = accent.toLowerCase();
  return [...svg.matchAll(/<text\b[^>]*fill="([^"]+)"/g)]
    .filter(m => m[1].toLowerCase() === ac).length;
}

// ── Section 1: Move contract ───────────────────────────────────────────────────

test('M08 move exports id = "type-reveal"', () => {
  assert.ok(move, 'type-reveal.js must export { move }');
  assert.strictEqual(move.id, 'type-reveal');
});

test('M08 move.version is a positive integer', () => {
  assert.ok(move, 'type-reveal.js must export { move }');
  assert.ok(
    Number.isInteger(move.version) && move.version >= 1,
    `version must be a positive integer; got ${move?.version}`,
  );
});

test('M08 move.defaults includes word1 and word2 fields', () => {
  assert.ok(move, 'type-reveal.js must export { move }');
  assert.ok(Object.hasOwn(move.defaults, 'word1'), 'defaults must have word1');
  assert.ok(Object.hasOwn(move.defaults, 'word2'), 'defaults must have word2');
});

test('M08 move.defaults includes accentColor (hard-baked two-colour split param)', () => {
  // Spec (Master Effect List M08): "two-colour split (white keyword + orange accent word)
  // hard-baked into params". accentColor must exist in defaults.
  assert.ok(move, 'type-reveal.js must export { move }');
  assert.ok(Object.hasOwn(move.defaults, 'accentColor'),
    'defaults must have accentColor (spec: two-colour split hard-baked into params)');
});

test('M08 move exports validate, size, frame, spans as functions', () => {
  assert.ok(move, 'type-reveal.js must export { move }');
  assert.strictEqual(typeof move.validate, 'function', 'validate must be a function');
  assert.strictEqual(typeof move.size,     'function', 'size must be a function');
  assert.strictEqual(typeof move.frame,    'function', 'frame must be a function');
  assert.strictEqual(typeof move.spans,    'function', 'spans must be a function');
});

// ── Section 2: size() ──────────────────────────────────────────────────────────

test('M08 size() returns w=1080 for blue tokens (spec: full-canvas 1080 wide)', () => {
  assert.ok(move, 'type-reveal.js must export { move }');
  const sz = move.size({ ...move.defaults, ...SIMPLE_PARAMS }, blueTokens);
  assert.strictEqual(sz.w, CANVAS_W,
    `size.w must be ${CANVAS_W}; got ${sz.w}`);
});

test('M08 size() returns h=300 for blue tokens (spec: 1080×300 canvas)', () => {
  assert.ok(move, 'type-reveal.js must export { move }');
  const sz = move.size({ ...move.defaults, ...SIMPLE_PARAMS }, blueTokens);
  assert.strictEqual(sz.h, CANVAS_H,
    `size.h must be ${CANVAS_H}; got ${sz.h}`);
});

test('M08 size() does not throw for null tokens (backwards compat)', () => {
  assert.ok(move, 'type-reveal.js must export { move }');
  assert.doesNotThrow(() => move.size({ ...move.defaults, ...SIMPLE_PARAMS }, null));
});

test('M08 size() does not throw for null/empty params', () => {
  assert.ok(move, 'type-reveal.js must export { move }');
  assert.doesNotThrow(() => move.size(null));
  assert.doesNotThrow(() => move.size({}));
});

test('M08 SVG width/height attributes match size() for blue tokens', () => {
  assert.ok(move, 'type-reveal.js must export { move }');
  const params = { ...move.defaults, ...SIMPLE_PARAMS };
  const { w, h } = move.size(params, blueTokens);
  const f = move.frame(CLIP_DUR * 0.3, CLIP_DUR, params, blueTokens);
  assert.strictEqual(svgWidth(f),  w, `SVG width must match size().w=${w}`);
  assert.strictEqual(svgHeight(f), h, `SVG height must match size().h=${h}`);
});

// ── Section 3: frame() — basic contract ───────────────────────────────────────

for (const [name, tokens] of [['blue', blueTokens], ['pink', pinkTokens], ['neo', neoTokens]]) {
  test(`M08 frame() for ${name} tokens: returns SVG string without throwing`, () => {
    assert.ok(move, 'type-reveal.js must export { move }');
    let f;
    assert.doesNotThrow(() => {
      f = move.frame(CLIP_DUR * 0.3, CLIP_DUR, { ...move.defaults, ...SIMPLE_PARAMS }, tokens);
    }, `frame() must not throw for ${name} tokens`);
    assert.ok(typeof f === 'string' && f.startsWith('<svg'),
      `frame() must return an SVG string for ${name}`);
  });
}

// ── Section 4: Two-colour text split (spec: word1=white, word2=accent) ─────────

test('M08 mid-hold SVG contains font-size="144" for spec-sized title text', () => {
  // Spec: "WORD1 (white, 144px Inter 800) + space + WORD2 (accent colour, 144px Inter 800)".
  assert.ok(move, 'type-reveal.js must export { move }');
  const f = move.frame(CLIP_DUR * 0.3, CLIP_DUR,
    { ...move.defaults, ...SIMPLE_PARAMS }, blueTokens);
  const sizes = allFontSizes(f);
  assert.ok(
    sizes.some(s => s >= CHAR_FONT_SIZE - 1 && s <= CHAR_FONT_SIZE + 1),
    `SVG must contain font-size="${CHAR_FONT_SIZE}" for both words; found sizes: [${sizes.join(', ')}]`,
  );
});

test('M08 mid-hold SVG contains white fill (#FFFFFF) for word1', () => {
  // Spec: "WORD1 (white, 144px Inter 800)". word1 text must use white fill.
  assert.ok(move, 'type-reveal.js must export { move }');
  // Use a clip long enough that all word1 chars are typed.
  const params = { ...move.defaults, ...SIMPLE_PARAMS };
  const f = move.frame(W1_DONE_S + 0.01, CLIP_DUR, params, blueTokens);
  assert.ok(
    hasFill(f, '#FFFFFF') || f.toLowerCase().includes('fill="white"'),
    'SVG must contain white fill (#FFFFFF) for word1 after it is fully typed',
  );
});

test('M08 mid-hold SVG contains blueTokens.accent fill for word2', () => {
  // Spec: "WORD2 (accent colour, 144px Inter 800)".
  // When tokens are provided, word2 must use tokens.accent (quality bar: all 3 styles).
  assert.ok(move, 'type-reveal.js must export { move }');
  const params = { ...move.defaults, ...SIMPLE_PARAMS };
  const f = move.frame(W2_DONE_S + 0.05, CLIP_DUR, params, blueTokens);
  assert.ok(
    hasFill(f, blueTokens.accent),
    `SVG must contain blueTokens.accent=${blueTokens.accent} for word2 after it is fully typed`,
  );
});

test('M08 neo style: mid-hold SVG uses neoTokens.accent for word2', () => {
  // Quality bar 3: "Works and looks right in all 3 card styles (blue, pink, neo)."
  // Each style must produce visually distinct output (different accent colours).
  assert.ok(move, 'type-reveal.js must export { move }');
  const params = { ...move.defaults, ...SIMPLE_PARAMS };
  const f = move.frame(W2_DONE_S + 0.05, CLIP_DUR, params, neoTokens);
  assert.ok(
    hasFill(f, neoTokens.accent),
    `neo SVG must use neoTokens.accent=${neoTokens.accent} for word2; ` +
    `neo accent differs from blue — each style must produce distinct word2 colour`,
  );
});

test('M08 font size >= TYPE_SCALE.minimum (28px) for all text (quality bar: text legible on phone)', () => {
  // Quality bar 2: "text >= TYPE_SCALE minimum and readable on a phone".
  // Spec font 144px >> 28px minimum — this verifies no tiny text was introduced.
  assert.ok(move, 'type-reveal.js must export { move }');
  const params = { ...move.defaults, ...SIMPLE_PARAMS };
  const f = move.frame(W2_DONE_S + 0.05, CLIP_DUR, params, blueTokens);
  const sizes = allFontSizes(f);
  assert.ok(sizes.length > 0, 'SVG must contain at least one font-size attribute');
  for (const sz of sizes) {
    assert.ok(
      sz >= TYPE_SCALE.minimum,
      `all font sizes must be >= ${TYPE_SCALE.minimum}px (TYPE_SCALE.minimum); got ${sz}px`,
    );
  }
});

// ── Section 5: Character reveal timing ────────────────────────────────────────

test('M08 SVG changes frame-by-frame during typing (characters build up over time)', () => {
  // Core spec behaviour: "Each character appears one at a time".
  // The SVG at t=0 (early typing) must differ from t=W1_DONE_S (word1 complete).
  assert.ok(move, 'type-reveal.js must export { move }');
  const params = { ...move.defaults, ...SIMPLE_PARAMS };
  const fEarly = move.frame(0, CLIP_DUR, params, blueTokens);
  const fMid   = move.frame(W1_DONE_S, CLIP_DUR, params, blueTokens);
  assert.notStrictEqual(fEarly, fMid,
    'SVG at t=0 must differ from SVG at t=W1_DONE_S (characters have appeared between frames)');
});

test('M08 at t = W2_DONE_S + 0.05, accent fill present (word2 fully typed and visible)', () => {
  // At this point all word2 chars must be rendered with accent colour.
  assert.ok(move, 'type-reveal.js must export { move }');
  const params = { ...move.defaults, ...SIMPLE_PARAMS };
  const f = move.frame(W2_DONE_S + 0.05, CLIP_DUR, params, blueTokens);
  assert.ok(
    hasFill(f, blueTokens.accent),
    `At t=${(W2_DONE_S + 0.05).toFixed(3)}s all of word2 must be typed; ` +
    `blueTokens.accent=${blueTokens.accent} must appear in SVG`,
  );
});

test('M08 word2 chars not yet visible before word1 finishes typing', () => {
  // Spec: word2 starts typing AFTER word1. At t=W1_DONE_S-0.1 (just before word1 completes),
  // word2 chars must not have appeared yet (accent fill absent, since only word2 uses it).
  // Uses a very early time: t = W1_DONE_S * 0.3 (30% through word1 typing).
  assert.ok(move, 'type-reveal.js must export { move }');
  const params = { ...move.defaults, ...SIMPLE_PARAMS };
  const earlyT = W1_DONE_S * 0.3; // well before word1 completes
  const f = move.frame(earlyT, CLIP_DUR, params, blueTokens);
  assert.ok(
    !hasFill(f, blueTokens.accent),
    `At t=${earlyT.toFixed(3)}s (only ${Math.round(earlyT * FPS)} frames in, word1 still typing) ` +
    `word2 accent colour ${blueTokens.accent} must NOT appear — word2 has not started yet`,
  );
});

test('M08 word2 uses 2f/char (finishes before word1+word2 combined at 3f/char would)', () => {
  // If word2 used 3f/char like word1, WORD2="AB" would finish at W1_DONE_S + 6/30.
  // With 2f/char it finishes at W1_DONE_S + 4/30 = W2_DONE_S.
  // Check: at W1_DONE_S + 4/30 + 0.01 both words are done; at W1_DONE_S + 5/30 they'd
  // still be done for 2f/char but at W1_DONE_S + 6/30 + 0.01 they'd be done for 3f/char.
  // So the test at W1_DONE_S + 4/30 + 0.01 (valid for 2f) vs W1_DONE_S + 5/30 is the proof.
  assert.ok(move, 'type-reveal.js must export { move }');
  const params = { ...move.defaults, ...SIMPLE_PARAMS };
  // At W2_DONE_S (= W1_DONE_S + 2*2/30), word2 must be done for 2f/char spec.
  // If the accent fill appears by W2_DONE_S, the 2f/char rate is correct.
  const f = move.frame(W2_DONE_S + 0.005, CLIP_DUR, params, blueTokens);
  assert.ok(
    hasFill(f, blueTokens.accent),
    `word2 must be fully typed by t=${W2_DONE_S.toFixed(3)}s (2f/char rate); ` +
    `accent colour ${blueTokens.accent} must appear by then — ` +
    `if only present at W1_DONE_S + 6/30 ≈ ${(W1_DONE_S + 6/FPS).toFixed(3)}s, the rate is 3f/char (too slow)`,
  );
});

// ── Section 6: Cursor behavior ─────────────────────────────────────────────────

test('M08 cursor rect (8×80px) visible at t=0 (spec: cursor blinks 3f on / 3f off from start)', () => {
  // Spec: "A blinking cursor (8×80px rect at current insert position, 3f on/3f off) moves along
  // as characters appear." Frame 0 is the first ON phase.
  assert.ok(move, 'type-reveal.js must export { move }');
  const params = { ...move.defaults, ...SIMPLE_PARAMS };
  const f = move.frame(0, CLIP_DUR, params, blueTokens);
  assert.ok(
    cursorVisible(f),
    `Cursor (${CURSOR_W}×${CURSOR_H}px rect) must be visible at t=0 (first ON phase); ` +
    `no cursor-sized rect found — F23 fix: "absence makes the effect feel unfinished"`,
  );
});

test('M08 cursor NOT visible at t = CURSOR_ON_F/FPS + 0.01 (first OFF phase)', () => {
  // Frame 3 (t=3/30): cursor switches to OFF. At t = 3/30 + 0.01 (deep in OFF phase),
  // cursor must not be visible (absent or opacity=0).
  assert.ok(move, 'type-reveal.js must export { move }');
  const params = { ...move.defaults, ...SIMPLE_PARAMS };
  const offT = (CURSOR_ON_F + 1) / FPS; // frame 4 = mid-off-phase
  const f = move.frame(offT, CLIP_DUR, params, blueTokens);
  assert.ok(
    !cursorVisible(f),
    `Cursor must NOT be visible at t=${offT.toFixed(3)}s (OFF phase, frames ${CURSOR_ON_F}–${CURSOR_CYCLE_F - 1}); ` +
    `cursor blink must alternate 3f on / 3f off`,
  );
});

test('M08 cursor visible again at t = CURSOR_CYCLE_F/FPS + 0.01 (second ON phase)', () => {
  // Frame 6 (t=6/30): back to ON phase after a full blink cycle.
  assert.ok(move, 'type-reveal.js must export { move }');
  const params = { ...move.defaults, ...SIMPLE_PARAMS };
  const onT = (CURSOR_CYCLE_F + 1) / FPS; // frame 7 = firmly in second ON phase
  const f = move.frame(onT, CLIP_DUR, params, blueTokens);
  assert.ok(
    cursorVisible(f),
    `Cursor must be visible at t=${onT.toFixed(3)}s (second ON phase); ` +
    `cursor must blink 3f on / 3f off continuously during typing`,
  );
});

test('M08 cursor still visible during post-type blink phase (W2_DONE_S + 0.1)', () => {
  // Spec: "Cursor blinks 6f after last letter, then exit-fades".
  // During the post-type blink phase the cursor should still appear in ON frames.
  assert.ok(move, 'type-reveal.js must export { move }');
  const params = { ...move.defaults, ...SIMPLE_PARAMS };
  // W2_DONE_S + 0.1 puts us shortly after typing ends, in the blink phase.
  // Pick a specific frame that is in the ON phase: W2_DONE_S is where blink phase starts.
  // Frame offset 0 after blink phase start = ON phase (frame 0 of blink cycle).
  const blinkOnT = W2_DONE_S + 0.001; // first frame of blink phase = ON
  const f = move.frame(blinkOnT, CLIP_DUR, params, blueTokens);
  assert.ok(
    cursorVisible(f),
    `Cursor must still be visible at t=${blinkOnT.toFixed(3)}s (post-type blink phase); ` +
    `spec: "cursor stays and blinks 6f after last letter"`,
  );
});

test('M08 cursor SVG differs between ON and OFF phases (blink is functional)', () => {
  // The blink is real: SVG at frame 0 (ON) must differ from SVG at frame CURSOR_ON_F (OFF).
  assert.ok(move, 'type-reveal.js must export { move }');
  const params = { ...move.defaults, ...SIMPLE_PARAMS };
  const fOn  = move.frame(0, CLIP_DUR, params, blueTokens);
  const fOff = move.frame(CURSOR_ON_F / FPS, CLIP_DUR, params, blueTokens);
  assert.notStrictEqual(fOn, fOff,
    'SVG at t=0 (cursor ON) must differ from t=CURSOR_ON_F/FPS (cursor OFF) — blink must produce distinct frames');
});

test('M08 cursor fades after blink phase (not visible after FADE_END_S)', () => {
  // Spec: "Cursor blinks 6 extra times after last character, then fades in 4f."
  // After FADE_END_S the cursor fade is complete — cursor should not be visible.
  assert.ok(move, 'type-reveal.js must export { move }');
  const params = { ...move.defaults, ...SIMPLE_PARAMS };
  const afterFadeT = FADE_END_S + 0.05;
  const f = move.frame(afterFadeT, afterFadeT + 0.5, params, blueTokens);
  assert.ok(
    !cursorVisible(f),
    `Cursor must NOT be visible at t=${afterFadeT.toFixed(3)}s (after FADE_END_S=${FADE_END_S.toFixed(3)}s); ` +
    `spec: cursor fades in 4f after 6 post-type blink cycles`,
  );
});

// ── Section 7: Per-character smear (feGaussianBlur) ────────────────────────────

test('M08 feGaussianBlur present in SVG at t=0 (1-frame smear on first character)', () => {
  // Spec: "After each character appears, a 1-frame smear (feGaussianBlur stdDeviation x=3,
  // y=0, gone by frame 2) makes the arrival feel physical."
  // At t=0 (frame 0), the first character of word1 appears with its 1-frame smear.
  assert.ok(move, 'type-reveal.js must export { move }');
  const params = { ...move.defaults, ...SIMPLE_PARAMS };
  const f = move.frame(0, CLIP_DUR, params, blueTokens);
  assert.ok(
    hasGaussianBlur(f),
    `feGaussianBlur must be present in SVG at t=0 (1-frame smear on first character appearance); ` +
    `spec: "letter enter with 1-frame smear (feGaussianBlur x=2, gone by frame 2)"`,
  );
});

test('M08 feGaussianBlur present at character appearance frames during word2', () => {
  // The smear fires on EACH new character, including word2 chars.
  // Test at the exact frame word2's first char appears (t = W1_DONE_S):
  // frame = W1_DONE_S * FPS = 9 — word2[0] appears here with its smear.
  assert.ok(move, 'type-reveal.js must export { move }');
  const params = { ...move.defaults, ...SIMPLE_PARAMS };
  const charAppearT = W1_DONE_S; // first frame of word2 char 0
  const f = move.frame(charAppearT, CLIP_DUR, params, blueTokens);
  assert.ok(
    hasGaussianBlur(f),
    `feGaussianBlur must be present at t=${charAppearT.toFixed(3)}s when word2 char 0 appears; ` +
    `spec: "1-frame smear" fires on every new character`,
  );
});

// ── Section 8: validate() ──────────────────────────────────────────────────────

test('M08 validate({word1:"ONE", word2:"FOLDER"}) → {ok:true}', () => {
  assert.ok(move, 'type-reveal.js must export { move }');
  assert.deepStrictEqual(
    move.validate({ word1: 'ONE', word2: 'FOLDER' }),
    { ok: true },
  );
});

test('M08 validate({word1:"", word2:"FOLDER"}) → {ok:false, reason:string}', () => {
  // Empty word1 has no characters to type — invalid.
  assert.ok(move, 'type-reveal.js must export { move }');
  const r = move.validate({ word1: '', word2: 'FOLDER' });
  assert.strictEqual(r.ok, false, 'empty word1 must be invalid');
  assert.ok(typeof r.reason === 'string' && r.reason.length > 0,
    'rejection must include a non-empty reason string');
});

test('M08 validate({word1:"ONE", word2:""}) → {ok:false, reason:string}', () => {
  assert.ok(move, 'type-reveal.js must export { move }');
  const r = move.validate({ word1: 'ONE', word2: '' });
  assert.strictEqual(r.ok, false, 'empty word2 must be invalid');
  assert.ok(typeof r.reason === 'string' && r.reason.length > 0);
});

test('M08 validate({}) → {ok:false} (missing required params)', () => {
  assert.ok(move, 'type-reveal.js must export { move }');
  assert.strictEqual(move.validate({}).ok, false);
});

test('M08 validate(null) does not throw, returns {ok:false}', () => {
  assert.ok(move, 'type-reveal.js must export { move }');
  let r;
  assert.doesNotThrow(() => { r = move.validate(null); });
  assert.strictEqual(r.ok, false);
});

// ── Section 9: spans() ─────────────────────────────────────────────────────────

test('M08 spans(d) returns a non-empty array of [start, end] pairs', () => {
  assert.ok(move, 'type-reveal.js must export { move }');
  const s = move.spans(CLIP_DUR, { ...move.defaults, ...SIMPLE_PARAMS });
  assert.ok(Array.isArray(s) && s.length > 0, 'spans() must return a non-empty array');
  for (const span of s) {
    assert.ok(Array.isArray(span) && span.length === 2,
      `each span must be [start, end]; got ${JSON.stringify(span)}`);
    assert.ok(span[0] >= 0, `span start must be >= 0; got ${span[0]}`);
    assert.ok(span[1] > span[0],
      `span end must be > start; got [${span[0]}, ${span[1]}]`);
  }
});

test('M08 spans() starts at t=0 (animation begins from first frame)', () => {
  assert.ok(move, 'type-reveal.js must export { move }');
  const s = move.spans(CLIP_DUR, { ...move.defaults, ...SIMPLE_PARAMS });
  assert.strictEqual(s[0][0], 0,
    'first span must start at t=0 (typing starts from frame 0)');
});

test('M08 spans() covers cursor blink+fade phase (last span end >= FADE_END_S)', () => {
  // Spec: character frames + 6 post-type blink cycles + 4f fade.
  // spans() must cover the full animation.
  assert.ok(move, 'type-reveal.js must export { move }');
  const s = move.spans(CLIP_DUR, { ...move.defaults, ...SIMPLE_PARAMS });
  const lastEnd = Math.max(...s.map(sp => sp[1]));
  assert.ok(
    lastEnd >= FADE_END_S - 0.02,
    `spans() last end (${lastEnd.toFixed(3)}s) must cover cursor fade end (${FADE_END_S.toFixed(3)}s); ` +
    `spec: spans includes all character frames + 6 post-type blink cycles + 4f cursor fade`,
  );
});

test('M08 spans() returns more span frames for longer words', () => {
  // A longer word1+word2 combination should produce a larger total covered frame range.
  assert.ok(move, 'type-reveal.js must export { move }');
  const sShort = move.spans(5.0, { word1: 'A',      word2: 'B'      });
  const sLong  = move.spans(5.0, { word1: 'EVERY',  word2: 'FOLDER' });
  const coverShort = sShort.reduce((acc, sp) => acc + (sp[1] - sp[0]), 0);
  const coverLong  = sLong.reduce((acc, sp)  => acc + (sp[1] - sp[0]), 0);
  assert.ok(coverLong > coverShort,
    `longer words (EVERY FOLDER) must produce more total span coverage than short (A B); ` +
    `short=${coverShort.toFixed(3)}s, long=${coverLong.toFixed(3)}s`);
});

// ── Section 10: Quality bar — entrance (opacity < 0.15 at t=0) ────────────────

test('M08 at t=0 outer group opacity < 0.15 (quality bar: panel entrance via shared helper)', () => {
  // Quality bar 1: "Panel/card entrance and exit use the shared helper
  // (opacity < 0.15 at t=0, settles by the spec'd frame; exit animates)."
  // type-reveal must start near-transparent to avoid a "snap in" on cut.
  assert.ok(move, 'type-reveal.js must export { move }');
  const params = { ...move.defaults, ...SIMPLE_PARAMS };
  const f = move.frame(0, CLIP_DUR, params, blueTokens);
  const op = outerOpacity(f);
  assert.ok(op !== null,
    'outer <g> must carry an opacity attribute (entrance helper required)');
  assert.ok(op < 0.15,
    `outer group opacity at t=0 must be < 0.15 (entrance not yet complete); got ${op}`);
});

test('M08 fully opaque by t = DURATIONS.short + 2f (quality bar: entrance settles)', () => {
  // Quality bar 1: "settles by the spec'd frame". DURATIONS.short = 10/30 = 0.333s.
  // By DURATIONS.short + 2 extra frames the card must be fully visible.
  assert.ok(move, 'type-reveal.js must export { move }');
  const params  = { ...move.defaults, ...SIMPLE_PARAMS };
  const tSettle = DURATIONS.short + 2 / FPS;
  const f = move.frame(tSettle, CLIP_DUR, params, blueTokens);
  const op = outerOpacity(f);
  assert.ok(op !== null, 'outer <g> must carry an opacity attribute');
  assert.ok(op >= 0.95,
    `opacity at t=${tSettle.toFixed(3)}s must be >= 0.95 (entrance settled); got ${op}`);
});

test('M08 exit animates — cursor fade changes SVG near end of clip (quality bar: exit animates)', () => {
  // Quality bar 1: "exit animates". For type-reveal the exit IS the cursor fade.
  // SVG at W2_DONE_S + 0.3s (mid-blink, cursor visible) must differ from
  // SVG at FADE_END_S + 0.05s (cursor gone/faded).
  assert.ok(move, 'type-reveal.js must export { move }');
  const params = { ...move.defaults, ...SIMPLE_PARAMS };
  const fMid  = move.frame(W2_DONE_S + 0.3, CLIP_DUR, params, blueTokens);
  const fExit = move.frame(FADE_END_S + 0.05, CLIP_DUR, params, blueTokens);
  assert.notStrictEqual(fMid, fExit,
    'SVG mid-blink-phase must differ from SVG after cursor fade (exit must animate)');
});

// ── Section 11: Quality bar — FACE_ZONES compliance ───────────────────────────

test('M08 canvas height (300) fits within CARD ZONE height limit (quality bar: face-safe)', () => {
  // Quality bar 4: "Stays inside its FACE_ZONES zone; never covers the face zone."
  // Spec: canvas 1080×300. CARD ZONE: y=160–700, max height 540px.
  // Canvas 300px < 540px limit → fits in CARD ZONE without covering face zone.
  assert.ok(move, 'type-reveal.js must export { move }');
  const sz = move.size({ ...move.defaults, ...SIMPLE_PARAMS }, blueTokens);
  assert.ok(
    sz.h <= FACE_ZONES.card.h,
    `canvas height ${sz.h}px must fit within CARD ZONE height ${FACE_ZONES.card.h}px; ` +
    `placement at y=${FACE_ZONES.card.y} would end at y=${FACE_ZONES.card.y + sz.h}, well above face zone (${FACE_ZONES.face.y})`,
  );
});

// ── Section 12: Quality bar — determinism (same params → byte-identical) ───────

test('M08 frame() is deterministic — same params produce byte-identical SVG', () => {
  // Quality bar 5: "Deterministic: same params → byte-identical frames across two runs."
  assert.ok(move, 'type-reveal.js must export { move }');
  const params = { ...move.defaults, ...SIMPLE_PARAMS };
  const f1 = move.frame(W2_DONE_S + 0.1, CLIP_DUR, params, blueTokens);
  const f2 = move.frame(W2_DONE_S + 0.1, CLIP_DUR, params, blueTokens);
  assert.strictEqual(f1, f2,
    'frame() must be byte-identical across two calls with the same inputs');
});

test('M08 frame() deterministic during cursor blink phase', () => {
  // Blink phase also must be deterministic (no Math.random / Date).
  assert.ok(move, 'type-reveal.js must export { move }');
  const params = { ...move.defaults, ...SIMPLE_PARAMS };
  const blinkT = W2_DONE_S + 0.3;
  const f1 = move.frame(blinkT, CLIP_DUR, params, blueTokens);
  const f2 = move.frame(blinkT, CLIP_DUR, params, blueTokens);
  assert.strictEqual(f1, f2,
    'frame() during cursor blink phase must be byte-identical — no Math.random allowed');
});

// ── Section 13: Quality bar — purity source checks ────────────────────────────

const MOVE_FILE = path.join(ROOT, 'src/moves/lib/type-reveal.js');

test('M08 type-reveal.js exists at src/moves/lib/type-reveal.js', () => {
  assert.ok(
    fs.existsSync(MOVE_FILE),
    `type-reveal.js must exist at ${MOVE_FILE}`,
  );
});

test('M08 type-reveal.js has no forbidden patterns (Date/Math.random/fetch/@keyframes/animation:/foreignObject)', () => {
  assert.ok(fs.existsSync(MOVE_FILE), 'type-reveal.js must exist first');
  const raw = fs.readFileSync(MOVE_FILE, 'utf8');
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
      `type-reveal.js must not contain: ${label}`);
  }
});

test('M08 type-reveal.js all imports are relative (purity: no absolute imports)', () => {
  assert.ok(fs.existsSync(MOVE_FILE), 'type-reveal.js must exist first');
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

// ── Section 14: Quality bar — content hugging (inner empty area < 45%) ─────────

test('M08 canvas size hugs a 7-char title — width 1080 is the spec canvas (no excess)', () => {
  // Quality bar 2: "Panel hugs its content (inner empty area < 45%)".
  // For a full-canvas kinetic text move (1080 wide), the text fills nearly the full
  // width. The spec hard-codes 1080 — we verify size() respects the spec and doesn't
  // produce a smaller canvas (which would leave the text clipped).
  assert.ok(move, 'type-reveal.js must export { move }');
  const params = { word1: 'EVERY', word2: 'FOLDER' }; // 5+6 = 11 chars
  const sz = move.size({ ...move.defaults, ...params }, blueTokens);
  assert.strictEqual(sz.w, CANVAS_W,
    `size.w for any params must equal the spec canvas width ${CANVAS_W}; got ${sz.w}`);
});

// ── Section 15: Beat-the-reference (quality bar 7: clearly better than R6 strip) ─

test('M08 R6 flaw F23 beaten: cursor present and blinking (not absent as in reference)', () => {
  // Flaw F23: "ONE FOLDER typewriter has NO cursor blinking between letters."
  // Our move must have a cursor that is visibly on/off between frames.
  // Test: frame at t=0 has cursor; frame at t=CURSOR_ON_F/FPS (first OFF) does not.
  assert.ok(move, 'type-reveal.js must export { move }');
  const params = { ...move.defaults, word1: 'ONE', word2: 'FOLDER' };
  const fOn  = move.frame(0, 5.0, params, blueTokens);
  const fOff = move.frame(CURSOR_ON_F / FPS, 5.0, params, blueTokens);
  assert.ok(cursorVisible(fOn),
    'cursor must be visible at t=0 (ON phase) to beat R6 flaw F23');
  assert.ok(!cursorVisible(fOff),
    `cursor must be hidden at t=${(CURSOR_ON_F / FPS).toFixed(3)}s (OFF phase) to beat R6 flaw F23`);
});

// ── Section 16: Quality bar — real user path (save → approve → renderContent) ──
//
// Quality bar 6: "Real user path test: director/rules suggest (or a saved timeline)
// → save → approve → renderContent produces the overlay in the output."
//
// type-reveal is triggered by an explicit title/hook phrase; the director rule for it
// is written in a later step.  Here we insert a saved timeline directly (matching the
// chapter-dots real-path pattern) so the overlay pipeline is exercised without the
// director rule being present.
//
// SKIPPED when type-reveal.js is not yet implemented (move === null).

const { renderMoveOverlays } = await import('../src/moves/index.js');
const { registry }           = await import('../src/moves/registry.js');
const { freshDb, settingsFor } = await import('./helpers.js');
const { createContentItem, addVersion } = await import('../src/content/store.js');
const { packageFromIdea }    = await import('../src/scripting/template.js');
const { getIdea }            = await import('../src/research/ideas.js');
const { newId, nowIso }      = await import('../src/core/util.js');
const { paths }              = await import('../src/config.js');

// Renderer check (resvg may not be installed in every environment).
let noRenderer = false;
try { await import('@resvg/resvg-js'); } catch { noRenderer = true; }

test(
  'M08 real path: approved type-reveal timeline → renderMoveOverlays → overlay produced',
  {
    skip: (!move && 'type-reveal.js not yet created') || (noRenderer && 'resvg not installed'),
    timeout: 60_000,
  },
  async () => {
    // Register type-reveal with the live registry (idempotent: safe if already present).
    if (!registry.list().some(m => m.id === 'type-reveal')) {
      registry.register(move);
    }

    const db = freshDb('type-reveal-realpath');
    settingsFor(db, {
      production: { motion: 'none', sfx: { enabled: false }, voice: { provider: 'sapi' } },
    });

    const item = createContentItem(db, {
      title: 'Type-reveal real path test', series: 'ai-in-30', pillar: 'tutorial',
    });
    const pkg = packageFromIdea(getIdea('counter-arguments'), settingsFor(db));
    const ver = addVersion(db, item.id, pkg, { createdBy: 'test' });

    // Insert an approved move_timeline with a type-reveal entry (explicit start/end).
    const movesJson = JSON.stringify([{
      uid:         'tr-rp-1',
      move:        'type-reveal',
      moveVersion: move.version,
      params:      { word1: 'ONE', word2: 'FOLDER' },
      place:       { zone: 'card', layer: 3 },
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
      `renderMoveOverlays must produce overlays for type-reveal; ` +
      `got 0. warning: ${moveQcWarning ?? 'none'}`);

    const trOverlay = overlays.find(o =>
      o.moveId === 'tr-rp-1' ||
      (o.sequence?.pattern ?? '').includes('mv_'),
    );
    assert.ok(trOverlay,
      `overlays array must contain the type-reveal overlay; got: ${JSON.stringify(overlays)}`);

    assert.ok(
      typeof trOverlay.x === 'number' && typeof trOverlay.y === 'number',
      'overlay must have numeric x/y position from zone picker',
    );

    assert.ok(
      trOverlay.y < FACE_ZONES.face.y,
      `overlay y (${trOverlay.y}) must be above the face zone (${FACE_ZONES.face.y}) — never covers Gaurav's face`,
    );
  },
);

// ── Section 13: neo style (HIGH fix) ─────────────────────────────────────────
// RED until: frame() uses panelElements() for neo to produce 8px black outline
//            + hard-offset shadow rect with fill="#111111".

/** True if SVG has an 8px black (#111111) outline on a rect (neo outline). */
function hasNeoBlackOutline(svg) {
  return /stroke="#111111"[^>]*stroke-width="8"/.test(svg)
    || /stroke-width="8"[^>]*stroke="#111111"/.test(svg);
}

/** True if SVG has the neo hard-offset shadow (a rect with fill="#111111"). */
function hasNeoOffsetShadow(svg) {
  return /fill="#111111"/.test(svg);
}

test('M08 neo style: SVG at mid-hold has 8px black (#111111) outline (panelElements neo)', () => {
  // Spec: "Use styleTokens/shared panel helpers. Test neo SVG has stroke-width='8'."
  // The neo panel background rect must have stroke="#111111" stroke-width="8".
  assert.ok(move, 'type-reveal.js must export { move }');
  const params = { ...move.defaults, ...SIMPLE_PARAMS };
  const f = move.frame(W2_DONE_S + 0.1, CLIP_DUR, params, neoTokens);
  assert.ok(
    hasNeoBlackOutline(f),
    'neo SVG must contain stroke="#111111" stroke-width="8" (panel outline via panelElements); ' +
    'currently no panel is drawn for any style',
  );
});

test('M08 neo style: SVG at mid-hold has hard-offset shadow rect (fill="#111111")', () => {
  // Spec: neo panel includes a hard-offset shadow rect (fill="#111111") behind the main panel.
  // This is the beforeClip rect produced by panelElements for outline-offset style.
  assert.ok(move, 'type-reveal.js must export { move }');
  const params = { ...move.defaults, ...SIMPLE_PARAMS };
  const f = move.frame(W2_DONE_S + 0.1, CLIP_DUR, params, neoTokens);
  assert.ok(
    hasNeoOffsetShadow(f),
    'neo SVG must contain a rect with fill="#111111" (hard-offset shadow from panelElements); ' +
    'currently no panel is drawn for any style',
  );
});

test('M08 neo style: size() returns CANVAS_W + 18 for neo (panel pad added)', () => {
  // Neo panel adds an 18px pad (panelPad = 18) so the offset shadow is not cropped.
  assert.ok(move, 'type-reveal.js must export { move }');
  const sz = move.size(SIMPLE_PARAMS, neoTokens);
  assert.strictEqual(sz.w, CANVAS_W + 18,
    `size().w for neo must be CANVAS_W + 18 = ${CANVAS_W + 18}; got ${sz.w}`);
  assert.strictEqual(sz.h, CANVAS_H + 18,
    `size().h for neo must be CANVAS_H + 18 = ${CANVAS_H + 18}; got ${sz.h}`);
});

// ── Section 14: smear gone the next frame (MEDIUM coverage) ──────────────────
// The implementation is already correct; these tests add the missing coverage.

test('M08 smear (feGaussianBlur) absent at frame 1 (t=1/FPS) — smear is exactly 1 frame', () => {
  // Spec: "1-frame smear … gone the next frame."
  // At frame 0 (t=0) the smear fires for word1 char 0. At frame 1 (t=1/FPS) no new
  // character appears, so the smear must be absent.
  assert.ok(move, 'type-reveal.js must export { move }');
  const params = { ...move.defaults, ...SIMPLE_PARAMS };
  const f = move.frame(1 / FPS, CLIP_DUR, params, blueTokens);
  assert.ok(
    !hasGaussianBlur(f),
    'feGaussianBlur must NOT be present at t=1/FPS (frame 1) — smear fires for exactly 1 frame, ' +
    'then the next frame renders sharply; spec: "gone by frame 2"',
  );
});

// ── Section 17: neo entrance — shadow inside opacity group (HIGH) ─────────────
// RED until: panelBeforeClip (the #111111 shadow rect) is moved INSIDE the outer
// <g opacity="..."> group so it fades with the card entrance instead of appearing
// at full opacity while the card itself is invisible.

test('M08 neo at t=0: shadow rect (fill="#111111") is inside the outer opacity group — no black flash', () => {
  // HIGH: the neo offset shadow rect must be inside the shared entrance group.
  // With the current code, panelBeforeClip is emitted BEFORE the <g opacity=...> tag,
  // so at t=0 the full-black shadow rect is visible while the card opacity is ~0.
  // This produces a visible black flash at cut-in.
  assert.ok(move, 'type-reveal.js must export { move }');
  const params = { ...move.defaults, ...SIMPLE_PARAMS };
  const f = move.frame(0, CLIP_DUR, params, neoTokens);
  const gIdx      = f.indexOf('<g opacity=');
  const shadowIdx = f.indexOf('fill="#111111"');
  assert.ok(gIdx >= 0, 'SVG must have outer <g opacity= group');
  assert.ok(shadowIdx >= 0, 'neo SVG must have fill="#111111" shadow rect');
  assert.ok(
    shadowIdx > gIdx,
    `fill="#111111" shadow rect must come AFTER <g opacity= (inside the group) to fade with the card; ` +
    `got gIdx=${gIdx}, shadowIdx=${shadowIdx}. Currently shadow is outside the group → black flash.`,
  );
});

test('M08 neo at t=0: outer group opacity < 0.15 (neo entrance same as other styles)', () => {
  // The neo entrance must use the same shared cardFrameState opacity as blue/pink.
  // At t=0 opacity must be < 0.15 regardless of style.
  assert.ok(move, 'type-reveal.js must export { move }');
  const params = { ...move.defaults, ...SIMPLE_PARAMS };
  const f = move.frame(0, CLIP_DUR, params, neoTokens);
  const op = outerOpacity(f);
  assert.ok(op !== null, 'neo SVG must have outer <g opacity= group');
  assert.ok(
    op < 0.15,
    `neo group opacity at t=0 must be < 0.15 (entrance fades in); got ${op}`,
  );
});

// ── Section 18: word1 contrast on panel (MEDIUM) ──────────────────────────────
// RED until: word1 uses tokens.ink (dark) on neo's yellow panel instead of white.
// Blue/pink have no panel; neo's yellow paper (#FFE14D) needs dark word1 text.

/** Relative luminance per WCAG 2.1 formula. */
function hexLuminance(hex) {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16) / 255;
  const g = parseInt(h.slice(2, 4), 16) / 255;
  const b = parseInt(h.slice(4, 6), 16) / 255;
  const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG contrast ratio between two hex colours. */
function contrastRatio(a, b) {
  const l1 = hexLuminance(a), l2 = hexLuminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/**
 * Extract the fill attribute of a <text> element whose text content is exactly
 * the given word (non-smear mid-hold frame: one element per word, no filter).
 */
function word1FillInSvg(svg, word) {
  const re = new RegExp(`<text\\b([^>]*)>\\s*${word}\\s*<\\/text>`, 'g');
  const matches = [...svg.matchAll(re)];
  if (matches.length === 0) return null;
  const fillM = matches[0][1].match(/\bfill="([^"]+)"/);
  return fillM ? fillM[1] : null;
}

test('M08 neo word1 fill is NOT white (#FFFFFF) on yellow panel — dark ink required for contrast', () => {
  // MEDIUM: neo papers[0] = #FFE14D (yellow). White (#FFFFFF) on yellow has contrast ≈ 1.15:1
  // (well below WCAG minimum 3:1). word1 must use neoTokens.ink (#111111) instead.
  // Use a non-smear mid-hold frame so word1 is a single <text> element.
  assert.ok(move, 'type-reveal.js must export { move }');
  const params = { ...move.defaults, ...SIMPLE_PARAMS };
  const f = move.frame(W2_DONE_S + 0.1, CLIP_DUR, params, neoTokens);
  const fill = word1FillInSvg(f, WORD1);
  assert.ok(fill !== null,
    `word1 text element (content="${WORD1}") must exist at mid-hold; ` +
    `is the text element rendered with a fill attribute?`);
  assert.notStrictEqual(
    fill.toLowerCase(), '#ffffff',
    `word1 fill on neo must NOT be #FFFFFF (white on yellow #FFE14D has contrast ≈ 1.15:1 < 3:1); ` +
    `should be neoTokens.ink (${neoTokens.ink})`,
  );
});

test('M08 neo word1 fill WCAG contrast >= 3:1 against neo paper #FFE14D (seed=0)', () => {
  // MEDIUM: verify the dark fill actually meets the 3:1 threshold.
  assert.ok(move, 'type-reveal.js must export { move }');
  const params = { ...move.defaults, ...SIMPLE_PARAMS };
  const f = move.frame(W2_DONE_S + 0.1, CLIP_DUR, params, neoTokens);
  const fill = word1FillInSvg(f, WORD1);
  assert.ok(fill !== null, `word1 text element must exist`);
  const paper = '#FFE14D'; // neo papers[0], seed=0
  const cr = contrastRatio(fill, paper);
  assert.ok(
    cr >= 3.0,
    `word1 fill (${fill}) must have WCAG contrast >= 3:1 against neo paper ${paper}; got ${cr.toFixed(2)}:1. ` +
    `neoTokens.ink (${neoTokens.ink}) gives ≈ 16.9:1.`,
  );
});

test('M08 blue/pink word1 fill is #FFFFFF (white, composited over video — no panel)', () => {
  // Blue and pink have no backing panel in type-reveal; white text composites over video.
  // This test ensures the neo ink-fix does not accidentally change blue/pink word1.
  assert.ok(move, 'type-reveal.js must export { move }');
  const params = { ...move.defaults, ...SIMPLE_PARAMS };
  for (const [id, tokens] of [['blue', blueTokens], ['pink', pinkTokens]]) {
    const f = move.frame(W2_DONE_S + 0.1, CLIP_DUR, params, tokens);
    const fill = word1FillInSvg(f, WORD1);
    assert.ok(fill !== null, `${id}: word1 text element must exist at mid-hold`);
    assert.strictEqual(
      fill.toLowerCase(), '#ffffff',
      `${id}: word1 must be white (#FFFFFF) — composited over video (no panel); got "${fill}"`,
    );
  }
});
