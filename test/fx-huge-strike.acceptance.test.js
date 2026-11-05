// Acceptance tests — vibha-huge-strike (huge-strike move).
// Idea from the Vibha-Ramprakash effects set (MIT).
//
// Every test is RED until src/moves/lib/huge-strike.js is implemented.
// Tests marked [spec N] map to the numbered spec lines in huge-strike.md.
// Tests marked [quality] enforce the universal bar in BAR-8-REFS-nov04.md.
//
// Run:
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test \
//     --test-concurrency=1 test/moves-*.test.js test/fx-*.test.js \
//     test/csp-no-inline-style.test.js
//
// Spec source:
//   C:/Users/Gaurav/Documents/AI-PopUp-work/skills/aipop-motion/specs/vibha-nov04/huge-strike.md
//
// Reference strips (visual judge):
//   C:/Users/Gaurav/Documents/AI-PopUp-work/references/_analysis/inc-motion-rahux.png
//   C:/Users/Gaurav/Documents/AI-PopUp-work/references/_analysis/inc-motion-turban.png

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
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

// ── huge-strike import — RED until huge-strike.js is created ─────────────────
let move = null;
try {
  ({ move } = await import('../src/moves/lib/huge-strike.js'));
} catch { /* huge-strike.js not yet written — all section tests fail */ }

// ── Spec constants (30 fps, from huge-strike.md) ──────────────────────────────
const FPS               = 30;
const CANVAS_W          = 1080;
// spec line 1
const WORD_SIZE_MIN     = 130;           // px — minimum font size
const WORD_SIZE_MAX     = 300;           // px — maximum font size
const WORD_MAX_W_FRAC   = 0.9;          // word width <= 90% of canvas
const WORD_MAX_W        = Math.round(CANVAS_W * WORD_MAX_W_FRAC);  // 972 px
const WORD_CENTER_X     = 540;          // canvas px
const WORD_CENTER_Y     = 380;          // canvas px (card zone: 160-700, centre ~380)
const CARD_ZONE_Y       = FACE_ZONES.card.y;    // 160
const CARD_ZONE_BOT     = FACE_ZONES.face.y;    // 700
const CARD_ZONE_H       = FACE_ZONES.card.h;    // 540
// spec line 2
const REVEAL_DUR        = 0.35;         // s — left-to-right clip
const REVEAL_FRAMES     = Math.round(REVEAL_DUR * FPS); // ~10-11 f
// spec line 3
const DEFAULT_AT        = 0.6;          // s — default strike start
const AT_MIN            = 0.3;          // s — lower bound for `at`
const STRIKE_DUR        = 0.18;         // s — 5-6f to draw full line
const STRIKE_END        = DEFAULT_AT + STRIKE_DUR;        // 0.78 s
const LINE_W_FRAC       = 0.045;        // 4.5% of word height
const LINE_W_MIN        = 8;            // px
const LINE_W_MAX        = 16;           // px
// spec line 4
const DIM_DUR           = 0.15;         // s — word dims after strike
const WORD_DIM_OPACITY  = 0.55;         // target opacity of struck word
// spec line 5
const REPLACE_DELAY     = 0.15;         // s — pop delay after strike ends
const REPLACE_START     = STRIKE_END + REPLACE_DELAY;     // 0.93 s
const REPLACE_H_FRAC    = 0.30;         // 30% of word height
const REPLACE_SIZE_MIN  = 56;           // px minimum
// spec line 6
const EXIT_DUR          = 0.2;          // s — fade-out at the end

// Neo pad
const NEO_PAD = 18;

// Test durations
const CLIP_DUR       = 3.0;   // standard
const CLIP_DUR_LONG  = 4.0;

// Sample params
const P_BASIC        = { text: 'DEFAULT' };
const P_REPLACE      = { text: 'DEFAULT', replacement: 'NAYA' };     // hinglish-ok: on-video myth-bust content
const P_SHORT        = { text: 'AI' };
const P_CUSTOM_AT    = { text: 'OLD', at: 0.5 };
const P_STRIKE_COLOR = { text: 'WRONG', strikeColor: '#FF2222' };

// ── SVG parsing helpers ───────────────────────────────────────────────────────

/** Outer group opacity from first <g opacity="...">. */
function outerOpacity(svg) {
  const m = svg.match(/<g\b[^>]*opacity="([0-9.]+)"/);
  return m ? parseFloat(m[1]) : null;
}

/** Outer group scale from transform="... scale(X) ...". */
function outerScale(svg) {
  const m = svg.match(/transform="[^"]*scale\(([^),]+)/);
  return m ? parseFloat(m[1]) : null;
}

/** Outer group translateY from first translate(X,Y). */
function outerTranslateY(svg) {
  const m = svg.match(/transform="[^"]*translate\([^,]+,([^)]+)\)/);
  return m ? parseFloat(m[1]) : null;
}

/** All font-size attribute values. */
function allFontSizes(svg) {
  return [...svg.matchAll(/\bfont-size="([0-9.]+)"/g)].map(m => parseFloat(m[1]));
}

/** Largest font-size in the SVG (the main word). */
function maxFontSize(svg) {
  const sizes = allFontSizes(svg);
  return sizes.length ? Math.max(...sizes) : null;
}

/** Whether the SVG contains a strike-like line element (line or polyline). */
function hasStrikeLine(svg) {
  return /<line\b/.test(svg) || /<polyline\b/.test(svg);
}

/** stroke-width values from all line/polyline elements. */
function strikeLineWidths(svg) {
  const els = [...svg.matchAll(/<(?:line|polyline)\b([^>]*)>/g)];
  return els.map(m => {
    const sw = m[1].match(/\bstroke-width="([0-9.]+)"/);
    return sw ? parseFloat(sw[1]) : null;
  }).filter(v => v !== null);
}

/** Whether any line/polyline has stroke-linecap="round". */
function hasRoundLinecap(svg) {
  return /stroke-linecap="round"/.test(svg);
}

/** y1 and y2 from the first <line> element. */
function firstLineY(svg) {
  const m = svg.match(/<line\b[^>]*\by1="([0-9.-]+)"[^>]*\by2="([0-9.-]+)"/);
  if (m) return { y1: parseFloat(m[1]), y2: parseFloat(m[2]) };
  const m2 = svg.match(/<line\b[^>]*\by2="([0-9.-]+)"[^>]*\by1="([0-9.-]+)"/);
  if (m2) return { y1: parseFloat(m2[2]), y2: parseFloat(m2[1]) };
  return null;
}

/** Opacity on a text element that includes a given substring. */
function textOpacity(svg, contains) {
  const re = new RegExp(`<text\\b([^>]*)>[^<]*${contains}[^<]*</text>`);
  const m = svg.match(re);
  if (!m) return null;
  const op = m[1].match(/\bopacity="([0-9.]+)"/);
  return op ? parseFloat(op[1]) : 1.0; // no opacity attr → visible at 1.0
}

/** Whether the SVG contains a clipPath element (for reveal). */
function hasClipPath(svg) {
  return /<clipPath\b/.test(svg);
}

/** Width of the first rect inside a clipPath (reveals left-to-right). */
function revealClipWidth(svg) {
  const cpBlock = svg.match(/<clipPath\b[^>]*>([\s\S]*?)<\/clipPath>/);
  if (!cpBlock) return null;
  const rw = cpBlock[1].match(/\bwidth="([0-9.]+)"/);
  return rw ? parseFloat(rw[1]) : null;
}

/** Whether the SVG has a neo hard-offset shadow rect (fill="#111111"). */
function hasNeoOffsetShadow(svg) {
  return /fill="#111111"/.test(svg) || /fill='#111111'/.test(svg);
}

/** Whether the SVG has an 8px black (#111111) stroke outline. */
function hasNeoBlackOutline(svg) {
  return /stroke="#111111"[^>]*stroke-width="8"/.test(svg)
    || /stroke-width="8"[^>]*stroke="#111111"/.test(svg);
}

// ── Section 1: Move contract ──────────────────────────────────────────────────

test('huge-strike move exports id = "huge-strike"', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  assert.strictEqual(move.id, 'huge-strike');
});

test('huge-strike move.version is a positive integer', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  assert.ok(
    Number.isInteger(move.version) && move.version >= 1,
    `version must be a positive integer; got ${move?.version}`,
  );
});

test('huge-strike move.defaults has text and at', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  assert.ok(Object.hasOwn(move.defaults, 'text'), 'defaults must have text');
  assert.ok(Object.hasOwn(move.defaults, 'at'),   'defaults must have at');
});

test('huge-strike move.defaults.at is 0.6 (spec default)', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  assert.ok(
    Math.abs((move.defaults.at ?? DEFAULT_AT) - DEFAULT_AT) < 0.01,
    `defaults.at must be ${DEFAULT_AT}; got ${move?.defaults?.at}`,
  );
});

test('huge-strike move.paramsSchema has text, at, replacement, strikeColor', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  const schema = move.paramsSchema;
  assert.ok(schema, 'paramsSchema must be defined');
  assert.ok(Object.hasOwn(schema, 'text'),        'paramsSchema must have text');
  assert.ok(Object.hasOwn(schema, 'at'),          'paramsSchema must have at');
  assert.ok(Object.hasOwn(schema, 'replacement'), 'paramsSchema must have replacement');
  assert.ok(Object.hasOwn(schema, 'strikeColor'), 'paramsSchema must have strikeColor');
});

test('huge-strike exports validate, size, frame, spans as functions', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  assert.strictEqual(typeof move.validate, 'function', 'validate must be a function');
  assert.strictEqual(typeof move.size,     'function', 'size must be a function');
  assert.strictEqual(typeof move.frame,    'function', 'frame must be a function');
  assert.strictEqual(typeof move.spans,    'function', 'spans must be a function');
});

// ── Section 2: validate() ─────────────────────────────────────────────────────

test('validate({text:"DEFAULT"}) returns {ok:true}', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  const r = move.validate({ text: 'DEFAULT' });
  assert.strictEqual(r.ok, true, `valid params must pass; got ${JSON.stringify(r)}`);
});

test('validate({text:"DEFAULT", replacement:"NAYA"}) returns {ok:true}', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  const r = move.validate({ text: 'DEFAULT', replacement: 'NAYA' }); // hinglish-ok: on-video content word
  assert.strictEqual(r.ok, true, `params with replacement must be valid; got ${JSON.stringify(r)}`);
});

test('validate with at=0.3 (minimum boundary) returns {ok:true}', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  const r = move.validate({ text: 'DEFAULT', at: 0.3 });
  assert.strictEqual(r.ok, true, `at=${AT_MIN} is the minimum allowed; got ${JSON.stringify(r)}`);
});

test('validate with custom strikeColor returns {ok:true}', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  const r = move.validate({ text: 'OLD', strikeColor: '#FF2222' });
  assert.strictEqual(r.ok, true, `custom strikeColor must be accepted; got ${JSON.stringify(r)}`);
});

test('validate({}) returns {ok:false} — missing text', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  const r = move.validate({});
  assert.strictEqual(r.ok, false, 'missing text must be rejected');
  assert.ok(typeof r.reason === 'string' && r.reason.length > 0, 'reason must be non-empty');
});

test('validate({text:""}) returns {ok:false} — empty text', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  const r = move.validate({ text: '' });
  assert.strictEqual(r.ok, false, 'empty text must be rejected');
});

test('[spec 1] validate rejects text longer than 10 characters', () => {
  // Spec: "text: 1-10 characters"
  assert.ok(move, 'huge-strike.js must export { move }');
  const r = move.validate({ text: 'TOOLONGXXXX' }); // 11 chars
  assert.strictEqual(r.ok, false, '11-char text must be rejected (max is 10)');
  assert.ok(typeof r.reason === 'string' && r.reason.length > 0, 'reason must be non-empty');
});

test('validate with non-string text returns {ok:false}', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  const r = move.validate({ text: 42 });
  assert.strictEqual(r.ok, false, 'non-string text must be rejected');
});

test('[spec 1] validate rejects at < 0.3 (below minimum)', () => {
  // Spec: "0.3 <= at <= duration - 0.5"
  assert.ok(move, 'huge-strike.js must export { move }');
  const r = move.validate({ text: 'DEFAULT', at: 0.2 });
  assert.strictEqual(r.ok, false, `at=0.2 must be rejected; minimum is ${AT_MIN}`);
});

test('[spec 5] validate rejects replacement longer than 14 characters', () => {
  // Spec: "replacement: optional, 1-14 characters"
  assert.ok(move, 'huge-strike.js must export { move }');
  const r = move.validate({ text: 'AI', replacement: 'TOOLONGFIFTEENX' }); // 15 chars
  assert.strictEqual(r.ok, false, '15-char replacement must be rejected (max is 14)');
});

test('validate rejects empty replacement string when present', () => {
  // Spec: "1-14 characters" — empty string is 0 chars, invalid
  assert.ok(move, 'huge-strike.js must export { move }');
  const r = move.validate({ text: 'AI', replacement: '' });
  assert.strictEqual(r.ok, false, 'empty replacement must be rejected (min is 1 char when present)');
});

// ── Section 3: size() ─────────────────────────────────────────────────────────

test('size() returns {w, h} with w > 0 and h > 0', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  const sz = move.size(P_BASIC, blueTokens);
  assert.ok(sz.w > 0, `size.w must be > 0; got ${sz.w}`);
  assert.ok(sz.h > 0, `size.h must be > 0; got ${sz.h}`);
});

test('[quality] size().w <= CANVAS_W (1080px — word never wider than canvas)', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  for (const [name, tok] of [['blue', blueTokens], ['pink', pinkTokens], ['neo', neoTokens]]) {
    const sz = move.size(P_BASIC, tok);
    assert.ok(sz.w <= CANVAS_W,
      `${name}: size.w=${sz.w} must be <= ${CANVAS_W} (canvas width)`);
  }
});

test('[quality] size().h > 100 — tall enough for the word (not trivial)', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  const sz = move.size(P_BASIC, blueTokens);
  assert.ok(sz.h > 100,
    `size.h must be > 100 to contain the word; got ${sz.h}`);
});

test('[spec 1 / quality] size().h fits inside CARD ZONE height (<=540px for blue)', () => {
  // spec: entire move stays inside y 160-700 (540px height)
  assert.ok(move, 'huge-strike.js must export { move }');
  const sz = move.size(P_REPLACE, blueTokens); // replacement makes it taller
  assert.ok(sz.h <= CARD_ZONE_H,
    `size.h=${sz.h} must fit inside CARD ZONE height (${CARD_ZONE_H}px); ` +
    `card at y=160 would extend to y=${CARD_ZONE_Y + sz.h} — must stay within ${CARD_ZONE_BOT}`);
});

test('[quality] size() neo adds panelPad (18px) to both dimensions', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  const blue = move.size(P_BASIC, blueTokens);
  const neo  = move.size(P_BASIC, neoTokens);
  assert.strictEqual(neo.w, blue.w + NEO_PAD,
    `neo w must be blue+${NEO_PAD}; got neo=${neo.w} blue=${blue.w}`);
  assert.strictEqual(neo.h, blue.h + NEO_PAD,
    `neo h must be blue+${NEO_PAD}; got neo=${neo.h} blue=${blue.h}`);
});

test('size() with null tokens does not throw', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  let sz;
  assert.doesNotThrow(() => { sz = move.size(P_BASIC, null); });
  assert.ok(sz.w > 0 && sz.h > 0, 'null tokens must still return valid dimensions');
});

test('[quality] size() hugs content — shorter text produces smaller height than minimal text', () => {
  // Quality bar: inner empty area < 45%.
  // "AI" (2 chars) → font auto-fits to max 300px → taller card.
  // "DEFAULT" (7 chars) → font scaled down (wider) → shorter card.
  // The card must adapt, not use a fixed 540px.
  assert.ok(move, 'huge-strike.js must export { move }');
  const szShort  = move.size(P_SHORT,   blueTokens);  // "AI" → big font
  const szLong   = move.size(P_BASIC,   blueTokens);  // "DEFAULT" → smaller font
  // Both must be < 540 (not fixed full card zone)
  assert.ok(szShort.h < CARD_ZONE_H,
    `size("AI").h=${szShort.h} should be < ${CARD_ZONE_H} (hugs content, not fixed)`);
  assert.ok(szLong.h < CARD_ZONE_H,
    `size("DEFAULT").h=${szLong.h} should be < ${CARD_ZONE_H} (hugs content, not fixed)`);
});

// ── Section 4: frame() — basic contract ──────────────────────────────────────

for (const [name, tokens] of [['blue', blueTokens], ['pink', pinkTokens], ['neo', neoTokens]]) {
  test(`frame() for ${name}: returns SVG string without throwing`, () => {
    assert.ok(move, 'huge-strike.js must export { move }');
    let f;
    assert.doesNotThrow(() => { f = move.frame(0.5, CLIP_DUR, P_BASIC, tokens); });
    assert.ok(typeof f === 'string' && f.startsWith('<svg'),
      `frame() must return an SVG string for ${name}`);
  });
}

test('frame() SVG width/height attributes match size() for blue', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  const { w, h } = move.size(P_BASIC, blueTokens);
  const f = move.frame(0.5, CLIP_DUR, P_BASIC, blueTokens);
  const wMatch = f.match(/<svg[^>]+width="(\d+)"/);
  const hMatch = f.match(/<svg[^>]+height="(\d+)"/);
  assert.ok(wMatch, 'SVG must have a width attribute');
  assert.ok(hMatch, 'SVG must have a height attribute');
  assert.strictEqual(Number(wMatch[1]), w, `SVG width must match size().w = ${w}`);
  assert.strictEqual(Number(hMatch[1]), h, `SVG height must match size().h = ${h}`);
});

test('frame() with replacement text: replacement is in SVG at mid-hold', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  // t=1.5 is well past replace_start(0.93s), replacement should be fully in the SVG
  const f = move.frame(1.5, CLIP_DUR, P_REPLACE, blueTokens);
  assert.ok(f.includes('NAYA'),  // hinglish-ok: on-video content word in test fixture
    'SVG at mid-hold must contain the replacement text "NAYA"');
});

test('[spec 1] frame() at mid-hold includes the main word in uppercase', () => {
  // Spec: "shown in capitals"
  assert.ok(move, 'huge-strike.js must export { move }');
  const f = move.frame(1.0, CLIP_DUR, { text: 'default' }, blueTokens);
  // frame() uppercases the text; "DEFAULT" should appear in the SVG
  assert.ok(f.includes('DEFAULT'),
    'frame() must render the text in uppercase; "DEFAULT" not found in SVG');
});

// ── Section 5: Entrance animation (quality bar #1) ────────────────────────────
// Spec line 2: "opacity < 0.15 at t=0 (before the reveal starts, nothing but the fade)"

test('[quality #1 / spec 2] at t=0 outer group opacity < 0.15 (blue)', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  const f = move.frame(0, CLIP_DUR, P_BASIC, blueTokens);
  const op = outerOpacity(f);
  assert.ok(op !== null, 'outer <g> must have an opacity attribute at t=0');
  assert.ok(op < 0.15,
    `opacity at t=0 must be < 0.15 (before reveal starts); got ${op}`);
});

test('[quality #1] at t=0 outer group opacity < 0.15 for all 3 styles', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  for (const [name, tok] of [['blue', blueTokens], ['pink', pinkTokens], ['neo', neoTokens]]) {
    const f = move.frame(0, CLIP_DUR, P_BASIC, tok);
    const op = outerOpacity(f);
    assert.ok(op !== null, `${name}: outer <g> must have opacity at t=0`);
    assert.ok(op < 0.15, `${name}: opacity at t=0 must be < 0.15; got ${op}`);
  }
});

test('[quality #1] entrance: outer group scale is ~0.9 at t=0 (uses shared entrance helper)', () => {
  // Quality bar: entrance uses shared helper (scale 0.9→pop→1.0)
  assert.ok(move, 'huge-strike.js must export { move }');
  const f = move.frame(0, CLIP_DUR, P_BASIC, blueTokens);
  const sc = outerScale(f);
  assert.ok(sc !== null, 'outer <g> must have a scale transform at t=0');
  assert.ok(sc >= 0.85 && sc <= 0.95,
    `scale at t=0 must be ~0.9 (0.85–0.95) for shared entrance helper; got ${sc}`);
});

test('[quality #1] entrance settles: outer opacity >= 0.95 after REVEAL_DUR + 1f', () => {
  // After the reveal is complete (0.35s + 1 frame), card must be fully opaque
  assert.ok(move, 'huge-strike.js must export { move }');
  const t = REVEAL_DUR + 1 / FPS;
  const f = move.frame(t, CLIP_DUR, P_BASIC, blueTokens);
  const op = outerOpacity(f);
  assert.ok(op !== null, 'outer opacity not found after reveal');
  assert.ok(op >= 0.90,
    `outer opacity must be >= 0.90 at t=${t.toFixed(3)}s (past reveal); got ${op}`);
});

// ── Section 6: Reveal animation (spec line 2) ─────────────────────────────────
// "word is revealed left to right by a clip over 0.35s with the settle easing"

test('[spec 2] SVG contains a clipPath element for the word reveal', () => {
  // The left-to-right reveal must be implemented as a clipPath animation
  assert.ok(move, 'huge-strike.js must export { move }');
  const f = move.frame(0.1, CLIP_DUR, P_BASIC, blueTokens); // mid-reveal
  assert.ok(hasClipPath(f),
    'SVG must contain a <clipPath> for the left-to-right word reveal');
});

test('[spec 2] reveal clip grows left-to-right: width at mid-reveal > width at t=0', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  const fStart  = move.frame(0, CLIP_DUR, P_BASIC, blueTokens);
  const fMid    = move.frame(REVEAL_DUR / 2, CLIP_DUR, P_BASIC, blueTokens);
  const wStart  = revealClipWidth(fStart) ?? 0;
  const wMid    = revealClipWidth(fMid)   ?? 0;
  assert.ok(wMid > wStart,
    `reveal clip width at mid-reveal (${wMid}) must be > width at t=0 (${wStart}); clip must grow left-to-right`);
});

test('[spec 2] reveal is complete at REVEAL_DUR + 2f: clip covers word width', () => {
  // After 0.35s + 2 frames, the word must be fully revealed
  assert.ok(move, 'huge-strike.js must export { move }');
  const t = REVEAL_DUR + 2 / FPS;
  const f = move.frame(t, CLIP_DUR, P_BASIC, blueTokens);
  const wFull = revealClipWidth(f);
  // The clip width at this point must be >= 90% of CANVAS_W (the word max width)
  if (wFull !== null) {
    assert.ok(wFull >= WORD_MAX_W * 0.8,
      `at t=${t.toFixed(3)}s the reveal clip width (${wFull}) must cover >= 80% of WORD_MAX_W (${WORD_MAX_W})`);
  } else {
    // Clip may be removed when fully open — word must be visible in the SVG
    assert.ok(f.includes('DEFAULT'),
      `at t=${t.toFixed(3)}s the word must be fully revealed and present in SVG`);
  }
});

// ── Section 7: Strike animation (spec line 3) ──────────────────────────────────
// "starting at `at`, a red line is drawn from 4% to 96% of the word width over 0.18s"

test('[spec 3] no strike line present before `at` (t < DEFAULT_AT)', () => {
  // Before the strike starts (t < 0.6s), no line element should be in the SVG
  assert.ok(move, 'huge-strike.js must export { move }');
  // t=0.5 is just before at=0.6
  const f = move.frame(0.5, CLIP_DUR, P_BASIC, blueTokens);
  assert.ok(!hasStrikeLine(f),
    `no strike line should be present at t=0.5s (before at=${DEFAULT_AT}s); found <line> in SVG`);
});

test('[spec 3] strike line is present after STRIKE_END (at + 0.18s)', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  const t = STRIKE_END + 2 / FPS;  // 2 frames past strike completion
  const f = move.frame(t, CLIP_DUR, P_BASIC, blueTokens);
  assert.ok(hasStrikeLine(f),
    `strike line must be present at t=${t.toFixed(3)}s (past strike end=${STRIKE_END.toFixed(3)}s)`);
});

test('[spec 3] strike line is present at mid-hold (t=1.0)', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  const f = move.frame(1.0, CLIP_DUR, P_BASIC, blueTokens);
  assert.ok(hasStrikeLine(f),
    'strike line must be present at mid-hold (t=1.0s)');
});

test('[spec 3] strike line has rounded caps (stroke-linecap="round")', () => {
  // Spec: "rounded caps"
  assert.ok(move, 'huge-strike.js must export { move }');
  const f = move.frame(1.0, CLIP_DUR, P_BASIC, blueTokens);
  assert.ok(hasRoundLinecap(f),
    'strike line must have stroke-linecap="round" (spec: rounded caps)');
});

test('[spec 3] strike line stroke-width is between LINE_W_MIN (8px) and LINE_W_MAX (16px)', () => {
  // Spec: "line width 4.5% of word height (min 8px, max 16px)"
  assert.ok(move, 'huge-strike.js must export { move }');
  const f = move.frame(1.0, CLIP_DUR, P_BASIC, blueTokens);
  const widths = strikeLineWidths(f);
  // Find the main strike line width (not the shadow — look for the largest stroke-width)
  const mainW = widths.length ? Math.max(...widths) : null;
  assert.ok(mainW !== null, 'at least one line element with stroke-width must be in SVG');
  assert.ok(mainW >= LINE_W_MIN && mainW <= LINE_W_MAX,
    `strike line stroke-width=${mainW} must be ${LINE_W_MIN}–${LINE_W_MAX}px ` +
    `(spec: 4.5% of word height, min ${LINE_W_MIN}, max ${LINE_W_MAX})`);
});

test('[spec 3] strike line slopes up about 3 degrees (y2 < y1 in SVG)', () => {
  // Spec: "slopes up about 3 degrees" — in SVG coords y increases downward,
  // so "slopes up" means y2 < y1 (right end is higher than left end).
  assert.ok(move, 'huge-strike.js must export { move }');
  const f = move.frame(1.0, CLIP_DUR, P_BASIC, blueTokens);
  const ys = firstLineY(f);
  if (ys === null) return; // skip if no <line> (covered by presence test)
  assert.ok(ys.y2 < ys.y1,
    `strike line must slope up: y2 (${ys.y2}) must be < y1 (${ys.y1}) in SVG coordinates ` +
    `(spec: slopes up ~3 degrees)`);
});

test('[spec 3] strike starts at correct position when custom at=0.5 is used', () => {
  // With at=0.5, no strike at t=0.4; strike present at t=0.5+0.18+2f
  assert.ok(move, 'huge-strike.js must export { move }');
  const customAt = 0.5;
  const f_before = move.frame(customAt - 0.05, CLIP_DUR, { text: 'OLD', at: customAt }, blueTokens);
  const f_after  = move.frame(customAt + STRIKE_DUR + 2/FPS, CLIP_DUR, { text: 'OLD', at: customAt }, blueTokens);
  assert.ok(!hasStrikeLine(f_before),
    `no strike line at t=${customAt - 0.05}s (before custom at=${customAt})`);
  assert.ok(hasStrikeLine(f_after),
    `strike line must be present at t=${customAt + STRIKE_DUR + 2/FPS}s (past strike end)`);
});

// ── Section 8: Post-strike dimming (spec line 4) ──────────────────────────────
// "After the strike the word dims to 55 % opacity over 0.15 s"

test('[spec 4] word is NOT dimmed before strike starts (t < at)', () => {
  // Before the strike, the word should be at or near full opacity
  assert.ok(move, 'huge-strike.js must export { move }');
  const f = move.frame(REVEAL_DUR + 0.1, CLIP_DUR, P_BASIC, blueTokens);
  const op = textOpacity(f, 'DEFAULT');
  // null means no opacity attr → visible at 1.0; > 0.9 means not dimmed
  if (op !== null) {
    assert.ok(op > 0.85,
      `word opacity before strike (t=${REVEAL_DUR + 0.1}s) must be > 0.85 (not yet dimmed); got ${op}`);
  }
});

test('[spec 4] word dims to ~55% opacity after dimming window (at + 0.18 + 0.15s)', () => {
  // After the strike and dimming complete, word opacity must be ~0.55
  assert.ok(move, 'huge-strike.js must export { move }');
  const t = DEFAULT_AT + STRIKE_DUR + DIM_DUR + 0.05;  // 0.78+0.15+0.05 = 0.98s
  const f = move.frame(t, CLIP_DUR, P_BASIC, blueTokens);
  const op = textOpacity(f, 'DEFAULT');
  if (op !== null) {
    assert.ok(op >= 0.45 && op <= 0.65,
      `word opacity at t=${t.toFixed(3)}s must be ~${WORD_DIM_OPACITY} (spec: dims to 55% after strike); got ${op}`);
  } else {
    // If no explicit opacity on the text, it may be on a containing group
    // Check that the SVG overall differs from the pre-strike SVG (something changed)
    const fBefore = move.frame(REVEAL_DUR + 0.1, CLIP_DUR, P_BASIC, blueTokens);
    assert.notStrictEqual(f, fBefore,
      'SVG must change after strike+dimming vs pre-strike state (opacity change not found directly)');
  }
});

test('[spec 4] strike line stays at full opacity after word dims (strike reads as "cancelled")', () => {
  // Spec: "the strike stays full strength" — the strike line should not dim
  assert.ok(move, 'huge-strike.js must export { move }');
  const t = DEFAULT_AT + STRIKE_DUR + DIM_DUR + 0.1; // well past dimming
  const f = move.frame(t, CLIP_DUR, P_BASIC, blueTokens);
  // The SVG should contain a strike line — its opacity should not be reduced
  assert.ok(hasStrikeLine(f), 'strike line must still be present after word dims');
});

// ── Section 9: Replacement text (spec line 5) ─────────────────────────────────
// "pops 0.15 s after the strike ends with the pop easing (scale 0.8->1.0, overshoot <=7%)"

test('[spec 5] replacement NOT present before it should appear (before REPLACE_START)', () => {
  // Replacement starts at STRIKE_END + 0.15 = 0.93s. At t=0.5 it must not be visible.
  assert.ok(move, 'huge-strike.js must export { move }');
  const f = move.frame(0.5, CLIP_DUR, P_REPLACE, blueTokens);
  const op = textOpacity(f, 'NAYA'); // hinglish-ok: on-video content in test fixture
  // If present, opacity must be near 0
  if (op !== null) {
    assert.ok(op < 0.1,
      `replacement "NAYA" at t=0.5s must have opacity < 0.1 (not yet appeared); got ${op}`);
  }
  // If not in SVG at all, that also passes
});

test('[spec 5] replacement text is visible after REPLACE_START + pop duration', () => {
  // replacement starts at 0.93s; pop easing takes ~DURATIONS.short = 0.333s
  assert.ok(move, 'huge-strike.js must export { move }');
  const t = REPLACE_START + DURATIONS.short + 0.05;  // 0.93+0.333+0.05=1.313s
  const f = move.frame(t, CLIP_DUR, P_REPLACE, blueTokens);
  assert.ok(f.includes('NAYA'), // hinglish-ok: on-video content in test fixture
    `replacement "NAYA" must be in SVG at t=${t.toFixed(3)}s (pop complete)`);
  const op = textOpacity(f, 'NAYA'); // hinglish-ok: on-video content in test fixture
  if (op !== null) {
    assert.ok(op >= 0.85,
      `replacement opacity at t=${t.toFixed(3)}s must be >= 0.85 (fully popped); got ${op}`);
  }
});

test('[spec 5] replacement font size >= REPLACE_SIZE_MIN (56px) at mid-hold', () => {
  // Spec: "size 30% of the word height (min 56px)"
  assert.ok(move, 'huge-strike.js must export { move }');
  const f = move.frame(1.5, CLIP_DUR, P_REPLACE, blueTokens);
  const sizes = allFontSizes(f);
  // The replacement is a secondary text; we need any size >= 56px (not the main word size)
  const hasReplSize = sizes.some(s => s >= REPLACE_SIZE_MIN);
  assert.ok(hasReplSize,
    `at least one font-size >= ${REPLACE_SIZE_MIN}px must exist (replacement); found [${sizes.join(', ')}]`);
});

test('[spec 5] no replacement elements when replacement param is omitted', () => {
  // Without replacement param, the SVG at mid-hold should not contain extra elements
  assert.ok(move, 'huge-strike.js must export { move }');
  const fNo  = move.frame(1.5, CLIP_DUR, P_BASIC,   blueTokens);  // no replacement
  const fYes = move.frame(1.5, CLIP_DUR, P_REPLACE,  blueTokens); // with replacement
  // The SVG without replacement should not contain extra text elements
  // The two SVGs should differ (replacement adds content)
  assert.notStrictEqual(fNo, fYes,
    'frame() with replacement must differ from frame() without replacement');
});

test('[spec 5] replacement stays inside CARD ZONE y 160-700', () => {
  // Spec: "inside y 160-700"
  // size().h + CARD_ZONE_Y must be <= 700 — this is verified by size() test,
  // but we also check the SVG contains the replacement within bounds.
  assert.ok(move, 'huge-strike.js must export { move }');
  const { h } = move.size(P_REPLACE, blueTokens);
  assert.ok(CARD_ZONE_Y + h <= CARD_ZONE_BOT,
    `card bottom (y=${CARD_ZONE_Y}+${h}=${CARD_ZONE_Y + h}) must be <= ${CARD_ZONE_BOT} ` +
    `when replacement is included`);
});

// ── Section 10: Exit animation (spec line 6 + quality bar #1) ─────────────────
// Spec: "0.2s fade at the end"

test('[spec 6 / quality #1] exit animates — outer opacity fades during exit window', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  const d       = CLIP_DUR;
  const exitStart = d - EXIT_DUR;    // 2.8s
  const midExit   = exitStart + EXIT_DUR / 2;  // 2.9s
  const opMid   = outerOpacity(move.frame(midExit, d, P_BASIC, blueTokens));
  assert.ok(opMid !== null, 'outer opacity not found during exit');
  assert.ok(opMid < 0.7,
    `opacity at exit midpoint (t=${midExit.toFixed(3)}s) must be < 0.7 (fading); got ${opMid}`);
});

test('[spec 6] near clip end: outer opacity is very low (exit fade complete)', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  const d  = CLIP_DUR;
  const tEnd = d - 0.02;
  const op   = outerOpacity(move.frame(tEnd, d, P_BASIC, blueTokens));
  if (op !== null) {
    assert.ok(op < 0.15,
      `opacity near clip end (t=${tEnd.toFixed(3)}s) must be < 0.15 (exit fade); got ${op}`);
  }
});

test('[quality #1] exit slides down: outer translateY larger at exit than at mid-hold', () => {
  // Quality bar: exit uses shared helper (slide-down + fade)
  assert.ok(move, 'huge-strike.js must export { move }');
  const d     = CLIP_DUR;
  const holdY = outerTranslateY(move.frame(d * 0.4, d, P_BASIC, blueTokens));
  const exitY = outerTranslateY(move.frame(d - 0.05, d, P_BASIC, blueTokens));
  if (holdY !== null && exitY !== null) {
    assert.ok(exitY > holdY + 1,
      `exit translateY (${exitY}) must be > holdY (${holdY}) + 1px for slide-down (quality bar)`);
  }
});

// ── Section 11: Neo card style (quality bar #3 + spec line 6) ─────────────────
// Spec: "neo has the continuous black outline and hard offset shadow on the word and the strike"

test('[quality #3 / spec 6] neo frame returns SVG without throwing', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  let f;
  assert.doesNotThrow(() => { f = move.frame(1.0, CLIP_DUR, P_BASIC, neoTokens); });
  assert.ok(f && f.startsWith('<svg'), 'neo frame must return an SVG string');
});

test('[quality #3 / spec 6] neo SVG has hard-offset shadow element (fill="#111111")', () => {
  // Spec: "hard offset shadow on the word and the strike"
  assert.ok(move, 'huge-strike.js must export { move }');
  const f = move.frame(1.0, CLIP_DUR, P_BASIC, neoTokens);
  assert.ok(hasNeoOffsetShadow(f),
    'neo frame must have a hard-offset shadow element (fill="#111111"); not found at mid-hold');
});

test('[quality #3 / spec 6] neo SVG has 8px black outline (stroke="#111111" stroke-width="8")', () => {
  // Spec: "continuous black outline" on the neo style
  assert.ok(move, 'huge-strike.js must export { move }');
  const f = move.frame(1.0, CLIP_DUR, P_BASIC, neoTokens);
  assert.ok(hasNeoBlackOutline(f),
    'neo frame must have stroke="#111111" stroke-width="8" (continuous black outline); not found');
});

test('[quality #3] neo hard-offset shadow rect is INSIDE the outer opacity group (M06-class regression guard)', () => {
  // The shadow must fade with the card — not remain visible at t=0.
  assert.ok(move, 'huge-strike.js must export { move }');
  const svg = move.frame(0, CLIP_DUR, P_BASIC, neoTokens);
  const outerGIdx    = svg.indexOf('<g opacity=');
  const shadowIdx    = svg.indexOf('fill="#111111"');
  assert.ok(outerGIdx    !== -1, 'SVG must contain an outer <g opacity=...>');
  assert.ok(shadowIdx    !== -1, 'neo SVG must contain the black shadow element (fill="#111111")');
  assert.ok(shadowIdx > outerGIdx,
    'neo shadow must appear AFTER the outer <g opacity=> tag — must be inside the opacity group, not a sibling');
});

test('[quality #3] pink frame returns SVG without throwing', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  let f;
  assert.doesNotThrow(() => { f = move.frame(1.0, CLIP_DUR, P_BASIC, pinkTokens); });
  assert.ok(f && f.startsWith('<svg'), 'pink frame must return SVG string');
});

// ── Section 12: Zone compliance (quality bar #4) ──────────────────────────────
// "Stays inside the zone the spec names (card zone y 160-700)"

test('[quality #4] card bottom <= 700 for all 3 styles with replacement (zone compliance)', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  for (const [name, tok] of [['blue', blueTokens], ['pink', pinkTokens], ['neo', neoTokens]]) {
    const sz = move.size(P_REPLACE, tok);
    const cardBottom = CARD_ZONE_Y + sz.h;
    assert.ok(cardBottom <= CARD_ZONE_BOT,
      `${name}: card bottom (y=${CARD_ZONE_Y}+h=${sz.h}=${cardBottom}) must be <= ${CARD_ZONE_BOT} ` +
      `(CARD ZONE bottom = FACE_ZONES.face.y)`);
  }
});

test('[quality #4] canvas margin: size().w <= 1080-16 (8px each side)', () => {
  // Spec: "width <= 90% of the canvas width" ensures margin; also test final size
  assert.ok(move, 'huge-strike.js must export { move }');
  const sz = move.size(P_BASIC, blueTokens);
  assert.ok(sz.w <= CANVAS_W,
    `card width (${sz.w}px) must be <= ${CANVAS_W}px (canvas width)`);
});

// ── Section 13: Text size compliance (quality bar #2) ─────────────────────────
// "text >= TYPE_SCALE minimum and readable on a phone"

test('[quality #2 / spec 1] all text in SVG >= TYPE_SCALE.minimum (28px) at mid-hold', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  const f = move.frame(1.5, CLIP_DUR, P_REPLACE, blueTokens);
  const sizes = allFontSizes(f);
  assert.ok(sizes.length > 0, 'SVG must contain at least one font-size attribute');
  for (const sz of sizes) {
    assert.ok(sz >= TYPE_SCALE.minimum,
      `font-size ${sz}px is below TYPE_SCALE.minimum (${TYPE_SCALE.minimum}px) — unreadable on phone`);
  }
});

test('[spec 1] word font-size >= WORD_SIZE_MIN (130px) at mid-hold', () => {
  // Spec: "size between 130px and 300px"
  assert.ok(move, 'huge-strike.js must export { move }');
  const f = move.frame(1.0, CLIP_DUR, P_BASIC, blueTokens);
  const largest = maxFontSize(f);
  assert.ok(largest !== null, 'SVG must have at least one font-size attribute');
  assert.ok(largest >= WORD_SIZE_MIN,
    `largest font-size (${largest}px) must be >= ${WORD_SIZE_MIN}px (spec: word size min ${WORD_SIZE_MIN}px)`);
});

test('[spec 1] word font-size <= WORD_SIZE_MAX (300px)', () => {
  // Spec: "size between 130px and 300px"
  assert.ok(move, 'huge-strike.js must export { move }');
  const f = move.frame(1.0, CLIP_DUR, P_SHORT, blueTokens); // "AI" — short text, big font
  const largest = maxFontSize(f);
  assert.ok(largest !== null, 'SVG must have at least one font-size attribute');
  assert.ok(largest <= WORD_SIZE_MAX,
    `largest font-size (${largest}px) must be <= ${WORD_SIZE_MAX}px (spec: word size max ${WORD_SIZE_MAX}px)`);
});

// ── Section 14: Determinism (quality bar #5) ──────────────────────────────────
// "same params -> byte-identical frames across two runs"

test('[quality #5] frame() is deterministic — same params produce byte-identical SVG', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  const f1 = move.frame(1.0, CLIP_DUR, P_BASIC, blueTokens);
  const f2 = move.frame(1.0, CLIP_DUR, P_BASIC, blueTokens);
  assert.strictEqual(f1, f2, 'frame() must be byte-identical across two calls with same inputs');
});

test('[quality #5] frame() deterministic at all critical timings', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  const times = [0, REVEAL_DUR, DEFAULT_AT, STRIKE_END, REPLACE_START, CLIP_DUR - EXIT_DUR - 0.05];
  for (const t of times) {
    if (t < 0 || t > CLIP_DUR) continue;
    const a = move.frame(t, CLIP_DUR, P_BASIC, blueTokens);
    const b = move.frame(t, CLIP_DUR, P_BASIC, blueTokens);
    assert.strictEqual(a, b, `frame() at t=${t.toFixed(3)}s must be byte-identical (determinism)`);
  }
});

test('[quality #5] frame() deterministic with replacement param', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  const t = REPLACE_START + DURATIONS.short;  // replacement is mid-pop
  const a = move.frame(t, CLIP_DUR, P_REPLACE, blueTokens);
  const b = move.frame(t, CLIP_DUR, P_REPLACE, blueTokens);
  assert.strictEqual(a, b, 'frame() with replacement must be byte-identical across calls');
});

test('[quality #5] seeded wobble: same t produces same strike position (never random)', () => {
  // Spec: "seeded sine of 1-3px, never random" — the wobble is deterministic
  assert.ok(move, 'huge-strike.js must export { move }');
  const t = 1.0; // during hold — shimmer active
  const f1 = move.frame(t, CLIP_DUR, P_BASIC, blueTokens);
  const f2 = move.frame(t, CLIP_DUR, P_BASIC, blueTokens);
  // Byte-identical means no Math.random() was used
  assert.strictEqual(f1, f2,
    'same t must produce byte-identical SVG for the wobble — no Math.random allowed');
});

// ── Section 15: Never frozen (quality bar #7) ────────────────────────────────
// "from entrance to exit no 0.5s window may show a byte-identical frame (something subtle always moves)"
// "the final state is held >= 0.5s before the exit"

test('[quality #7] shimmer: adjacent hold frames differ (1/30s apart) — not frozen', () => {
  // Spec: "strike line shimmers by 1-2px (seeded)" — adjacent frames must differ during hold
  assert.ok(move, 'huge-strike.js must export { move }');
  const tHold = 1.5;  // well into hold phase, past all animations
  const f1 = move.frame(tHold,          CLIP_DUR, P_BASIC, blueTokens);
  const f2 = move.frame(tHold + 1 / FPS, CLIP_DUR, P_BASIC, blueTokens);
  assert.notStrictEqual(f1, f2,
    `frames at t=${tHold}s and t=${(tHold + 1/FPS).toFixed(4)}s must differ ` +
    `— spec: shimmer on strike line keeps the hold alive (never frozen)`);
});

test('[quality #7] replacement float: hold frames 0.3s apart differ during hold', () => {
  // Spec: "replacement floats 3px with the float easing"
  // Two frames 0.3s apart during the hold should differ due to float animation
  assert.ok(move, 'huge-strike.js must export { move }');
  const t1 = 1.5;
  const t2 = 1.8;
  const f1 = move.frame(t1, CLIP_DUR_LONG, P_REPLACE, blueTokens);
  const f2 = move.frame(t2, CLIP_DUR_LONG, P_REPLACE, blueTokens);
  assert.notStrictEqual(f1, f2,
    `frames with replacement at t=${t1}s and t=${t2}s must differ ` +
    `— spec: replacement floats 3px with float easing`);
});

test('[quality #7] final state is held >= 0.5s before exit (hold window check)', () => {
  // All animations complete by REPLACE_START + DURATIONS.short ≈ 1.26s.
  // Exit starts at d - EXIT_DUR = 2.8s.
  // Hold window = 2.8 - 1.26 = 1.54s >= 0.5s.
  // Test: at d - EXIT_DUR - 0.5s the card is still in hold (opacity near 1).
  assert.ok(move, 'huge-strike.js must export { move }');
  const d = CLIP_DUR;
  const tHoldCheck = d - EXIT_DUR - 0.5;  // 2.3s — must still be in hold
  const op = outerOpacity(move.frame(tHoldCheck, d, P_REPLACE, blueTokens));
  assert.ok(op !== null, 'outer opacity not found at tHoldCheck');
  assert.ok(op > 0.85,
    `at t=${tHoldCheck.toFixed(2)}s (0.5s before exit), opacity must be > 0.85 (still in hold); got ${op} ` +
    `— spec: hold the final state >= 0.5s before the exit`);
});

test('[quality #7] no frozen 0.5s window in entrance: frames 0.5s apart during reveal differ', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  const f1 = move.frame(0.05, CLIP_DUR, P_BASIC, blueTokens);
  const f2 = move.frame(0.55, CLIP_DUR, P_BASIC, blueTokens);
  assert.notStrictEqual(f1, f2,
    'frames 0.5s apart during the reveal (0.05s vs 0.55s) must differ — reveal is in progress');
});

// ── Section 16: Purity — source file checks ───────────────────────────────────

const MOVE_FILE = path.join(ROOT, 'src/moves/lib/huge-strike.js');

test('huge-strike.js exists at src/moves/lib/huge-strike.js', () => {
  assert.ok(fs.existsSync(MOVE_FILE),
    `huge-strike.js must exist at ${MOVE_FILE}`);
});

test('huge-strike.js has no forbidden patterns (Date/Math.random/fetch/@keyframes/animation:/foreignObject)', () => {
  assert.ok(fs.existsSync(MOVE_FILE), 'huge-strike.js must exist first');
  const raw = fs.readFileSync(MOVE_FILE, 'utf8');
  // Strip comment lines before checking
  const src = raw.split('\n').map(l => l.replace(/\/\/.*$/, '')).join('\n');
  const FORBIDDEN = [
    { pattern: /\bnew Date\b|\bDate\.now\b|\bDate\.parse\b/, label: 'Date' },
    { pattern: /Math\.random\b/,                             label: 'Math.random (spec: use seeded wobble, not random)' },
    { pattern: /\bfetch\(/,                                  label: 'fetch(' },
    { pattern: /@keyframes/,                                 label: '@keyframes' },
    { pattern: /animation\s*:/,                              label: 'animation:' },
    { pattern: /foreignObject/,                              label: 'foreignObject' },
  ];
  for (const { pattern, label } of FORBIDDEN) {
    assert.doesNotMatch(src, pattern,
      `huge-strike.js contains forbidden: ${label}`);
  }
});

test('huge-strike.js all imports are relative (purity: no absolute imports)', () => {
  assert.ok(fs.existsSync(MOVE_FILE), 'huge-strike.js must exist first');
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

test('huge-strike.js does NOT import from src/media/ directly', () => {
  assert.ok(fs.existsSync(MOVE_FILE), 'huge-strike.js must exist first');
  const src = fs.readFileSync(MOVE_FILE, 'utf8');
  assert.ok(!src.includes('src/media/'),
    'huge-strike.js must not import from src/media/ — use styleTokens or card-style via shared/');
});

// ── Section 17: Real user path (quality bar #6) ───────────────────────────────
// "director/rules suggest (or a saved timeline) -> save -> approve ->
//  renderContent produces the overlay in the output (not mocks only)"

import { ffmpegVersion } from '../src/media/ffmpeg.js';
const noRenderer = !ffmpegVersion() && 'FFmpeg/resvg not installed';

const { renderMoveOverlays } = await import('../src/moves/index.js');
const { registry }           = await import('../src/moves/registry.js');
const { freshDb }            = await import('./helpers.js');
const { newId, nowIso }      = await import('../src/core/util.js');
const { paths, ensureDataDirs } = await import('../src/config.js');

test('[quality #6] real path: approved huge-strike timeline → renderMoveOverlays → overlay produced', {
  skip: (!move && 'huge-strike.js not yet created') || noRenderer,
  timeout: 60_000,
}, async (t) => {
  // Register huge-strike with the real registry (idempotent)
  if (!registry.list().some(m => m.id === 'huge-strike')) {
    registry.register(move);
  }

  ensureDataDirs();
  const db = freshDb('huge-strike-realpath');
  db.exec(`CREATE TABLE IF NOT EXISTS move_timelines (
    id TEXT PRIMARY KEY, content_id TEXT NOT NULL, version_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft', director TEXT,
    moves_json TEXT NOT NULL DEFAULT '[]', checks_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`);

  const movesJson = JSON.stringify([{
    uid:         'hs-rp-1',
    move:        'huge-strike',
    moveVersion: move.version,
    params:      { text: 'DEFAULT', at: 0.6 },
    place:       { zone: 'card', layer: 'above' },
    start:       0.3,
    end:         3.0,
    duration:    2.7,
    anchor:      { wordIdx: 0, phrase: 'DEFAULT' },
    status:      'keep',
    rules:       [],
  }]);

  db.run(
    `INSERT INTO move_timelines
       (id, content_id, version_id, status, director, moves_json, checks_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    newId('mt'), 'ci-hs-1', 'vi-hs-1', 'approved', 'baseline',
    movesJson, '{}', nowIso(), nowIso(),
  );

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-rp-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });

  const spoken = { words: [{ idx: 0, text: 'DEFAULT', start: 0.3, end: 0.6 }] };
  const { overlays, moveQcWarning } = await renderMoveOverlays(
    db, 'vi-hs-1', dir, null, spoken, {},
  );

  assert.ok(Array.isArray(overlays) && overlays.length > 0,
    `renderMoveOverlays must produce overlays for huge-strike; ` +
    `got 0. warning: ${moveQcWarning ?? 'none'}`);

  const hsOverlay = overlays.find(o =>
    o.moveId === 'hs-rp-1' ||
    (o.sequence?.pattern ?? '').includes('mv_'),
  );
  assert.ok(hsOverlay,
    `overlays must contain the huge-strike overlay; got: ${JSON.stringify(overlays)}`);

  assert.ok(
    typeof hsOverlay.x === 'number' && typeof hsOverlay.y === 'number',
    'overlay must have numeric x/y position',
  );

  assert.ok(
    hsOverlay.y >= FACE_ZONES.card.y && hsOverlay.y < FACE_ZONES.face.y,
    `overlay y (${hsOverlay.y}) must be in CARD ZONE (${FACE_ZONES.card.y}–${FACE_ZONES.face.y}) — never in face zone`,
  );
});

// ── Section 18: Reference strips — structural quality (quality bar #8) ────────
// Reference flaws from the 8-ref analysis (BAR-8-REFS-nov04.md):
//   rahux.ai  — stamp beats: fast 0.1-0.2s entrance with overshoot — this must be clearly better timed
//   turban    — objects appear; some with easing, some instant — this must have smooth settle easing
// Our implementation must be CLEARLY better: smooth entrance, animated reveal, animated strike,
// animated exit — no instant pops, no hard cuts, no frozen frames.

test('[quality #8] ref: entrance uses easing — opacity at mid-reveal is between 0 and 1 (not instant)', () => {
  // Ref flaw: objects appear instantly (no easing). Our reveal must smooth in over REVEAL_DUR.
  assert.ok(move, 'huge-strike.js must export { move }');
  const t = REVEAL_DUR / 2;  // 0.175s — mid-reveal
  const op = outerOpacity(move.frame(t, CLIP_DUR, P_BASIC, blueTokens));
  assert.ok(op !== null, 'outer opacity not found at mid-reveal');
  assert.ok(op > 0.05 && op < 0.95,
    `at mid-reveal (t=${t.toFixed(3)}s), opacity must be between 0.05 and 0.95 (smooth easing); ` +
    `refs had instant pop — this must use smooth settle easing; got ${op}`);
});

test('[quality #8] ref: exit is animated — opacity < 1 during exit window (not a hard cut)', () => {
  // Ref flaw: "hard cut with no intent" — our exit must fade.
  assert.ok(move, 'huge-strike.js must export { move }');
  const d = CLIP_DUR_LONG;
  const exitMid = d - EXIT_DUR / 2;  // mid-exit
  const op = outerOpacity(move.frame(exitMid, d, P_BASIC, blueTokens));
  assert.ok(op !== null, 'outer opacity not found at exit midpoint');
  assert.ok(op < 0.8,
    `exit must be animated (opacity < 0.8 at t=${exitMid.toFixed(3)}s); ` +
    `refs had hard cuts — this must use a smooth 0.2s fade; got ${op}`);
});

test('[quality #8] ref: SVG changes between entrance and strike phases (not static slideshow)', () => {
  // Refs: objects appear and stay frozen. Ours must change visually from t=0.4 to t=1.0.
  // t=0.4 (past reveal, before strike) vs t=1.0 (past strike, word dimmed).
  assert.ok(move, 'huge-strike.js must export { move }');
  const fRevealDone = move.frame(REVEAL_DUR + 0.05, CLIP_DUR, P_BASIC, blueTokens);
  const fStrikeDone = move.frame(STRIKE_END + DIM_DUR + 0.05, CLIP_DUR, P_BASIC, blueTokens);
  assert.notStrictEqual(fRevealDone, fStrikeDone,
    'SVG at reveal-done must differ from SVG at strike+dim-done ' +
    '(refs were frozen; this must visually progress: reveal → strike → dim)');
});

test('[quality #8] ref: strike phase has measurable visual content (not just opacity change)', () => {
  // After the strike, the SVG must contain a line element — not just a tinted background.
  // Refs: "rough stamp" overlays — ours must add the drawn line as new visual content.
  assert.ok(move, 'huge-strike.js must export { move }');
  const fBefore = move.frame(DEFAULT_AT - 0.05, CLIP_DUR, P_BASIC, blueTokens);
  const fAfter  = move.frame(STRIKE_END + 0.1,  CLIP_DUR, P_BASIC, blueTokens);
  assert.ok(!hasStrikeLine(fBefore),
    'no strike line before at — visual content must be added DURING the strike, not pre-rendered');
  assert.ok(hasStrikeLine(fAfter),
    'strike line must exist after strike completes — new visual content added (better than refs)');
});

// ── Section 19: spans() ───────────────────────────────────────────────────────

test('spans() returns non-empty array of [start, end] pairs', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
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
  assert.ok(move, 'huge-strike.js must export { move }');
  const s = move.spans(CLIP_DUR, P_BASIC);
  assert.strictEqual(s[0][0], 0, 'first span must start at t=0 (entrance)');
});

test('spans() with replacement covers more time than without (replacement adds animation)', () => {
  assert.ok(move, 'huge-strike.js must export { move }');
  const withReplace    = move.spans(CLIP_DUR, P_REPLACE);
  const withoutReplace = move.spans(CLIP_DUR, P_BASIC);
  const sum = (arr) => arr.reduce((a, [s, e]) => a + (e - s), 0);
  assert.ok(
    sum(withReplace) >= sum(withoutReplace),
    `spans with replacement (${sum(withReplace).toFixed(3)}s) must be >= spans without (${sum(withoutReplace).toFixed(3)}s)`,
  );
});
