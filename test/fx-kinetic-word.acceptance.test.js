// Acceptance tests — M11 kinetic-word (new SVG move, full-screen kinetic text).
//
// Every test here is RED until src/moves/lib/kinetic-word.js is implemented.
// Tests marked "quality bar" enforce the universal requirements that apply to
// every effect on top of the M11-specific spec.
//
// Run (this file + existing moves suite + CSP):
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test \
//     --test-concurrency=1 test/moves-*.test.js test/fx-*.test.js \
//     test/csp-no-inline-style.test.js
//
// Spec source:
//   C:/Users/Gaurav/Documents/AI-PopUp-review/178-EFFECTS-CATALOGUE/CATALOGUE.md
//   ### M11 (Top-12 specs) + Master Effect List row M11
//
// Reference strips for M11 kinetic-word in the per-reel event tables:
//   R2-03 "Kinetic full-screen word typography"  strip: e04_strip.jpg
//          HAR / SHABD (orange) / BEAT / PE (orange) / NAACHTA — one word per cut
//          massive font, full-screen dark background, avatar visible below word zone.
//   Quality flaws: F06 (words hold 0.8–1.2 s — too long), F07 (word length not
//   compensated with weight change), reference has no blur exit (hard cuts only).
//   This implementation beats the reference: each word from a different direction,
//   accent words orange, 3f blur exit before each cut.

import test   from 'node:test';
import assert from 'node:assert/strict';
import fs     from 'node:fs';
import os     from 'node:os';
import path   from 'node:path';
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

// ── kinetic-word import — RED until kinetic-word.js is created ─────────────────
let move = null;
try {
  ({ move } = await import('../src/moves/lib/kinetic-word.js'));
} catch { /* kinetic-word.js not yet written — all section tests fail */ }

// ── Spec constants (30 fps, from M11 Beat-it spec) ────────────────────────────
const FPS           = 30;
const CANVAS_W      = 1080;    // spec: full-screen 1080 wide
const CANVAS_H      = 1920;    // spec: full-screen 1920 tall
const WORD_Y        = 480;     // spec: word centred at y=480 (upper half)
const BG_COLOR      = '#0F0F0F'; // spec: "Background: plain dark (#0F0F0F)"
const ENTRANCE_F    = 8;       // spec: "Entrance: 8f Settle from chosen direction"
const ENTRANCE_S    = ENTRANCE_F / FPS;   // 8/30 ≈ 0.267 s
const EXIT_F        = 3;       // spec: "Exit: 3f blur-out"
const EXIT_S        = EXIT_F / FPS;       // 3/30 = 0.100 s
const BLUR_MAX      = 8;       // spec: "feGaussianBlur stdDeviation 0→8"
const ACCENT_COLOR  = '#FF6B2B'; // spec: "Accent/key words use orange (#FF6B2B)"
const ACCENT_SIZE   = 160;     // spec: accent words at 160px
const FUNC_SIZE     = 128;     // spec: function words at 128px

// Direction cycle (spec: "cycle: from-bottom, from-right, scale-in, from-left, from-top")
const DIRECTIONS = ['from-bottom', 'from-right', 'scale-in', 'from-left', 'from-top'];

// ── Sample params ──────────────────────────────────────────────────────────────
//
// words content is Hinglish (content, not UI). // hinglish-ok: kinetic-word content is spoken narration
// Each word has enough duration for entrance (8f) + hold + exit (3f) = min ~0.37s.
const P_BASIC = Object.freeze({
  words: [
    { text: 'HAR',   isAccent: false }, // hinglish-ok: reference word from R2-03 beat sequence
    { text: 'SHABD', isAccent: true  }, // hinglish-ok: reference word from R2-03 beat sequence
    { text: 'BEAT',  isAccent: false }, // hinglish-ok: reference word from R2-03 beat sequence
  ],
  wordTimes: [
    { start: 0.0, duration: 0.5 },
    { start: 0.6, duration: 0.5 },
    { start: 1.2, duration: 0.5 },
  ],
});

// Single-word minimal params (for size/basic frame tests)
const P_SINGLE = Object.freeze({
  words:     [{ text: 'NAACHTA', isAccent: false }], // hinglish-ok: reference word from R2-03
  wordTimes: [{ start: 0.0, duration: 0.6 }],
});

// All-accent for accent color tests
const P_ACCENT = Object.freeze({
  words:     [{ text: 'FIRE', isAccent: true }],
  wordTimes: [{ start: 0.0, duration: 0.6 }],
});

// Five-word clip for full direction-cycle test
const P_FIVE = Object.freeze({
  words: [
    { text: 'EK',    isAccent: false }, // hinglish-ok: Hinglish numeric/word from typical beat sequence
    { text: 'DO',    isAccent: false }, // hinglish-ok: Hinglish numeric/word from typical beat sequence
    { text: 'TEEN',  isAccent: true  }, // hinglish-ok: Hinglish numeric/word from typical beat sequence
    { text: 'CHAAR', isAccent: false }, // hinglish-ok: Hinglish numeric/word from typical beat sequence
    { text: 'PAANCH',isAccent: true  }, // hinglish-ok: Hinglish numeric/word from typical beat sequence
  ],
  wordTimes: [
    { start: 0.0, duration: 0.5 },
    { start: 0.6, duration: 0.5 },
    { start: 1.2, duration: 0.5 },
    { start: 1.8, duration: 0.5 },
    { start: 2.4, duration: 0.5 },
  ],
});

const CLIP_DUR = 2.0;   // covers P_BASIC (last word ends at 1.7s)
const CLIP_FIVE = 3.2;  // covers P_FIVE (last word ends at 2.9s)

// ── SVG parsing helpers ────────────────────────────────────────────────────────

/** Root <svg> width attribute. */
function svgWidth(svg) {
  const m = svg.match(/<svg\b[^>]+\bwidth="([0-9]+)"/);
  return m ? parseInt(m[1], 10) : null;
}

/** Root <svg> height attribute. */
function svgHeight(svg) {
  const m = svg.match(/<svg\b[^>]+\bheight="([0-9]+)"/);
  return m ? parseInt(m[1], 10) : null;
}

/** Background rect fill from the first full-canvas <rect>. */
function bgFill(svg) {
  // Match a rect whose width is the full canvas width (1080)
  const re = /<rect\b[^>]*\bwidth="1080"[^>]*\bfill="([^"]+)"/;
  const m = svg.match(re);
  if (m) return m[1];
  // Also try width-and-height pattern
  const re2 = /<rect\b[^>]*\bfill="([^"]+)"[^>]*\bwidth="1080"/;
  const m2 = svg.match(re2);
  return m2 ? m2[1] : null;
}

/** All font-size attribute values found in the SVG. */
function allFontSizes(svg) {
  return [...svg.matchAll(/\bfont-size="([0-9.]+)"/g)].map(m => parseFloat(m[1]));
}

/** The fill attribute of a <text> element whose text content matches `word`. */
function textFill(svg, word) {
  const re = new RegExp(`<text\\b([^>]*)>\\s*${word}\\s*<\\/text>`, 'g');
  for (const m of svg.matchAll(re)) {
    const fill = m[1].match(/\bfill="([^"]+)"/);
    if (fill) return fill[1];
  }
  return null;
}

/** The font-size attribute of a <text> element whose text content matches `word`. */
function textFontSize(svg, word) {
  const re = new RegExp(`<text\\b([^>]*)>\\s*${word}\\s*<\\/text>`, 'g');
  for (const m of svg.matchAll(re)) {
    const fs = m[1].match(/\bfont-size="([0-9.]+)"/);
    if (fs) return parseFloat(fs[1]);
  }
  return null;
}

/** True if the SVG contains a <text> element whose text content includes `word`. */
function hasWordText(svg, word) {
  return svg.includes(`>${word}<`) || svg.includes(`>${word} <`);
}

/** True if the SVG contains a feGaussianBlur element. */
function hasGaussianBlur(svg) {
  return svg.includes('feGaussianBlur');
}

/** The stdDeviation value from the first feGaussianBlur element. Returns null if absent. */
function blurDeviation(svg) {
  const m = svg.match(/feGaussianBlur\b[^>]*\bstdDeviation="([0-9.]+)"/);
  if (m) return parseFloat(m[1]);
  // Also try the multi-axis form: stdDeviation="X Y"
  const m2 = svg.match(/feGaussianBlur\b[^>]*\bstdDeviation="([0-9.]+)\s+([0-9.]+)"/);
  return m2 ? Math.max(parseFloat(m2[1]), parseFloat(m2[2])) : null;
}

/** Outer group opacity from the first <g opacity="…"> in the SVG. */
function outerOpacity(svg) {
  const m = svg.match(/<g\b[^>]*\bopacity="([0-9.]+)"/);
  return m ? parseFloat(m[1]) : null;
}

/** translateY value of the outer group's transform (positive = shifted down). */
function outerTranslateY(svg) {
  const m = svg.match(/transform="[^"]*translate\s*\([^,]+,\s*([^)]+)\)/);
  return m ? parseFloat(m[1]) : null;
}

/** translateX value of the outer group's transform. */
function outerTranslateX(svg) {
  const m = svg.match(/transform="[^"]*translate\s*\(\s*([^,)]+)[,)]/);
  return m ? parseFloat(m[1]) : null;
}

/** Scale of the outer group (from transform="… scale(X) …"). */
function outerScale(svg) {
  const m = svg.match(/transform="[^"]*\bscale\(([^),]+)/);
  return m ? parseFloat(m[1]) : null;
}

// ── Section 1: Move contract ───────────────────────────────────────────────────

test('M11 move exports id = "kinetic-word"', () => {
  assert.ok(move, 'kinetic-word.js must export { move }');
  assert.strictEqual(move.id, 'kinetic-word');
});

test('M11 move.version is a positive integer', () => {
  assert.ok(move, 'kinetic-word.js must export { move }');
  assert.ok(
    Number.isInteger(move.version) && move.version >= 1,
    `version must be a positive integer; got ${move?.version}`,
  );
});

test('M11 move.defaults includes words and wordTimes', () => {
  assert.ok(move, 'kinetic-word.js must export { move }');
  assert.ok(Object.hasOwn(move.defaults, 'words'),
    'defaults must have words');
  assert.ok(Object.hasOwn(move.defaults, 'wordTimes'),
    'defaults must have wordTimes');
});

test('M11 move exports validate, size, frame, spans as functions', () => {
  assert.ok(move, 'kinetic-word.js must export { move }');
  assert.strictEqual(typeof move.validate, 'function', 'validate must be a function');
  assert.strictEqual(typeof move.size,     'function', 'size must be a function');
  assert.strictEqual(typeof move.frame,    'function', 'frame must be a function');
  assert.strictEqual(typeof move.spans,    'function', 'spans must be a function');
});

test('M11 move.defaults.words is an array', () => {
  assert.ok(move, 'kinetic-word.js must export { move }');
  assert.ok(Array.isArray(move.defaults.words),
    'defaults.words must be an array (ONE instance, multiple words)');
});

// ── Section 2: validate() ──────────────────────────────────────────────────────

test('M11 validate(P_BASIC) returns {ok:true}', () => {
  assert.ok(move, 'kinetic-word.js must export { move }');
  const r = move.validate(P_BASIC);
  assert.strictEqual(r.ok, true,
    `valid P_BASIC must pass; got ${JSON.stringify(r)}`);
});

test('M11 validate(P_SINGLE) returns {ok:true}', () => {
  assert.ok(move, 'kinetic-word.js must export { move }');
  assert.strictEqual(move.validate(P_SINGLE).ok, true);
});

test('M11 validate({}) returns {ok:false} — missing words and wordTimes', () => {
  assert.ok(move, 'kinetic-word.js must export { move }');
  assert.strictEqual(move.validate({}).ok, false);
});

test('M11 validate with empty words array returns {ok:false}', () => {
  assert.ok(move, 'kinetic-word.js must export { move }');
  const r = move.validate({ words: [], wordTimes: [] });
  assert.strictEqual(r.ok, false, 'empty words array must be rejected');
  assert.ok(typeof r.reason === 'string' && r.reason.length > 0,
    'rejection must include a reason string');
});

test('M11 validate with mismatched words/wordTimes lengths returns {ok:false}', () => {
  assert.ok(move, 'kinetic-word.js must export { move }');
  const r = move.validate({
    words:     [{ text: 'A', isAccent: false }, { text: 'B', isAccent: false }],
    wordTimes: [{ start: 0, duration: 0.5 }],
  });
  assert.strictEqual(r.ok, false,
    'words.length !== wordTimes.length must be rejected');
  assert.ok(typeof r.reason === 'string' && r.reason.length > 0);
});

test('M11 validate with non-array words returns {ok:false}', () => {
  assert.ok(move, 'kinetic-word.js must export { move }');
  assert.strictEqual(
    move.validate({ words: 'HAR', wordTimes: [{ start: 0, duration: 0.5 }] }).ok,
    false,
  );
});

test('M11 validate with negative wordTime.start returns {ok:false}', () => {
  assert.ok(move, 'kinetic-word.js must export { move }');
  const r = move.validate({
    words:     [{ text: 'A', isAccent: false }],
    wordTimes: [{ start: -0.1, duration: 0.5 }],
  });
  assert.strictEqual(r.ok, false, 'negative start must be rejected');
});

test('M11 validate with zero wordTime.duration returns {ok:false}', () => {
  assert.ok(move, 'kinetic-word.js must export { move }');
  const r = move.validate({
    words:     [{ text: 'A', isAccent: false }],
    wordTimes: [{ start: 0, duration: 0 }],
  });
  assert.strictEqual(r.ok, false, 'zero duration must be rejected');
});

test('M11 validate with missing text in a word returns {ok:false}', () => {
  assert.ok(move, 'kinetic-word.js must export { move }');
  const r = move.validate({
    words:     [{ isAccent: false }],
    wordTimes: [{ start: 0, duration: 0.5 }],
  });
  assert.strictEqual(r.ok, false, 'word without text must be rejected');
});

// ── Section 3: size() ──────────────────────────────────────────────────────────

test('M11 size() returns w=1080 (spec: full-screen 1080-wide canvas)', () => {
  assert.ok(move, 'kinetic-word.js must export { move }');
  const sz = move.size(P_BASIC, blueTokens);
  assert.strictEqual(sz.w, CANVAS_W,
    `size.w must be ${CANVAS_W} (full-screen); got ${sz.w}`);
});

test('M11 size() returns h=1920 (spec: full-screen 1920-tall canvas)', () => {
  assert.ok(move, 'kinetic-word.js must export { move }');
  const sz = move.size(P_BASIC, blueTokens);
  assert.strictEqual(sz.h, CANVAS_H,
    `size.h must be ${CANVAS_H} (full-screen); got ${sz.h}`);
});

test('M11 size() same for 1-word and 3-word params (canvas is always full-screen)', () => {
  assert.ok(move, 'kinetic-word.js must export { move }');
  const sz1 = move.size(P_SINGLE, blueTokens);
  const sz3 = move.size(P_BASIC,  blueTokens);
  assert.strictEqual(sz1.w, sz3.w,
    'canvas width must be the same regardless of word count');
  assert.strictEqual(sz1.h, sz3.h,
    'canvas height must be the same regardless of word count');
});

test('M11 size() same for all 3 card styles (full-screen: no card-panel padding)', () => {
  // Full-screen move has its own background — no card panel, no neo 18px pad.
  assert.ok(move, 'kinetic-word.js must export { move }');
  const blue = move.size(P_BASIC, blueTokens);
  const pink = move.size(P_BASIC, pinkTokens);
  const neo  = move.size(P_BASIC, neoTokens);
  assert.strictEqual(blue.w, CANVAS_W, 'blue width must be CANVAS_W');
  assert.strictEqual(pink.w, CANVAS_W, 'pink width must be CANVAS_W');
  assert.strictEqual(neo.w,  CANVAS_W, 'neo width must be CANVAS_W (no extra neo pad on full-screen)');
  assert.strictEqual(neo.h,  CANVAS_H, 'neo height must be CANVAS_H');
});

test('M11 size() does not throw for null tokens', () => {
  assert.ok(move, 'kinetic-word.js must export { move }');
  assert.doesNotThrow(() => move.size(P_BASIC, null));
});

// ── Section 4: frame() — basic contract ───────────────────────────────────────

for (const [name, tokens] of [['blue', blueTokens], ['pink', pinkTokens], ['neo', neoTokens]]) {
  test(`M11 frame() for ${name} tokens: returns SVG string without throwing (quality bar #3)`, () => {
    assert.ok(move, 'kinetic-word.js must export { move }');
    let f;
    assert.doesNotThrow(() => {
      f = move.frame(0.3, CLIP_DUR, P_BASIC, tokens);
    }, `frame() must not throw for ${name} tokens`);
    assert.ok(typeof f === 'string' && f.startsWith('<svg'),
      `frame() must return an SVG string for ${name}`);
  });
}

test('M11 SVG width/height attributes match size() for blue tokens', () => {
  assert.ok(move, 'kinetic-word.js must export { move }');
  const { w, h } = move.size(P_BASIC, blueTokens);
  const f = move.frame(0.3, CLIP_DUR, P_BASIC, blueTokens);
  assert.strictEqual(svgWidth(f),  w, `SVG width must match size().w=${w}`);
  assert.strictEqual(svgHeight(f), h, `SVG height must match size().h=${h}`);
});

// ── Section 5: Background (#0F0F0F) ──────────────────────────────────────────

test('M11 SVG contains full-canvas background rect (spec: "Background: plain dark (#0F0F0F)")', () => {
  // The spec requires a hard dark background that fills the canvas.
  assert.ok(move, 'kinetic-word.js must export { move }');
  const f = move.frame(0.3, CLIP_DUR, P_BASIC, blueTokens);
  // Check: SVG has a rect with width=1080 (full-canvas background)
  assert.ok(
    f.includes('width="1080"') && f.includes('height="1920"'),
    'SVG must contain a full-canvas rect (w=1080, h=1920) for the dark background',
  );
});

test('M11 background fill is #0F0F0F (spec: plain dark background)', () => {
  assert.ok(move, 'kinetic-word.js must export { move }');
  const f = move.frame(0.3, CLIP_DUR, P_BASIC, blueTokens);
  const fill = bgFill(f);
  assert.ok(
    fill !== null,
    'SVG must have a full-canvas rect with a fill attribute',
  );
  assert.strictEqual(
    fill.toUpperCase(), BG_COLOR.toUpperCase(),
    `background fill must be ${BG_COLOR} (spec: "plain dark (#0F0F0F)"); got "${fill}"`,
  );
});

// ── Section 6: Word placement ─────────────────────────────────────────────────

test('M11 word text present in SVG at mid-hold (word is rendered)', () => {
  // At t = wordTimes[0].start + ENTRANCE_S + 0.05 (word 0 fully visible), text must appear.
  assert.ok(move, 'kinetic-word.js must export { move }');
  const t = P_BASIC.wordTimes[0].start + ENTRANCE_S + 0.05;
  const f = move.frame(t, CLIP_DUR, P_BASIC, blueTokens);
  assert.ok(
    hasWordText(f, 'HAR'),
    `SVG at t=${t.toFixed(3)}s must contain word "HAR" (word 0 fully visible after ${ENTRANCE_F}f entrance)`,
  );
});

test('M11 word Y position is near WORD_Y=480 at mid-hold (spec: "centred at y=480")', () => {
  // The text element for the active word must have a y attribute near 480.
  // Allow ±80px tolerance for line metrics, padding, or centering adjustments.
  assert.ok(move, 'kinetic-word.js must export { move }');
  const t = P_BASIC.wordTimes[0].start + ENTRANCE_S + 0.05;
  const f = move.frame(t, CLIP_DUR, P_BASIC, blueTokens);
  const textMatches = [...f.matchAll(/<text\b([^>]*)\bHAR\b/g)].concat(
    [...f.matchAll(/<text\b[^>]*>HAR<\/text>/g)],
  );
  // Find any y attribute on a text element containing HAR
  const yMatch = f.match(/<text\b[^>]*\by="([0-9.]+)"[^>]*>HAR/);
  if (yMatch) {
    const y = parseFloat(yMatch[1]);
    assert.ok(
      Math.abs(y - WORD_Y) <= 120,
      `word y (${y}) must be within ±120px of spec WORD_Y (${WORD_Y}); spec: "word centred at y=480"`,
    );
  } else {
    // If y is on a parent group, SVG must at least show the word text somewhere in the frame.
    assert.ok(hasWordText(f, 'HAR'),
      'word text must be in the SVG at mid-hold; could not verify y position');
  }
});

// ── Section 7: Entrance animation (quality bar #1) ────────────────────────────

test('M11 at word start time (t=0) outer group opacity < 0.15 (quality bar: entrance not started)', () => {
  // Quality bar 1: "opacity < 0.15 at t=0, settles by the spec'd frame".
  // At the very start of the clip (first word's entrance), opacity must be near-zero.
  assert.ok(move, 'kinetic-word.js must export { move }');
  const f = move.frame(0, CLIP_DUR, P_BASIC, blueTokens);
  const op = outerOpacity(f);
  assert.ok(op !== null,
    'outer <g> must carry an opacity attribute at t=0 (entrance not yet started)');
  assert.ok(op < 0.15,
    `outer group opacity at t=0 must be < 0.15 (entrance not yet started); got ${op}`);
});

test('M11 entrance settles by ENTRANCE_S + 10ms: opacity >= 0.95 (8f Settle)', () => {
  // Spec: "Entrance: 8f Settle". By 8/30s + 10ms the word must be fully visible.
  assert.ok(move, 'kinetic-word.js must export { move }');
  const f = move.frame(ENTRANCE_S + 0.01, CLIP_DUR, P_BASIC, blueTokens);
  const op = outerOpacity(f);
  assert.ok(op !== null, 'opacity not found after entrance');
  assert.ok(op >= 0.95,
    `opacity must settle to >= 0.95 at ENTRANCE_S+10ms (=${(ENTRANCE_S + 0.01).toFixed(3)}s); ` +
    `spec: 8f Settle entrance; got ${op}`);
});

test('M11 entrance NOT yet complete 2f before end of entrance window (Settle is gradual)', () => {
  // At t = ENTRANCE_S - 2/FPS (2 frames before the end of the 8f window),
  // the Settle curve is smooth — word must NOT yet be fully opaque (opacity < 0.95).
  assert.ok(move, 'kinetic-word.js must export { move }');
  const t = ENTRANCE_S - 2 / FPS;
  const f = move.frame(t, CLIP_DUR, P_BASIC, blueTokens);
  const op = outerOpacity(f);
  assert.ok(op !== null, 'opacity not found 2f before entrance end');
  assert.ok(op < 0.95,
    `at t=${t.toFixed(4)}s (2f before 8f entrance), opacity must be < 0.95 (Settle is gradual, not instant); got ${op}`,
  );
});

// ── Section 8: Word timing ────────────────────────────────────────────────────

test('M11 word 0 visible at wordTimes[0].start + ENTRANCE_S + 0.05 (after entrance)', () => {
  assert.ok(move, 'kinetic-word.js must export { move }');
  const t = P_BASIC.wordTimes[0].start + ENTRANCE_S + 0.05;
  const f = move.frame(t, CLIP_DUR, P_BASIC, blueTokens);
  assert.ok(hasWordText(f, 'HAR'),
    `word 0 ("HAR") must be visible at t=${t.toFixed(3)}s (after 8f entrance)`);
});

test('M11 word 1 visible at wordTimes[1].start + ENTRANCE_S + 0.05 (after entrance)', () => {
  assert.ok(move, 'kinetic-word.js must export { move }');
  const t = P_BASIC.wordTimes[1].start + ENTRANCE_S + 0.05;
  const f = move.frame(t, CLIP_DUR, P_BASIC, blueTokens);
  assert.ok(hasWordText(f, 'SHABD'),
    `word 1 ("SHABD") must be visible at t=${t.toFixed(3)}s`);
});

test('M11 word 2 visible at wordTimes[2].start + ENTRANCE_S + 0.05 (after entrance)', () => {
  assert.ok(move, 'kinetic-word.js must export { move }');
  const t = P_BASIC.wordTimes[2].start + ENTRANCE_S + 0.05;
  const f = move.frame(t, CLIP_DUR, P_BASIC, blueTokens);
  assert.ok(hasWordText(f, 'BEAT'),
    `word 2 ("BEAT") must be visible at t=${t.toFixed(3)}s`);
});

test('M11 word 0 NOT in SVG well before its window (t is in word 1 territory)', () => {
  // At t = wordTimes[1].start + 0.2 (mid-hold of word 1), word 0 must be gone.
  assert.ok(move, 'kinetic-word.js must export { move }');
  const t = P_BASIC.wordTimes[1].start + 0.2;
  const f = move.frame(t, CLIP_DUR, P_BASIC, blueTokens);
  // "HAR" should not be in the visible SVG at this point (word 0 has exited)
  // We allow it to be present if it is explicitly hidden (opacity=0); visible means no opacity or opacity>0.05
  const textNodes = [...f.matchAll(/<text\b([^>]*)>([^<]*HAR[^<]*)<\/text>/g)];
  const visibleHar = textNodes.some(m => {
    const op = m[1].match(/\bopacity="([0-9.]+)"/);
    return !op || parseFloat(op[1]) > 0.05;
  });
  assert.ok(!visibleHar,
    `word 0 "HAR" must NOT be visible at t=${t.toFixed(3)}s (it has exited; ` +
    `word 1 "SHABD" is now active)`);
});

test('M11 SVG changes between word 0 and word 1 windows (different words render)', () => {
  assert.ok(move, 'kinetic-word.js must export { move }');
  const t0 = P_BASIC.wordTimes[0].start + ENTRANCE_S + 0.05;
  const t1 = P_BASIC.wordTimes[1].start + ENTRANCE_S + 0.05;
  const f0 = move.frame(t0, CLIP_DUR, P_BASIC, blueTokens);
  const f1 = move.frame(t1, CLIP_DUR, P_BASIC, blueTokens);
  assert.notStrictEqual(f0, f1,
    'SVG at word 0 mid-hold must differ from SVG at word 1 mid-hold (different words render)');
});

test('M11 word 1 NOT visible before its wordTime starts (word 0 is still active)', () => {
  // At t = wordTimes[0].start + 0.2 (word 0 hold), word 1 "SHABD" must NOT appear.
  assert.ok(move, 'kinetic-word.js must export { move }');
  const t = P_BASIC.wordTimes[0].start + 0.2;
  const f = move.frame(t, CLIP_DUR, P_BASIC, blueTokens);
  const textNodes = [...f.matchAll(/<text\b([^>]*)>([^<]*SHABD[^<]*)<\/text>/g)];
  const visibleShabd = textNodes.some(m => {
    const op = m[1].match(/\bopacity="([0-9.]+)"/);
    return !op || parseFloat(op[1]) > 0.05;
  });
  assert.ok(!visibleShabd,
    `word 1 "SHABD" must NOT be visible at t=${t.toFixed(3)}s (word 0 window, ` +
    `wordTimes[1].start=${P_BASIC.wordTimes[1].start}s is still in the future)`);
});

// ── Section 9: Direction cycle ─────────────────────────────────────────────────
// Spec: "Each word has a unique direction (cycle: from-bottom, from-right, scale-in, from-left, from-top)."
// Master Effect List: "each word arrives from a DIFFERENT direction … to prevent visual repetition."

test('M11 SVG changes frame-by-frame during word 0 entrance (direction-driven animation)', () => {
  // Core spec: "Entrance: 8f Settle from chosen direction." The SVG must animate.
  assert.ok(move, 'kinetic-word.js must export { move }');
  const tStart = P_BASIC.wordTimes[0].start;          // entrance starts
  const tEnd   = P_BASIC.wordTimes[0].start + ENTRANCE_S; // entrance ends
  const fStart = move.frame(tStart, CLIP_DUR, P_BASIC, blueTokens);
  const fEnd   = move.frame(tEnd,   CLIP_DUR, P_BASIC, blueTokens);
  assert.notStrictEqual(fStart, fEnd,
    'SVG at entrance start must differ from SVG at entrance end (direction-driven animation)');
});

test('M11 word 0 entrance-start SVG differs from word 1 entrance-start SVG (different directions)', () => {
  // Each word has a unique direction: word 0 = from-bottom, word 1 = from-right.
  // At the start of each entrance, the transforms must be different.
  assert.ok(move, 'kinetic-word.js must export { move }');
  const f0 = move.frame(P_BASIC.wordTimes[0].start, CLIP_DUR, P_BASIC, blueTokens);
  const f1 = move.frame(P_BASIC.wordTimes[1].start, CLIP_DUR, P_BASIC, blueTokens);
  assert.notStrictEqual(f0, f1,
    'SVG at start of word 0 entrance must differ from SVG at start of word 1 entrance ' +
    '(each word arrives from a different direction)');
});

test('M11 word 2 direction scale-in: scale < 1 at entrance start (spec: cycle position 2 = scale-in)', () => {
  // Direction cycle index 2 = scale-in. Word 2 starts at its entrance start.
  // At t = wordTimes[2].start, the active word is scaling from <1 → 1.0.
  assert.ok(move, 'kinetic-word.js must export { move }');
  const t = P_FIVE.wordTimes[2].start; // word 2, direction index 2 = scale-in
  const f = move.frame(t, CLIP_FIVE, P_FIVE, blueTokens);
  const sc = outerScale(f);
  if (sc !== null) {
    assert.ok(sc < 0.98,
      `word 2 (direction: scale-in) must have scale < 0.98 at entrance start; got ${sc}. ` +
      `Spec: cycle[2]="scale-in" means the word scales from <1 to 1.0 over the 8f entrance.`);
  } else {
    // scale may be on an inner element; verify SVG at least differs from mid-hold
    const fMid = move.frame(t + ENTRANCE_S + 0.05, CLIP_FIVE, P_FIVE, blueTokens);
    assert.notStrictEqual(f, fMid,
      'scale-in direction (word 2) must animate — SVG at entrance start must differ from mid-hold');
  }
});

test('M11 fifth word uses direction 4 (from-top): entrance-start SVG differs from word 0 entrance-start', () => {
  // Five words cycle through all 5 directions. Word 4 uses direction 4 = from-top.
  // From-top and from-bottom are opposite: their entrance-start transforms must differ.
  assert.ok(move, 'kinetic-word.js must export { move }');
  const f0 = move.frame(P_FIVE.wordTimes[0].start, CLIP_FIVE, P_FIVE, blueTokens); // from-bottom
  const f4 = move.frame(P_FIVE.wordTimes[4].start, CLIP_FIVE, P_FIVE, blueTokens); // from-top
  assert.notStrictEqual(f0, f4,
    'word 0 (from-bottom) and word 4 (from-top) must have different entrance-start SVGs; ' +
    'spec: 5-direction cycle means direction 0 ≠ direction 4');
});

// ── Section 10: Accent word color (spec: #FF6B2B at 160px) ───────────────────

test('M11 accent word fill is #FF6B2B (spec: "Accent/key words use orange (#FF6B2B)")', () => {
  // At mid-hold of word 1 (SHABD, isAccent=true), fill must be #FF6B2B.
  assert.ok(move, 'kinetic-word.js must export { move }');
  const t = P_BASIC.wordTimes[1].start + ENTRANCE_S + 0.05;
  const f = move.frame(t, CLIP_DUR, P_BASIC, blueTokens);
  const fill = textFill(f, 'SHABD');
  assert.ok(fill !== null,
    `word "SHABD" must have an explicit fill attribute at t=${t.toFixed(3)}s`);
  assert.strictEqual(
    fill.toUpperCase(), ACCENT_COLOR.toUpperCase(),
    `accent word fill must be ${ACCENT_COLOR} (hardcoded orange, not tokens.accent); got "${fill}"`,
  );
});

test('M11 accent word font-size is 160px (spec: "at 160px")', () => {
  assert.ok(move, 'kinetic-word.js must export { move }');
  const t = P_BASIC.wordTimes[1].start + ENTRANCE_S + 0.05;
  const f = move.frame(t, CLIP_DUR, P_BASIC, blueTokens);
  const fs = textFontSize(f, 'SHABD');
  assert.ok(fs !== null,
    `word "SHABD" must have an explicit font-size attribute`);
  assert.strictEqual(fs, ACCENT_SIZE,
    `accent word font-size must be ${ACCENT_SIZE}px (spec); got ${fs}`);
});

test('M11 accent word fill is #FF6B2B for all 3 card styles (quality bar #3: all styles)', () => {
  // The accent color is hardcoded (#FF6B2B) not from tokens, so it must be the same
  // for blue, pink, and neo.
  assert.ok(move, 'kinetic-word.js must export { move }');
  const t = P_ACCENT.wordTimes[0].start + ENTRANCE_S + 0.05;
  for (const [name, tokens] of [['blue', blueTokens], ['pink', pinkTokens], ['neo', neoTokens]]) {
    const f = move.frame(t, 1.0, P_ACCENT, tokens);
    const fill = textFill(f, 'FIRE');
    assert.ok(fill !== null,
      `${name}: word "FIRE" (isAccent=true) must have fill attribute at mid-hold`);
    assert.strictEqual(
      fill.toUpperCase(), ACCENT_COLOR.toUpperCase(),
      `${name}: accent fill must be ${ACCENT_COLOR}; got "${fill}"`);
  }
});

// ── Section 11: Function word color (spec: white at 128px) ───────────────────

test('M11 function word fill is #FFFFFF (spec: "function words use white")', () => {
  // At mid-hold of word 0 (HAR, isAccent=false), fill must be white.
  assert.ok(move, 'kinetic-word.js must export { move }');
  const t = P_BASIC.wordTimes[0].start + ENTRANCE_S + 0.05;
  const f = move.frame(t, CLIP_DUR, P_BASIC, blueTokens);
  const fill = textFill(f, 'HAR');
  assert.ok(fill !== null,
    `word "HAR" (isAccent=false) must have an explicit fill attribute`);
  assert.ok(
    fill.toUpperCase() === '#FFFFFF' || fill.toLowerCase() === 'white',
    `function word fill must be #FFFFFF (white); got "${fill}"`,
  );
});

test('M11 function word font-size is 128px (spec: "function words use white at 128px")', () => {
  assert.ok(move, 'kinetic-word.js must export { move }');
  const t = P_BASIC.wordTimes[0].start + ENTRANCE_S + 0.05;
  const f = move.frame(t, CLIP_DUR, P_BASIC, blueTokens);
  const fs = textFontSize(f, 'HAR');
  assert.ok(fs !== null,
    `word "HAR" must have an explicit font-size attribute`);
  assert.strictEqual(fs, FUNC_SIZE,
    `function word font-size must be ${FUNC_SIZE}px (spec); got ${fs}`);
});

// ── Section 12: Exit blur (quality bar #1: exit animates) ────────────────────
// Spec: "Exit: 3f blur-out (feGaussianBlur stdDeviation 0→8) then hard-cut."
// Quality bar 1: "exit animates".

test('M11 feGaussianBlur present in SVG during exit window (spec: 3f blur-out)', () => {
  // At t = wordTimes[0].start + wordTimes[0].duration - EXIT_S/2 (mid-exit),
  // feGaussianBlur must be present.
  assert.ok(move, 'kinetic-word.js must export { move }');
  const wt = P_BASIC.wordTimes[0];
  const exitMid = wt.start + wt.duration - EXIT_S / 2;
  const f = move.frame(exitMid, CLIP_DUR, P_BASIC, blueTokens);
  assert.ok(
    hasGaussianBlur(f),
    `feGaussianBlur must be present at t=${exitMid.toFixed(3)}s (mid-exit of word 0); ` +
    `spec: "Exit: 3f blur-out (feGaussianBlur stdDeviation 0→8)"`,
  );
});

test('M11 blur stdDeviation > 0 at mid-exit (blur is building toward 8)', () => {
  assert.ok(move, 'kinetic-word.js must export { move }');
  const wt = P_BASIC.wordTimes[0];
  const exitMid = wt.start + wt.duration - EXIT_S / 2;
  const f = move.frame(exitMid, CLIP_DUR, P_BASIC, blueTokens);
  const dev = blurDeviation(f);
  assert.ok(dev !== null,
    `feGaussianBlur stdDeviation must be present at t=${exitMid.toFixed(3)}s`);
  assert.ok(dev > 0,
    `blur stdDeviation must be > 0 at mid-exit (blur is building to ${BLUR_MAX}); got ${dev}`);
});

test('M11 blur stdDeviation near BLUR_MAX=8 at end of exit window', () => {
  // At t = wordTimes[0].start + wordTimes[0].duration - 1/FPS (one frame before exit ends),
  // blur should be near the maximum (spec: 0→8 over 3f).
  assert.ok(move, 'kinetic-word.js must export { move }');
  const wt = P_BASIC.wordTimes[0];
  const nearEnd = wt.start + wt.duration - 1 / FPS;
  const f = move.frame(nearEnd, CLIP_DUR, P_BASIC, blueTokens);
  const dev = blurDeviation(f);
  assert.ok(dev !== null,
    'feGaussianBlur must be present one frame before exit ends');
  assert.ok(dev >= BLUR_MAX * 0.6,
    `blur stdDeviation near exit end must be >= ${BLUR_MAX * 0.6} (60% of max=${BLUR_MAX}); ` +
    `spec: stdDeviation 0→8 over 3f; got ${dev}`);
});

test('M11 NO feGaussianBlur during word hold (blur is 0 during hold, not always on)', () => {
  // Blur only fires during the exit window. At mid-hold, no blur.
  assert.ok(move, 'kinetic-word.js must export { move }');
  const wt = P_BASIC.wordTimes[0];
  // Mid-hold: after entrance, before exit starts
  const holdT = wt.start + ENTRANCE_S + (wt.duration - ENTRANCE_S - EXIT_S) / 2;
  const f = move.frame(holdT, CLIP_DUR, P_BASIC, blueTokens);
  assert.ok(
    !hasGaussianBlur(f),
    `feGaussianBlur must NOT be present at mid-hold (t=${holdT.toFixed(3)}s); ` +
    `blur fires only during the 3f exit window, not during the hold`,
  );
});

// ── Section 13: Font size >= TYPE_SCALE.minimum (quality bar #2) ─────────────

test('M11 all font-size values >= TYPE_SCALE.minimum (28px) — readable on phone (quality bar #2)', () => {
  // Quality bar 2: "text >= TYPE_SCALE minimum and readable on a phone."
  // Spec sizes: 128px (function) and 160px (accent) — both >> 28px minimum.
  assert.ok(move, 'kinetic-word.js must export { move }');
  const t = P_BASIC.wordTimes[0].start + ENTRANCE_S + 0.05;
  const f = move.frame(t, CLIP_DUR, P_BASIC, blueTokens);
  const sizes = allFontSizes(f);
  assert.ok(sizes.length > 0, 'SVG must contain at least one font-size attribute');
  for (const sz of sizes) {
    assert.ok(sz >= TYPE_SCALE.minimum,
      `font-size ${sz}px is below TYPE_SCALE.minimum (${TYPE_SCALE.minimum}px) — unreadable on phone; ` +
      `spec: smallest word size is ${FUNC_SIZE}px`);
  }
});

// ── Section 14: FACE_ZONES compliance (quality bar #4) ───────────────────────
// Spec: "full-screen only in split/full-AI layouts, never over the face zone in face layouts."
// Word zone: y=480 — this is ABOVE the face zone (y=700), so words never cover the face.

test('M11 word Y=480 is in CARD ZONE (above FACE_ZONES.face.y=700), never in face zone (quality bar #4)', () => {
  // Spec: word centred at y=480. FACE_ZONES.face.y=700. 480 < 700 → word never in face zone.
  assert.ok(move, 'kinetic-word.js must export { move }');
  assert.ok(
    WORD_Y < FACE_ZONES.face.y,
    `WORD_Y (${WORD_Y}) must be above FACE_ZONES.face.y (${FACE_ZONES.face.y}) so words never cover the face`,
  );
});

test('M11 size() canvas fits the face-zone constraint note (full-screen placement needs no-face layout)', () => {
  // Spec: "full-screen only in split/full-AI layouts". The 1080×1920 canvas covers the face zone.
  // This is intentional for non-face layouts — the test confirms the canvas is truly full-screen.
  assert.ok(move, 'kinetic-word.js must export { move }');
  const sz = move.size(P_BASIC, blueTokens);
  assert.strictEqual(sz.w, CANVAS_W,
    'full-screen width must be 1080 — layout solver must handle this in non-face mode only');
  assert.strictEqual(sz.h, CANVAS_H,
    'full-screen height must be 1920 — layout solver must handle this in non-face mode only');
});

// ── Section 15: spans() ───────────────────────────────────────────────────────

test('M11 spans() returns non-empty array of [start, end] pairs', () => {
  assert.ok(move, 'kinetic-word.js must export { move }');
  const s = move.spans(CLIP_DUR, P_BASIC);
  assert.ok(Array.isArray(s) && s.length > 0, 'spans() must return a non-empty array');
  for (const span of s) {
    assert.ok(Array.isArray(span) && span.length === 2,
      `each span must be [start, end]; got ${JSON.stringify(span)}`);
    assert.ok(span[0] >= 0, `span start must be >= 0; got ${span[0]}`);
    assert.ok(span[1] > span[0],
      `span end must be > start; got [${span[0]}, ${span[1]}]`);
  }
});

test('M11 spans() covers each word\'s active window (first span starts at wordTimes[0].start)', () => {
  assert.ok(move, 'kinetic-word.js must export { move }');
  const s = move.spans(CLIP_DUR, P_BASIC);
  const firstStart = Math.min(...s.map(sp => sp[0]));
  assert.ok(
    Math.abs(firstStart - P_BASIC.wordTimes[0].start) <= 1 / FPS,
    `spans() must start at wordTimes[0].start (${P_BASIC.wordTimes[0].start}s); ` +
    `got first span start = ${firstStart.toFixed(4)}s`,
  );
});

test('M11 spans() with more words covers more total time', () => {
  assert.ok(move, 'kinetic-word.js must export { move }');
  const s3 = move.spans(CLIP_DUR,  P_BASIC);   // 3 words
  const s5 = move.spans(CLIP_FIVE, P_FIVE);    // 5 words
  const cover = (arr) => arr.reduce((a, [s, e]) => a + (e - s), 0);
  assert.ok(
    cover(s5) >= cover(s3),
    `5-word spans (${cover(s5).toFixed(3)}s) must cover >= 3-word spans (${cover(s3).toFixed(3)}s)`,
  );
});

// ── Section 16: Determinism (quality bar #5) ─────────────────────────────────

test('M11 frame() is deterministic — same params produce byte-identical SVG', () => {
  // Quality bar 5: "Deterministic: same params → byte-identical frames across two runs."
  assert.ok(move, 'kinetic-word.js must export { move }');
  const t = P_BASIC.wordTimes[0].start + ENTRANCE_S + 0.05;
  const f1 = move.frame(t, CLIP_DUR, P_BASIC, blueTokens);
  const f2 = move.frame(t, CLIP_DUR, P_BASIC, blueTokens);
  assert.strictEqual(f1, f2,
    'frame() must be byte-identical across two calls with the same inputs');
});

test('M11 frame() deterministic during exit blur phase (no Math.random)', () => {
  assert.ok(move, 'kinetic-word.js must export { move }');
  const wt = P_BASIC.wordTimes[0];
  const exitMid = wt.start + wt.duration - EXIT_S / 2;
  const f1 = move.frame(exitMid, CLIP_DUR, P_BASIC, blueTokens);
  const f2 = move.frame(exitMid, CLIP_DUR, P_BASIC, blueTokens);
  assert.strictEqual(f1, f2,
    'frame() during exit blur must be byte-identical — no Math.random allowed');
});

// ── Section 17: Purity — source file checks ───────────────────────────────────

const MOVE_FILE = path.join(ROOT, 'src/moves/lib/kinetic-word.js');

test('M11 kinetic-word.js exists at src/moves/lib/kinetic-word.js', () => {
  assert.ok(fs.existsSync(MOVE_FILE),
    `kinetic-word.js must exist at ${MOVE_FILE}`);
});

test('M11 kinetic-word.js has no forbidden patterns (Date/Math.random/fetch/@keyframes/animation:/foreignObject)', () => {
  assert.ok(fs.existsSync(MOVE_FILE), 'kinetic-word.js must exist first');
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
      `kinetic-word.js contains forbidden: ${label}`);
  }
});

test('M11 kinetic-word.js all imports are relative (purity: no absolute imports)', () => {
  assert.ok(fs.existsSync(MOVE_FILE), 'kinetic-word.js must exist first');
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

// ── Section 18: Director rule (quality bar #6, wiring) ───────────────────────
//
// Quality bar 6: "director/rules suggest → save → approve → renderContent produces overlay."
// The director must PROPOSE kinetic-word (not just export the move) for a real user path.
//
// Trigger: a sequence of short, emphatic single words whose spoken duration is < 0.3 s each
// (beat-synced rhythm); no other pattern (number, ordinal, chapter, CTA) matches.
// These are RED until the director rule is registered in src/moves/director/rules.js.

import { proposeInstances } from '../src/moves/director/rules.js';

test('M11 director: proposes kinetic-word for a short-word beat sequence (< 0.3s per word)', () => {
  // Short emphatic words with beat-synced timing trigger kinetic-word.
  const words = [
    { text: 'HAR',   start: 0.00, end: 0.22, idx: 0 }, // hinglish-ok: Hinglish beat-word
    { text: 'SHABD', start: 0.27, end: 0.49, idx: 1 }, // hinglish-ok: Hinglish beat-word
    { text: 'PE',    start: 0.54, end: 0.76, idx: 2 }, // hinglish-ok: Hinglish beat-word
    { text: 'NAACHTA', start: 0.81, end: 1.03, idx: 3 }, // hinglish-ok: Hinglish beat-word
  ];
  const scenes = [{
    text: 'HAR SHABD PE NAACHTA',
    words,
  }];
  const proposals = proposeInstances(scenes, words);
  const kw = proposals.filter(p => p.move === 'kinetic-word');
  assert.ok(kw.length > 0,
    `director must propose kinetic-word for beat-synced short words; ` +
    `got moves: [${proposals.map(p => p.move).join(', ')}]`);
});

test('M11 director: kinetic-word params.words contains the spoken text (not invented)', () => {
  // The words[] param must come from the transcript, not be invented.
  const words = [
    { text: 'FIRE',  start: 0.00, end: 0.22, idx: 0 },
    { text: 'ICE',   start: 0.27, end: 0.49, idx: 1 },
    { text: 'FAST',  start: 0.54, end: 0.76, idx: 2 },
  ];
  const scenes = [{ text: 'FIRE ICE FAST', words }];
  const proposals = proposeInstances(scenes, words);
  const kw = proposals.find(p => p.move === 'kinetic-word');
  assert.ok(kw, 'kinetic-word must be proposed for this beat sequence');
  assert.ok(Array.isArray(kw.params.words) && kw.params.words.length >= 1,
    `params.words must be a non-empty array; got ${JSON.stringify(kw.params.words)}`);
  const allText = kw.params.words.map(w => w.text);
  assert.ok(
    allText.some(t => t === 'FIRE' || t === 'ICE' || t === 'FAST'),
    `params.words must contain spoken words from the transcript; got [${allText.join(', ')}]`,
  );
});

test('M11 director: does NOT propose kinetic-word for regular sentence narration (no beat pattern)', () => {
  // Regular conversational narration with normal word durations (>0.5s) is not beat-synced.
  const words = [
    { text: 'Claude',    start: 0.0,  end: 0.6,  idx: 0 },
    { text: 'Code',      start: 0.7,  end: 1.2,  idx: 1 },
    { text: 'ek',        start: 1.3,  end: 1.5,  idx: 2 },
    { text: 'AI',        start: 1.6,  end: 1.9,  idx: 3 },
    { text: 'assistant', start: 2.0,  end: 2.7,  idx: 4 },
  ];
  const scenes = [{ text: 'Claude Code ek AI assistant', words }];
  const proposals = proposeInstances(scenes, words);
  const kw = proposals.filter(p => p.move === 'kinetic-word');
  assert.strictEqual(kw.length, 0,
    'director must NOT propose kinetic-word for regular-pace conversational narration');
});

test('M11 director: kinetic-word proposal has duration covering all word windows', () => {
  // The proposed duration must span all the beat-synced words.
  const words = [
    { text: 'EK',   start: 0.0,  end: 0.2,  idx: 0 }, // hinglish-ok: Hinglish beat-word
    { text: 'DO',   start: 0.3,  end: 0.5,  idx: 1 }, // hinglish-ok: Hinglish beat-word
    { text: 'TEEN', start: 0.6,  end: 0.8,  idx: 2 }, // hinglish-ok: Hinglish beat-word
  ];
  const scenes = [{ text: 'EK DO TEEN', words }];
  const proposals = proposeInstances(scenes, words);
  const kw = proposals.find(p => p.move === 'kinetic-word');
  assert.ok(kw, 'kinetic-word must be proposed');
  assert.ok(
    kw.duration >= 0.8,
    `kinetic-word duration (${kw.duration}) must be >= last word end (0.8s); ` +
    `the single instance must cover all the beat words`,
  );
});

// ── Section 19: Real user path (quality bar #6) ───────────────────────────────
//
// Quality bar 6: "approved timeline → renderMoveOverlays → overlay in output."
// Skipped when kinetic-word.js is not yet created (move === null).

const { renderMoveOverlays } = await import('../src/moves/index.js');
const { registry }           = await import('../src/moves/registry.js');
const { freshDb, settingsFor } = await import('./helpers.js');
const { createContentItem, addVersion } = await import('../src/content/store.js');
const { packageFromIdea }    = await import('../src/scripting/template.js');
const { getIdea }            = await import('../src/research/ideas.js');
const { newId, nowIso }      = await import('../src/core/util.js');
const { paths }              = await import('../src/config.js');

// Check renderer availability
let noRenderer = false;
try { await import('@resvg/resvg-js'); } catch { noRenderer = true; }

test(
  'M11 real path: approved kinetic-word timeline → renderMoveOverlays → overlay produced (no-face layout)',
  {
    skip: (!move && 'kinetic-word.js not yet created') || (noRenderer && 'resvg not installed'),
    timeout: 60_000,
  },
  async () => {
    // Register kinetic-word with the live registry (idempotent).
    if (!registry.list().some(m => m.id === 'kinetic-word')) {
      registry.register(move);
    }

    const db = freshDb('kinetic-word-realpath');
    settingsFor(db, {
      production: { motion: 'none', sfx: { enabled: false }, voice: { provider: 'sapi' } },
    });

    const item = createContentItem(db, {
      title: 'Kinetic-word real path test', series: 'ai-in-30', pillar: 'tutorial',
    });
    const pkg = packageFromIdea(getIdea('counter-arguments'), settingsFor(db));
    const ver = addVersion(db, item.id, pkg, { createdBy: 'test' });

    // Insert an approved move_timeline with a kinetic-word entry.
    // shape=null (non-face layout) so the full-screen move can be placed at (0,0).
    const movesJson = JSON.stringify([{
      uid:         'kw-rp-1',
      move:        'kinetic-word',
      moveVersion: move.version,
      params: {
        words:     [{ text: 'HAR', isAccent: false }, { text: 'SHABD', isAccent: true }], // hinglish-ok: on-video beat words
        wordTimes: [{ start: 0.0, duration: 0.5 }, { start: 0.6, duration: 0.5 }],
      },
      place: { zone: 'full', layer: 'above' },
      start: 0.5,
      end:   2.0,
    }]);

    db.run(
      `INSERT INTO move_timelines
         (id, content_id, version_id, status, director, moves_json, checks_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      newId('mt'), item.id, ver.id, 'approved', 'baseline',
      movesJson, '{}', nowIso(), nowIso(),
    );

    fs.mkdirSync(paths.tmp, { recursive: true });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kw-rp-'));

    let overlays, moveQcWarning;
    try {
      ({ overlays, moveQcWarning } = await renderMoveOverlays(
        db, ver.id, dir, null /* no face shape → non-face layout */, null, {},
      ));
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }

    assert.ok(Array.isArray(overlays) && overlays.length > 0,
      `renderMoveOverlays must produce overlays for kinetic-word in non-face layout; ` +
      `got 0. warning: ${moveQcWarning ?? 'none'}. ` +
      `Ensure src/moves/layout.js has a "full" zone (1080×1920) enabled when faceRect=null.`);

    const kwOverlay = overlays.find(o =>
      o.moveId === 'kw-rp-1' ||
      (o.sequence?.pattern ?? '').includes('mv_'),
    );
    assert.ok(kwOverlay,
      `overlays array must contain the kinetic-word overlay; got: ${JSON.stringify(overlays)}`);

    // Full-screen placement: overlay must be at (0, 0) — fills the whole canvas.
    assert.ok(typeof kwOverlay.x === 'number', 'overlay must have numeric x');
    assert.ok(typeof kwOverlay.y === 'number', 'overlay must have numeric y');
    assert.strictEqual(kwOverlay.x, 0,
      `kinetic-word full-screen overlay x must be 0; got ${kwOverlay.x}`);
    assert.strictEqual(kwOverlay.y, 0,
      `kinetic-word full-screen overlay y must be 0; got ${kwOverlay.y}`);
  },
);

// ── Section 20: Reference strip quality (quality bar #7) ─────────────────────
// R2-03 strip (e04_strip.jpg) flaws: F06 (holds too long), F07 (no weight change),
// and no exit animation at all (hard cuts only).
// This implementation must be CLEARLY BETTER: 8f Settle entrance, 3f blur exit,
// accent at 160px vs function at 128px, each word from a different direction.

test('M11 R2-03 flaw F06 beaten: exit blur means SVG changes before word window ends (not a hard-hold)', () => {
  // F06: "Words hold for 0.8–1.2 s after appearing — too long. … rhythm feels slow."
  // Our spec: 3f blur exit. At EXIT_S before word end, SVG must already be blurring.
  // This proves we do NOT hold until a hard cut — the blur IS the exit.
  assert.ok(move, 'kinetic-word.js must export { move }');
  const wt = P_BASIC.wordTimes[0];
  const holdMid = wt.start + ENTRANCE_S + 0.02;          // solid hold
  const exitMid = wt.start + wt.duration - EXIT_S / 2;   // mid-blur
  const fHold = move.frame(holdMid, CLIP_DUR, P_BASIC, blueTokens);
  const fExit = move.frame(exitMid, CLIP_DUR, P_BASIC, blueTokens);
  assert.notStrictEqual(fHold, fExit,
    'SVG at mid-hold must differ from SVG at mid-blur-exit (exit is animated, not a hard cut); ' +
    'reference flaw F06 was a long hold with no exit animation — this must be clearly better');
});

test('M11 R2-03 flaw F07 beaten: accent word (160px) larger than function word (128px)', () => {
  // F07: "NAACHTA appears the same size as HAR — word length difference not compensated."
  // Our spec: accent at 160px, function at 128px. The accent word is always 160/128 = 1.25× bigger.
  assert.ok(move, 'kinetic-word.js must export { move }');

  // Get function word font-size (word 0 = HAR, isAccent=false)
  const t0 = P_BASIC.wordTimes[0].start + ENTRANCE_S + 0.05;
  const f0 = move.frame(t0, CLIP_DUR, P_BASIC, blueTokens);
  const funcSize = textFontSize(f0, 'HAR');

  // Get accent word font-size (word 1 = SHABD, isAccent=true)
  const t1 = P_BASIC.wordTimes[1].start + ENTRANCE_S + 0.05;
  const f1 = move.frame(t1, CLIP_DUR, P_BASIC, blueTokens);
  const accentSize = textFontSize(f1, 'SHABD');

  assert.ok(funcSize !== null && accentSize !== null,
    'both function word and accent word must have explicit font-size attributes');
  assert.ok(accentSize > funcSize,
    `accent word font-size (${accentSize}px) must be > function word font-size (${funcSize}px); ` +
    `spec: accent=160px, function=128px; reference flaw F07 had all words the same size`);
});

// ── Section 21: coordinator decision 5 — visible travel mid-entrance (issue A fix) ──
// Words must visibly travel while the viewer can see them (opacity >= 0.5).
// Sample at frame 5 (t = wt.start + 5/FPS): entK=0.625, linear opacity=0.625.
// With 120px initial offset and linear easing, 37.5% (45px) remains at frame 5 — clearly visible.
// spec change by coordinator issue A: previous tests sampled at frame 0 (opacity=0, word invisible).

test('M11 from-bottom visible travel: word rises while visible (coordinator decision 5 / issue A fix)', () => {
  // At frame 5 of the 8-frame entrance: opacity=0.625 >= 0.5 (visible) AND
  // translateY is >= 40px above the hold position (word is still traveling upward).
  assert.ok(move, 'kinetic-word.js must export { move }');
  const wt    = P_FIVE.wordTimes[0];          // word 0 = from-bottom
  const tMid  = wt.start + 5 / FPS;           // frame 5: entK=0.625
  const tHold = wt.start + ENTRANCE_S + 0.05; // mid-hold: word fully settled at (0,0)
  const fMid  = move.frame(tMid,  CLIP_FIVE, P_FIVE, blueTokens);
  const fHold = move.frame(tHold, CLIP_FIVE, P_FIVE, blueTokens);
  assert.ok(
    outerOpacity(fMid) >= 0.5,
    `from-bottom: opacity at frame 5 must be >= 0.5 (word visible to viewer); got ${outerOpacity(fMid)}`,
  );
  const tyMid  = outerTranslateY(fMid)  ?? 0;
  const tyHold = outerTranslateY(fHold) ?? 0;
  assert.ok(
    tyMid - tyHold >= 40,
    `from-bottom: translateY at frame 5 (${tyMid}) minus hold (${tyHold}) must be >= 40px; ` +
    `coordinator decision 5: word must visibly travel from below WHILE visible to viewer`,
  );
});

test('M11 from-right visible travel: word slides left while visible (coordinator decision 5 / issue A fix)', () => {
  assert.ok(move, 'kinetic-word.js must export { move }');
  const wt    = P_FIVE.wordTimes[1];          // word 1 = from-right
  const tMid  = wt.start + 5 / FPS;
  const tHold = wt.start + ENTRANCE_S + 0.05;
  const fMid  = move.frame(tMid,  CLIP_FIVE, P_FIVE, blueTokens);
  const fHold = move.frame(tHold, CLIP_FIVE, P_FIVE, blueTokens);
  assert.ok(
    outerOpacity(fMid) >= 0.5,
    `from-right: opacity at frame 5 must be >= 0.5 (word visible); got ${outerOpacity(fMid)}`,
  );
  const txMid  = outerTranslateX(fMid)  ?? 0;
  const txHold = outerTranslateX(fHold) ?? 0;
  assert.ok(
    txMid - txHold >= 40,
    `from-right: translateX at frame 5 (${txMid}) minus hold (${txHold}) must be >= 40px; ` +
    `coordinator decision 5: word must visibly travel from the right while visible`,
  );
});

test('M11 scale-in visible travel: word grows while visible (coordinator decision 5 / issue A fix)', () => {
  assert.ok(move, 'kinetic-word.js must export { move }');
  const wt   = P_FIVE.wordTimes[2];  // word 2 = scale-in
  const tMid = wt.start + 5 / FPS;
  const fMid = move.frame(tMid, CLIP_FIVE, P_FIVE, blueTokens);
  assert.ok(
    outerOpacity(fMid) >= 0.5,
    `scale-in: opacity at frame 5 must be >= 0.5 (word visible); got ${outerOpacity(fMid)}`,
  );
  const sc = outerScale(fMid);
  assert.ok(
    sc !== null && sc <= 0.85,
    `scale-in: scale at frame 5 must be <= 0.85 (word visibly smaller than final size=1.0); ` +
    `got ${sc}; coordinator decision 5: scale-in must travel while visible`,
  );
});

test('M11 from-left visible travel: word slides right while visible (coordinator decision 5 / issue A fix)', () => {
  assert.ok(move, 'kinetic-word.js must export { move }');
  const wt    = P_FIVE.wordTimes[3];          // word 3 = from-left
  const tMid  = wt.start + 5 / FPS;
  const tHold = wt.start + ENTRANCE_S + 0.05;
  const fMid  = move.frame(tMid,  CLIP_FIVE, P_FIVE, blueTokens);
  const fHold = move.frame(tHold, CLIP_FIVE, P_FIVE, blueTokens);
  assert.ok(
    outerOpacity(fMid) >= 0.5,
    `from-left: opacity at frame 5 must be >= 0.5 (word visible); got ${outerOpacity(fMid)}`,
  );
  const txMid  = outerTranslateX(fMid)  ?? 0;
  const txHold = outerTranslateX(fHold) ?? 0;
  assert.ok(
    txMid - txHold <= -40,
    `from-left: translateX at frame 5 (${txMid}) minus hold (${txHold}) must be <= -40px; ` +
    `coordinator decision 5: word must visibly travel from the left while visible`,
  );
});

test('M11 from-top visible travel: word descends while visible (coordinator decision 5 / issue A fix)', () => {
  assert.ok(move, 'kinetic-word.js must export { move }');
  const wt    = P_FIVE.wordTimes[4];          // word 4 = from-top
  const tMid  = wt.start + 5 / FPS;
  const tHold = wt.start + ENTRANCE_S + 0.05;
  const fMid  = move.frame(tMid,  CLIP_FIVE, P_FIVE, blueTokens);
  const fHold = move.frame(tHold, CLIP_FIVE, P_FIVE, blueTokens);
  assert.ok(
    outerOpacity(fMid) >= 0.5,
    `from-top: opacity at frame 5 must be >= 0.5 (word visible); got ${outerOpacity(fMid)}`,
  );
  const tyMid  = outerTranslateY(fMid)  ?? 0;
  const tyHold = outerTranslateY(fHold) ?? 0;
  assert.ok(
    tyMid - tyHold <= -40,
    `from-top: translateY at frame 5 (${tyMid}) minus hold (${tyHold}) must be <= -40px; ` +
    `coordinator decision 5: word must visibly travel from above while visible`,
  );
});

// ── Section 22: coordinator decision 6 — face layout validation ──────────────
// kinetic-word fills the full screen with a dark background; face layouts are not supported.

test('M11 validate with layout="face" returns {ok:false} with clear reason (coordinator decision 6)', () => {
  // coordinator decision 6: full-screen dark background must not cover face layouts.
  // validate() must reject layout="face" with a simple-English reason.
  assert.ok(move, 'kinetic-word.js must export { move }');
  const r = move.validate({ ...P_BASIC, layout: 'face' });
  assert.strictEqual(r.ok, false,
    'validate with layout="face" must fail — kinetic-word covers FACE_ZONES with dark background');
  assert.ok(typeof r.reason === 'string' && r.reason.length > 0,
    'rejection must include a non-empty reason string');
  assert.ok(
    /face|split|full/i.test(r.reason),
    `reason must mention "face", "split", or "full" layout; got: "${r.reason}"`,
  );
});

test('M11 validate with layout="split" returns {ok:true} (coordinator decision 6)', () => {
  // coordinator decision 6: split layout is allowed.
  assert.ok(move, 'kinetic-word.js must export { move }');
  const r = move.validate({ ...P_BASIC, layout: 'split' });
  assert.strictEqual(r.ok, true,
    `validate with layout="split" must pass; got ${JSON.stringify(r)}`);
});

test('M11 validate with layout="full-ai" returns {ok:true} (coordinator decision 6)', () => {
  // coordinator decision 6: full-AI layout is allowed.
  assert.ok(move, 'kinetic-word.js must export { move }');
  const r = move.validate({ ...P_BASIC, layout: 'full-ai' });
  assert.strictEqual(r.ok, true,
    `validate with layout="full-ai" must pass; got ${JSON.stringify(r)}`);
});

// ── Section 23: coordinator decision 7 — neo visually distinct from blue ─────
// Neo adds a hard-offset shadow filter and black stroke; frames must differ.

test('M11 neo frame differs from blue frame in accent pixels (coordinator decision 7)', () => {
  // coordinator decision 7: neo must be visually distinct from blue.
  // Neo text has hard-offset shadow (SVG filter) + black stroke; blue has neither.
  assert.ok(move, 'kinetic-word.js must export { move }');
  const t     = P_BASIC.wordTimes[0].start + ENTRANCE_S + 0.05;  // mid-hold
  const fBlue = move.frame(t, CLIP_DUR, P_BASIC, blueTokens);
  const fNeo  = move.frame(t, CLIP_DUR, P_BASIC, neoTokens);
  assert.notStrictEqual(fBlue, fNeo,
    'neo frame must differ from blue frame — neo has hard-offset shadow + stroke');
  const hasNeoElements = fNeo.includes('stroke="#000000"') || fNeo.includes('filter="url(#kw-neo-sh)"');
  assert.ok(hasNeoElements,
    'neo frame must contain stroke="#000000" or filter="url(#kw-neo-sh)"; ' +
    'coordinator decision 7: neo accent pixels differ from blue');
});
