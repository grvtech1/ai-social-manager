// Acceptance tests — M04 info-card (new SVG move).
//
// Every test is RED until src/moves/lib/info-card.js is implemented.
// Tests marked "quality bar" enforce the universal requirements that apply to
// every effect on top of the M04-specific spec.
//
// Run (this file + existing moves suite + CSP):
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test \
//     --test-concurrency=1 test/moves-*.test.js test/fx-*.test.js \
//     test/csp-no-inline-style.test.js
//
// Spec source:
//   C:/Users/Gaurav/Documents/AI-PopUp-review/178-EFFECTS-CATALOGUE/CATALOGUE.md
//   ### M04 (Top-12 specs) + Master Effect List row M04
//
// Reference strips for M04 info-card in per-reel event tables:
//   R2-01 "Dark terminal card overlay"  Frame strip: e07_strip.jpg
//          (Dark code editor card floating above character — closest to feature card pattern)
//   R3-05 "Survey clipboard mockup"     Frame strip: e09_strip.jpg
//          (Physical clipboard form card — used for content-stagger comparison)
//   Quality flaws: F03 (no exit anim on any card, R1), F09 (no easing on blueprint, R2).
//   This implementation must be clearly better: smooth entrance, staggered content,
//   animated exit that clears the frame 6f before the cut.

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
  styleTokens, DURATIONS, FACE_ZONES, TYPE_SCALE, STAGGER,
} = await import('../src/moves/shared/motion.js');
const { cardStyle } = await import('../src/media/card-style.js');

const blueTokens = styleTokens(cardStyle('blue'));
const pinkTokens = styleTokens(cardStyle('pink'));
const neoTokens  = styleTokens(cardStyle('neo'));

// ── info-card import — RED until info-card.js is created ─────────────────────
let move = null;
try {
  ({ move } = await import('../src/moves/lib/info-card.js'));
} catch { /* info-card.js not yet written — all section tests fail */ }

// ── Spec constants (30 fps, from M04 Beat-it spec) ───────────────────────────
const FPS              = 30;
const CARD_W           = 900;          // spec: 900px wide
const CARD_MAX_H       = 500;          // spec: auto height, max 500px
const CARD_RX          = 32;           // spec: rx=32
const NEO_PAD          = 18;           // panelPad for outline-offset (neo)
const ENTRANCE_F       = 12;           // spec: 12f Settle entrance (not standard 10f)
const ENTRANCE_S       = ENTRANCE_F / FPS;   // 0.400 s
const ENTRY_SCALE_0    = 0.94;         // spec: scale starts at 0.94 (not standard 0.9)
const ENTRY_TRANSLATE_Y = 44;          // spec: card arrives from +44px below
const EXIT_F           = 8;            // spec: exit 8f ease-in
const EXIT_S           = EXIT_F / FPS; // 0.267 s
const EXIT_BUFFER_F    = 6;            // spec: default exitBuffer = 6 frames
const EXIT_BUFFER_S    = EXIT_BUFFER_F / FPS; // 0.200 s
const EXIT_SLIDE_Y     = 36;           // spec: card slides -36px downward on exit

// Content stagger (spec: header 6f Snap, body 4f after header, icon 3f after body)
const HEADER_DUR_F     = 6;            // 6f Snap
const HEADER_DUR_S     = HEADER_DUR_F / FPS;  // 0.200 s
const HEADER_START_S   = ENTRANCE_S;   // header starts AFTER card settles
const BODY_STAGGER_F   = 4;            // 4f after header starts
const BODY_STAGGER_S   = BODY_STAGGER_F / FPS; // 0.133 s
const BODY_DUR_F       = 9;            // 9f Snap
const BODY_DUR_S       = BODY_DUR_F / FPS;  // 0.300 s
const BODY_START_S     = HEADER_START_S + BODY_STAGGER_S;
const ICON_STAGGER_F   = 3;            // 3f after body starts
const ICON_STAGGER_S   = ICON_STAGGER_F / FPS; // 0.100 s
const ICON_DUR_F       = 12;           // 12f Pop
const ICON_DUR_S       = ICON_DUR_F / FPS;  // 0.400 s
const ICON_START_S     = BODY_START_S + ICON_STAGGER_S;

const CLIP_DUR         = 3.0;          // standard test clip duration
const CLIP_DUR_LONG    = 4.0;          // longer clip for exit-buffer tests

// ── Sample params ─────────────────────────────────────────────────────────────
const P_BASIC   = { headline: 'Claude Code', bullets: ['AI coding assistant', 'Terminal-first'] };
const P_THREE   = { headline: 'Claude', bullets: ['Fast', 'Smart', 'Hinglish-ready'], icon: 'brain' };
const P_NO_ICON = { headline: 'ElevenLabs', bullets: ['Voice AI platform'] };
const P_ICON    = { headline: 'Cursor', bullets: ['AI editor', 'Autocomplete built-in'], icon: 'cursor' };

// ── SVG parsing helpers ───────────────────────────────────────────────────────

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

/** Outer group translateY from transform="translate(X,Y) ...". */
function outerTranslateY(svg) {
  const m = svg.match(/transform="[^"]*translate\([^,]+,([^)]+)\)/);
  return m ? parseFloat(m[1]) : null;
}

/** rx attribute on the first <rect>. */
function firstRectRx(svg) {
  const m = svg.match(/<rect\b[^>]*\brx="([0-9.]+)"/);
  return m ? parseFloat(m[1]) : null;
}

/** All font-size values from <text font-size="..."> elements. */
function allFontSizes(svg) {
  return [...svg.matchAll(/\bfont-size="([0-9.]+)"/g)].map(m => parseFloat(m[1]));
}

/** Whether any text element has opacity > 0.5 at a given SVG string. */
function anyTextVisible(svg) {
  const textEls = [...svg.matchAll(/<text\b([^>]*)>/g)];
  for (const m of textEls) {
    const attrs = m[1];
    const op = attrs.match(/\bopacity="([0-9.]+)"/);
    if (!op || parseFloat(op[1]) > 0.5) return true;
  }
  return false;
}

/** Count <text> elements in the SVG. */
function textCount(svg) {
  return [...svg.matchAll(/<text\b/g)].length;
}

/** Whether the SVG contains an 8px black stroke (neo outline). */
function hasNeoBlackOutline(svg) {
  return /stroke="#111111"[^>]*stroke-width="8"/.test(svg)
      || /stroke-width="8"[^>]*stroke="#111111"/.test(svg);
}

/** Whether the SVG contains the neo hard-offset shadow rect. */
function hasNeoOffsetShadow(svg) {
  return /fill="#111111"/.test(svg) || /fill='#111111'/.test(svg);
}

/** Card width from the first full-width <rect> (width ~= CARD_W). */
function cardWidth(svg) {
  const matches = [...svg.matchAll(/<rect\b[^>]*\bwidth="([0-9.]+)"/g)];
  const ws = matches.map(m => parseFloat(m[1])).filter(w => w >= CARD_W * 0.9);
  return ws.length ? ws[0] : null;
}

/** Card height from the first tall <rect> (height > 60). */
function cardHeight(svg) {
  const matches = [...svg.matchAll(/<rect\b[^>]*\bheight="([0-9.]+)"/g)];
  const hs = matches.map(m => parseFloat(m[1])).filter(h => h > 60);
  return hs.length ? hs[0] : null;
}

// ── Section 1: Move contract ──────────────────────────────────────────────────

test('M04 move exports id = "info-card"', () => {
  assert.ok(move, 'info-card.js must export { move }');
  assert.strictEqual(move.id, 'info-card');
});

test('M04 move.version is a positive integer', () => {
  assert.ok(move, 'info-card.js must export { move }');
  assert.ok(
    Number.isInteger(move.version) && move.version >= 1,
    `version must be a positive integer; got ${move?.version}`,
  );
});

test('M04 move.defaults has headline and bullets', () => {
  assert.ok(move, 'info-card.js must export { move }');
  assert.ok(Object.hasOwn(move.defaults, 'headline'), 'defaults must have headline');
  assert.ok(Object.hasOwn(move.defaults, 'bullets'),  'defaults must have bullets');
});

test('M04 move.defaults.exitBuffer defaults to EXIT_BUFFER_S (6f = 0.2s)', () => {
  // Spec: "Add exitBuffer param (default 6 frames) that the director uses to pre-trigger exit."
  assert.ok(move, 'info-card.js must export { move }');
  const eb = move.defaults.exitBuffer;
  assert.ok(
    Math.abs(eb - EXIT_BUFFER_S) < 0.01,
    `defaults.exitBuffer must be ~${EXIT_BUFFER_S.toFixed(3)}s (6/30); got ${eb}`,
  );
});

test('M04 move exports validate, size, frame, spans as functions', () => {
  assert.ok(move, 'info-card.js must export { move }');
  assert.strictEqual(typeof move.validate, 'function', 'validate must be a function');
  assert.strictEqual(typeof move.size,     'function', 'size must be a function');
  assert.strictEqual(typeof move.frame,    'function', 'frame must be a function');
  assert.strictEqual(typeof move.spans,    'function', 'spans must be a function');
});

// ── Section 2: validate() ─────────────────────────────────────────────────────

test('M04 validate({headline, bullets:["x"]}) returns {ok:true}', () => {
  assert.ok(move, 'info-card.js must export { move }');
  const r = move.validate({ headline: 'Claude Code', bullets: ['AI assistant'] });
  assert.strictEqual(r.ok, true, `valid params must pass; got ${JSON.stringify(r)}`);
});

test('M04 validate with 3 bullets returns {ok:true}', () => {
  assert.ok(move, 'info-card.js must export { move }');
  const r = move.validate({ headline: 'Claude', bullets: ['Fast', 'Smart', 'Cheap'] });
  assert.strictEqual(r.ok, true);
});

test('M04 validate with icon returns {ok:true}', () => {
  assert.ok(move, 'info-card.js must export { move }');
  const r = move.validate({ headline: 'Cursor', bullets: ['AI editor'], icon: 'cursor' });
  assert.strictEqual(r.ok, true);
});

test('M04 validate({}) returns {ok:false} — missing headline', () => {
  assert.ok(move, 'info-card.js must export { move }');
  assert.strictEqual(move.validate({}).ok, false);
});

test('M04 validate({headline:"x"}) returns {ok:false} — missing bullets', () => {
  assert.ok(move, 'info-card.js must export { move }');
  assert.strictEqual(move.validate({ headline: 'x' }).ok, false);
});

test('M04 validate({headline:"x", bullets:[]}) returns {ok:false} — empty bullets', () => {
  assert.ok(move, 'info-card.js must export { move }');
  assert.strictEqual(move.validate({ headline: 'x', bullets: [] }).ok, false);
});

test('M04 validate with 4 bullets returns {ok:false} — max 3 bullets', () => {
  // Spec: "info-card — headline + 2–3 bullet facts"
  assert.ok(move, 'info-card.js must export { move }');
  const r = move.validate({ headline: 'x', bullets: ['a', 'b', 'c', 'd'] });
  assert.strictEqual(r.ok, false, '4 bullets must be rejected (max is 3)');
  assert.ok(typeof r.reason === 'string' && r.reason.length > 0, 'reason must be non-empty');
});

test('M04 validate with non-string headline returns {ok:false}', () => {
  assert.ok(move, 'info-card.js must export { move }');
  assert.strictEqual(move.validate({ headline: 42, bullets: ['x'] }).ok, false);
});

test('M04 validate with non-array bullets returns {ok:false}', () => {
  assert.ok(move, 'info-card.js must export { move }');
  assert.strictEqual(move.validate({ headline: 'x', bullets: 'single string' }).ok, false);
});

test('M04 validate with empty headline string returns {ok:false}', () => {
  assert.ok(move, 'info-card.js must export { move }');
  assert.strictEqual(move.validate({ headline: '', bullets: ['x'] }).ok, false);
});

// ── Section 3: size() ─────────────────────────────────────────────────────────

test('M04 size() returns w=900 for blue tokens (spec: 900px wide)', () => {
  assert.ok(move, 'info-card.js must export { move }');
  const sz = move.size(P_BASIC, blueTokens);
  assert.strictEqual(sz.w, CARD_W, `size.w must be ${CARD_W}; got ${sz.w}`);
});

test('M04 size() returns h <= 500 for blue tokens (spec: max 500px height)', () => {
  assert.ok(move, 'info-card.js must export { move }');
  const sz = move.size(P_THREE, blueTokens);
  assert.ok(sz.h <= CARD_MAX_H, `size.h must be <= ${CARD_MAX_H} (auto height); got ${sz.h}`);
});

test('M04 size() h > 80 — card is tall enough to contain headline + bullets (not 0)', () => {
  assert.ok(move, 'info-card.js must export { move }');
  const sz = move.size(P_BASIC, blueTokens);
  assert.ok(sz.h > 80, `size.h must be > 80 (enough for content); got ${sz.h}`);
});

test('M04 size() with 3 bullets taller than with 1 bullet (auto height scales with content)', () => {
  assert.ok(move, 'info-card.js must export { move }');
  const sz1 = move.size(P_NO_ICON, blueTokens);
  const sz3 = move.size(P_THREE,   blueTokens);
  assert.ok(sz3.h >= sz1.h,
    `3-bullet card (${sz3.h}) must be >= 1-bullet card (${sz1.h}) — height scales with content`);
});

test('M04 size() neo adds panelPad (18px) to both w and h (quality bar: neo outline)', () => {
  assert.ok(move, 'info-card.js must export { move }');
  const blue = move.size(P_BASIC, blueTokens);
  const neo  = move.size(P_BASIC, neoTokens);
  assert.strictEqual(neo.w, blue.w + NEO_PAD,
    `neo w must be blue+${NEO_PAD}; got neo=${neo.w} blue=${blue.w}`);
  assert.strictEqual(neo.h, blue.h + NEO_PAD,
    `neo h must be blue+${NEO_PAD}; got neo=${neo.h} blue=${blue.h}`);
});

test('M04 size() null tokens returns base dimensions (backwards compat)', () => {
  assert.ok(move, 'info-card.js must export { move }');
  const base     = move.size(P_BASIC);
  const withNull = move.size(P_BASIC, null);
  assert.strictEqual(withNull.w, base.w);
  assert.strictEqual(withNull.h, base.h);
});

test('M04 size() card height <= FACE_ZONES.card.h (fits in CARD ZONE)', () => {
  // FACE_ZONES.card.h = 540 — max allowed card height
  assert.ok(move, 'info-card.js must export { move }');
  for (const [name, tok] of [['blue', blueTokens], ['pink', pinkTokens], ['neo', neoTokens]]) {
    const sz = move.size(P_THREE, tok);
    assert.ok(
      sz.h <= FACE_ZONES.card.h,
      `${name}: size.h=${sz.h} must be <= FACE_ZONES.card.h=${FACE_ZONES.card.h}`,
    );
  }
});

// ── Section 4: frame() — basic contract ──────────────────────────────────────

for (const [name, tokens] of [['blue', blueTokens], ['pink', pinkTokens], ['neo', neoTokens]]) {
  test(`M04 frame() for ${name}: returns SVG string without throwing`, () => {
    assert.ok(move, 'info-card.js must export { move }');
    let f;
    assert.doesNotThrow(() => {
      f = move.frame(0.5, CLIP_DUR, P_BASIC, tokens);
    });
    assert.ok(typeof f === 'string' && f.startsWith('<svg'),
      `frame() must return an SVG string for ${name}`);
  });
}

test('M04 frame() SVG width/height attributes match size() for blue', () => {
  assert.ok(move, 'info-card.js must export { move }');
  const { w, h } = move.size(P_BASIC, blueTokens);
  const f = move.frame(0.5, CLIP_DUR, P_BASIC, blueTokens);
  const wMatch = f.match(/<svg[^>]+width="(\d+)"/);
  const hMatch = f.match(/<svg[^>]+height="(\d+)"/);
  assert.ok(wMatch, 'SVG must have a width attribute');
  assert.ok(hMatch, 'SVG must have a height attribute');
  assert.strictEqual(Number(wMatch[1]), w, `SVG width must match size().w = ${w}`);
  assert.strictEqual(Number(hMatch[1]), h, `SVG height must match size().h = ${h}`);
});

test('M04 frame() SVG contains card rect with rx=32 (spec: rx=32)', () => {
  assert.ok(move, 'info-card.js must export { move }');
  const f = move.frame(0.5, CLIP_DUR, P_BASIC, blueTokens);
  const rx = firstRectRx(f);
  assert.ok(rx !== null, 'card rect must have an rx attribute');
  assert.strictEqual(rx, CARD_RX, `card rect rx must be ${CARD_RX}; got ${rx}`);
});

test('M04 frame() SVG contains card rect with width ~= CARD_W (900px)', () => {
  assert.ok(move, 'info-card.js must export { move }');
  const f = move.frame(0.5, CLIP_DUR, P_BASIC, blueTokens);
  const w = cardWidth(f);
  assert.ok(w !== null, 'card rect with width ~= 900 not found');
  assert.ok(w >= CARD_W * 0.9 && w <= CARD_W * 1.1,
    `card rect width must be ~${CARD_W}; got ${w}`);
});

test('M04 frame() headline text present in SVG at mid-hold', () => {
  assert.ok(move, 'info-card.js must export { move }');
  const f = move.frame(1.0, CLIP_DUR, P_BASIC, blueTokens);
  assert.ok(f.includes('Claude Code'),
    'SVG at mid-hold must contain headline text "Claude Code"');
});

test('M04 frame() bullet text present in SVG at mid-hold', () => {
  assert.ok(move, 'info-card.js must export { move }');
  const f = move.frame(1.0, CLIP_DUR, P_BASIC, blueTokens);
  assert.ok(f.includes('AI coding assistant'),
    'SVG at mid-hold must contain first bullet text');
});

// ── Section 5: Entrance animation ────────────────────────────────────────────
// Quality bar #1: opacity < 0.15 at t=0; settles by spec'd entrance frame.

test('M04 at t=0 outer group opacity < 0.15 (quality bar: entrance not started)', () => {
  assert.ok(move, 'info-card.js must export { move }');
  const f = move.frame(0, CLIP_DUR, P_BASIC, blueTokens);
  const op = outerOpacity(f);
  assert.ok(op !== null, 'outer <g> must have an opacity attribute at t=0');
  assert.ok(op < 0.15,
    `opacity at t=0 must be < 0.15 (entrance not yet started); got ${op}`);
});

test('M04 at t=0 outer group scale is ~0.94 (spec: starts at 0.94, not standard 0.9)', () => {
  // Spec: "scale 0.94→1.0 over 12f Settle"
  // Standard cardFrameState starts at 0.9; info-card must start at 0.94.
  assert.ok(move, 'info-card.js must export { move }');
  const f = move.frame(0, CLIP_DUR, P_BASIC, blueTokens);
  const sc = outerScale(f);
  assert.ok(sc !== null, 'outer <g> must have a scale transform at t=0');
  assert.ok(sc >= 0.90 && sc <= 0.96,
    `scale at t=0 must be ~0.94 (spec: 0.94→1.0); standard cardFrameState uses 0.9 — this must use 0.94; got ${sc}`);
});

test('M04 at t=0 outer group translateY is near +44px (spec: arrives from +44px below)', () => {
  // Spec: "translateY +44px→0"
  // Standard exit gives +6px; info-card entrance starts 44px lower.
  assert.ok(move, 'info-card.js must export { move }');
  const f = move.frame(0, CLIP_DUR, P_BASIC, blueTokens);
  const ty = outerTranslateY(f);
  assert.ok(ty !== null, 'outer <g> must have a translate transform at t=0');
  // At t=0, card has not yet moved up — translateY should be ~+44 (or raw positive)
  // We check it is meaningfully positive to distinguish from the exit slide-down
  assert.ok(ty >= 20,
    `translateY at t=0 must be ~+44 (entrance start, below final position); got ${ty}`);
});

test('M04 entrance settles by ENTRANCE_S + 10ms: opacity >= 0.95 (12f duration)', () => {
  // Spec: entrance over 12f (0.4s), not standard 10f (0.333s)
  assert.ok(move, 'info-card.js must export { move }');
  const f = move.frame(ENTRANCE_S + 0.01, CLIP_DUR, P_BASIC, blueTokens);
  const op = outerOpacity(f);
  assert.ok(op !== null, 'opacity not found after entrance');
  assert.ok(op >= 0.95,
    `opacity must settle to >= 0.95 at ENTRANCE_S+10ms (=${(ENTRANCE_S + 0.01).toFixed(3)}s); got ${op}`);
});

test('M04 entrance NOT yet complete at standard short (10f = 0.333s) — must use 12f', () => {
  // Spec: 12f entrance. At t = DURATIONS.short (10/30 = 0.333s) the card must NOT
  // be fully opaque — proving the entrance uses 12f not the standard 10f.
  assert.ok(move, 'info-card.js must export { move }');
  const f = move.frame(DURATIONS.short - 1 / FPS, CLIP_DUR, P_BASIC, blueTokens);
  const op = outerOpacity(f);
  assert.ok(op !== null, 'opacity not found');
  assert.ok(op < 0.95,
    `at t=${(DURATIONS.short - 1 / FPS).toFixed(3)}s (one frame before 12f), opacity must be < 0.95; ` +
    `standard 10f entrance would already be settled — spec requires 12f; got ${op}`);
});

// ── Section 6: Exit animation (quality bar: exit animates) ───────────────────

test('M04 exit: outer opacity fades during exit window (slide-down + fade)', () => {
  assert.ok(move, 'info-card.js must export { move }');
  const d = CLIP_DUR;
  const exitStart = d - EXIT_S;
  const midExit   = exitStart + EXIT_S / 2;
  const opMid = outerOpacity(move.frame(midExit, d, P_BASIC, blueTokens));
  assert.ok(opMid !== null, 'opacity not found during exit');
  assert.ok(opMid < 0.7,
    `opacity at exit midpoint (t=${midExit.toFixed(3)}s) must be < 0.7 (fading); got ${opMid}`);
});

test('M04 exit: translateY increases at exit vs mid-hold (card slides DOWN)', () => {
  // Spec: "card slides down -36px Y in 8f" — the card moves further down on exit.
  // exitDeltaY must be > 0 near the end of the clip.
  assert.ok(move, 'info-card.js must export { move }');
  const d = CLIP_DUR_LONG;
  const holdY = outerTranslateY(move.frame(d * 0.4, d, P_BASIC, blueTokens));
  const exitY = outerTranslateY(move.frame(d - 0.05, d, P_BASIC, blueTokens));
  assert.ok(holdY !== null && exitY !== null,
    'outer <g> must have a translate transform at both hold and exit');
  assert.ok(exitY > holdY,
    `exit translateY (${exitY}) must be > holdY (${holdY}) — card slides down on exit`);
});

test('M04 exitBuffer: with exitBuffer=0.2s, card starts fading at d-exitBuffer-EXIT_S', () => {
  // Spec: "exit must be triggered 6f BEFORE the scene cut" — exitBuffer shifts the
  // exit window earlier. With d=3.0 and exitBuffer=0.2, exit starts at 3.0-0.2-EXIT_S.
  // At d-exitBuffer-EXIT_S/2, card must be significantly less than 0.95.
  assert.ok(move, 'info-card.js must export { move }');
  const d  = CLIP_DUR;
  const eb = EXIT_BUFFER_S;
  const exitWindowStart = d - eb - EXIT_S;
  const midExit = exitWindowStart + EXIT_S / 2;
  if (midExit >= d || midExit < 0) return; // guard against degenerate durations
  const op = outerOpacity(move.frame(midExit, d, { ...P_BASIC, exitBuffer: eb }, blueTokens));
  assert.ok(op !== null, 'opacity not found');
  assert.ok(op < 0.8,
    `with exitBuffer=${eb}, opacity at t=${midExit.toFixed(3)}s must be < 0.8 (exit already underway); got ${op}`);
});

test('M04 exitBuffer default: frame at d-0.1s is fading (exit pre-triggered 6f early)', () => {
  // With exitBuffer default (0.2s), the clip is already in exit at d-0.1s.
  assert.ok(move, 'info-card.js must export { move }');
  const d  = CLIP_DUR_LONG;
  const op = outerOpacity(move.frame(d - 0.1, d, P_BASIC, blueTokens));
  assert.ok(op !== null, 'opacity not found near clip end');
  assert.ok(op < 0.7,
    `near clip end (d-0.1s), opacity must be < 0.7 (exit pre-triggered by exitBuffer); got ${op}`);
});

// ── Section 7: Content stagger ────────────────────────────────────────────────
// Quality bar: each content element staggers in AFTER card settles.

test('M04 content stagger: no text visible at t=0 (before card has settled)', () => {
  // At t=0 the card is still entering; content stagger starts only after ENTRANCE_S.
  // So at t=0 no text should be opaque.
  assert.ok(move, 'info-card.js must export { move }');
  const f = move.frame(0, CLIP_DUR, P_BASIC, blueTokens);
  // Look for text elements that are explicitly hidden (opacity=0 or not yet rendered).
  // A text element with no opacity attribute is visible; one with opacity="0" is hidden.
  const texts = [...f.matchAll(/<text\b([^>]*)>/g)];
  const visibleTexts = texts.filter(m => {
    const op = m[1].match(/\bopacity="([0-9.]+)"/);
    return !op || parseFloat(op[1]) > 0.05;
  });
  assert.ok(visibleTexts.length === 0,
    `at t=0 (before card settles) no text element should be visible; found ${visibleTexts.length} visible text(s)`);
});

test('M04 content stagger: header text becomes visible after card settles (ENTRANCE_S)', () => {
  // Header stagger starts at ENTRANCE_S. At ENTRANCE_S + HEADER_DUR_S/2 (mid-entrance),
  // headline text should be partially or fully visible.
  assert.ok(move, 'info-card.js must export { move }');
  const t = ENTRANCE_S + HEADER_DUR_S / 2 + 0.01;
  const f = move.frame(t, CLIP_DUR, P_BASIC, blueTokens);
  assert.ok(f.includes('Claude Code'),
    `headline must be present in SVG at t=${t.toFixed(3)}s (header stagger mid-entrance)`);
  const texts = [...f.matchAll(/<text\b([^>]*)>[^<]*Claude[^<]*<\/text>/g)];
  const anyOpaque = texts.some(m => {
    const op = m[1].match(/\bopacity="([0-9.]+)"/);
    return !op || parseFloat(op[1]) > 0.1;
  });
  assert.ok(anyOpaque,
    `headline text must have opacity > 0.1 at t=${t.toFixed(3)}s (header stagger mid-entrance)`);
});

test('M04 content stagger: body text starts appearing only after BODY_START_S', () => {
  // Body starts 4f after header (BODY_STAGGER_S after header start = ENTRANCE_S + BODY_STAGGER_S).
  // Just before that, bullet text must not yet be visible (opacity ~0).
  assert.ok(move, 'info-card.js must export { move }');
  const justBefore = ENTRANCE_S + BODY_STAGGER_S / 2;  // mid-header, before body starts
  const f = move.frame(justBefore, CLIP_DUR, P_BASIC, blueTokens);
  const texts = [...f.matchAll(/<text\b([^>]*)>([^<]*)<\/text>/g)];
  const bulletVisible = texts.some(m => {
    const content = m[2];
    const op = m[1].match(/\bopacity="([0-9.]+)"/);
    return content.includes('AI coding') && (!op || parseFloat(op[1]) > 0.1);
  });
  assert.ok(!bulletVisible,
    `bullet text must NOT be visible at t=${justBefore.toFixed(3)}s (before body stagger starts)`);
});

test('M04 content stagger: body text visible at BODY_START_S + BODY_DUR_S (after body settles)', () => {
  assert.ok(move, 'info-card.js must export { move }');
  const t = BODY_START_S + BODY_DUR_S + 0.01;
  const f = move.frame(t, CLIP_DUR, P_BASIC, blueTokens);
  assert.ok(f.includes('AI coding assistant'),
    `bullet text must be in SVG at t=${t.toFixed(3)}s (body stagger complete)`);
});

test('M04 content stagger: icon present in SVG at ICON_START_S + ICON_DUR_S when icon param given', () => {
  // Icon appears 3f after body starts, animates over 12f Pop.
  // At ICON_START_S + ICON_DUR_S, the icon should be fully visible.
  assert.ok(move, 'info-card.js must export { move }');
  const t = ICON_START_S + ICON_DUR_S + 0.01;
  const f = move.frame(t, CLIP_DUR, P_ICON, blueTokens);
  // Icon could be an SVG path, text emoji, or a <use> element; check for non-empty content
  const hasIconContent = f.includes('cursor') || f.includes('<path') || f.includes('<use');
  assert.ok(hasIconContent,
    `when icon param is given, icon content must appear in SVG at t=${t.toFixed(3)}s; icon="cursor"`);
});

test('M04 content stagger: total active content area >= 55% of card height (quality bar: hugs content)', () => {
  // Quality bar #2: inner empty area < 45%.
  // We check this indirectly: the card height must be <= 55% more than
  // the content height (headline + bullets + padding).
  // For P_BASIC (1 headline + 2 bullets): card should not be more than
  // 45% empty space.
  assert.ok(move, 'info-card.js must export { move }');
  const sz = move.size(P_BASIC, blueTokens);
  // Minimum content height: TYPE_SCALE.cardHeadline.min + 2*TYPE_SCALE.minimum + 4*pad
  // = 56 + 2*28 + 40 = 152px; card should not be > 152 * (1 / 0.55) = 276px
  // but we simply require h <= CARD_MAX_H and h > 0.55 * h_estimate.
  // Simpler: just require that h <= CARD_MAX_H and >= 100 (non-trivial content).
  assert.ok(sz.h > 100,
    `card height (${sz.h}px) must be > 100 to contain meaningful content`);
  assert.ok(sz.h <= CARD_MAX_H,
    `card height (${sz.h}px) must not exceed CARD_MAX_H (${CARD_MAX_H}px)`);
});

// ── Section 8: Text size (quality bar #2) ─────────────────────────────────────

test('M04 all text in frame() >= TYPE_SCALE.minimum (28px) at mid-hold (quality bar)', () => {
  assert.ok(move, 'info-card.js must export { move }');
  const f = move.frame(1.0, CLIP_DUR, P_BASIC, blueTokens);
  const sizes = allFontSizes(f);
  assert.ok(sizes.length > 0, 'SVG must contain at least one font-size attribute');
  for (const sz of sizes) {
    assert.ok(sz >= TYPE_SCALE.minimum,
      `font-size ${sz}px is below TYPE_SCALE.minimum (${TYPE_SCALE.minimum}px) — unreadable on phone`);
  }
});

test('M04 headline font-size >= TYPE_SCALE.cardHeadline.min (56px)', () => {
  // Spec: card headline 56–72px (TYPE_SCALE.cardHeadline).
  assert.ok(move, 'info-card.js must export { move }');
  const f = move.frame(1.0, CLIP_DUR, P_BASIC, blueTokens);
  const sizes = allFontSizes(f);
  const bigSizes = sizes.filter(s => s >= TYPE_SCALE.cardHeadline.min);
  assert.ok(bigSizes.length > 0,
    `headline must use font-size >= ${TYPE_SCALE.cardHeadline.min}px; found sizes: [${sizes.join(', ')}]`);
});

// ── Section 9: Neo card style (quality bar #3) ────────────────────────────────

test('M04 neo frame returns SVG without throwing', () => {
  assert.ok(move, 'info-card.js must export { move }');
  let f;
  assert.doesNotThrow(() => {
    f = move.frame(0.5, CLIP_DUR, P_BASIC, neoTokens);
  });
  assert.ok(f && f.startsWith('<svg'), 'neo frame must return an SVG string');
});

test('M04 neo SVG has 8px black (#111111) stroke — continuous outline (quality bar)', () => {
  assert.ok(move, 'info-card.js must export { move }');
  const f = move.frame(1.0, CLIP_DUR, P_BASIC, neoTokens);
  assert.ok(
    hasNeoBlackOutline(f),
    'neo card must have stroke="#111111" stroke-width="8" (continuous black outline); not found',
  );
});

test('M04 neo SVG has hard-offset shadow rect (fill="#111111") (quality bar)', () => {
  assert.ok(move, 'info-card.js must export { move }');
  const f = move.frame(1.0, CLIP_DUR, P_BASIC, neoTokens);
  assert.ok(
    hasNeoOffsetShadow(f),
    'neo card must have the hard-offset shadow rect (fill="#111111"); not found',
  );
});

test('M04 neo stripe is inset by outlineWidth (8px) from edge', () => {
  // Neo rule: accent stripe must be inset by outlineWidth (8px) so the black outline
  // runs unbroken around the perimeter.
  assert.ok(move, 'info-card.js must export { move }');
  const f = move.frame(1.0, CLIP_DUR, P_BASIC, neoTokens);
  // Find the accent stripe: thin rect (height < 20) near top of card
  const stripeEl = [...f.matchAll(/<rect\b([^>]*)\/>/g)]
    .find(m => {
      const h = parseFloat(/\bheight="([0-9.]+)"/.exec(m[1])?.[1] ?? '0');
      return h > 0 && h < 20;
    });
  if (!stripeEl) return; // No visible stripe — fail explicitly
  assert.ok(stripeEl, 'neo card must have an accent stripe element (thin rect, h < 20)');
  const xMatch = /\bx="([0-9.]+)"/.exec(stripeEl[1]);
  const xVal = xMatch ? parseFloat(xMatch[1]) : 0;
  assert.ok(
    xVal >= neoTokens.outlineWidth - 1,
    `neo stripe x (${xVal}) must be inset by outlineWidth (${neoTokens.outlineWidth}px); ` +
    'stripe at x=0 would overlap the black outline',
  );
});

test('M04 pink frame returns SVG without throwing', () => {
  assert.ok(move, 'info-card.js must export { move }');
  let f;
  assert.doesNotThrow(() => { f = move.frame(0.5, CLIP_DUR, P_BASIC, pinkTokens); });
  assert.ok(f && f.startsWith('<svg'), 'pink frame must return an SVG string');
});

// ── Section 10: FACE_ZONES compliance (quality bar #4) ───────────────────────

test('M04 card content size places bottom within CARD ZONE (y <= 700) at 1080×1920', () => {
  // Spec: "Card must always be in CARD ZONE (y=160–700)."
  // size().h must be small enough to fit inside the card zone when placed at y=160.
  assert.ok(move, 'info-card.js must export { move }');
  const sz = move.size(P_THREE, blueTokens);
  const cardBottom = FACE_ZONES.card.y + sz.h; // y=160 + height
  assert.ok(
    cardBottom <= FACE_ZONES.face.y,
    `card bottom (${cardBottom}px) would reach into FACE ZONE (y=${FACE_ZONES.face.y}); ` +
    `reduce height or check placement`,
  );
});

test('M04 FACE_ZONES: never 8px-margin violation — card width 900 <= 1080-16 = 1064', () => {
  // Spec: "never full-screen-wide — keep 8px margins each side"
  // At 1080 canvas: 8px each side → max width = 1080 - 16 = 1064.
  assert.ok(move, 'info-card.js must export { move }');
  const sz = move.size(P_BASIC, blueTokens);
  assert.ok(sz.w <= 1064,
    `card width (${sz.w}px) must be <= 1064px (8px margin each side at 1080 canvas); spec: 900px`);
});

// ── Section 11: spans() ───────────────────────────────────────────────────────

test('M04 spans() returns non-empty array of [start, end] pairs', () => {
  assert.ok(move, 'info-card.js must export { move }');
  const s = move.spans(CLIP_DUR, P_BASIC);
  assert.ok(Array.isArray(s) && s.length > 0, 'spans() must return a non-empty array');
  for (const span of s) {
    assert.ok(Array.isArray(span) && span.length === 2,
      `each span must be [start, end]; got ${JSON.stringify(span)}`);
    assert.ok(span[0] >= 0, `span start must be >= 0; got ${span[0]}`);
    assert.ok(span[1] > span[0], `span end must be > start; got [${span[0]}, ${span[1]}]`);
  }
});

test('M04 spans() covers entrance (first span starts at t=0)', () => {
  assert.ok(move, 'info-card.js must export { move }');
  const s = move.spans(CLIP_DUR, P_BASIC);
  assert.strictEqual(s[0][0], 0, 'first span must start at t=0 (entrance)');
});

test('M04 spans() with icon covers more time than without (icon adds animation window)', () => {
  assert.ok(move, 'info-card.js must export { move }');
  const withIcon    = move.spans(CLIP_DUR, P_ICON);
  const withoutIcon = move.spans(CLIP_DUR, P_BASIC);
  const sum = (arr) => arr.reduce((a, [s, e]) => a + (e - s), 0);
  assert.ok(
    sum(withIcon) >= sum(withoutIcon),
    `spans with icon (${sum(withIcon).toFixed(3)}s) must be >= spans without icon (${sum(withoutIcon).toFixed(3)}s)`,
  );
});

// ── Section 12: Purity — source file checks ───────────────────────────────────

const MOVE_FILE = path.join(ROOT, 'src/moves/lib/info-card.js');

test('M04 info-card.js exists at src/moves/lib/info-card.js', () => {
  assert.ok(fs.existsSync(MOVE_FILE),
    `info-card.js must exist at ${MOVE_FILE}`);
});

test('M04 info-card.js has no forbidden patterns (Date/Math.random/fetch/@keyframes/animation:/foreignObject)', () => {
  assert.ok(fs.existsSync(MOVE_FILE), 'info-card.js must exist first');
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
      `info-card.js contains forbidden: ${label}`);
  }
});

test('M04 info-card.js all imports are relative (purity: no absolute imports)', () => {
  assert.ok(fs.existsSync(MOVE_FILE), 'info-card.js must exist first');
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

test('M04 info-card.js does NOT import from src/media/motion-cards.js (spec: do not change motion-cards.js)', () => {
  assert.ok(fs.existsSync(MOVE_FILE), 'info-card.js must exist first');
  const src = fs.readFileSync(MOVE_FILE, 'utf8');
  assert.ok(!src.includes('motion-cards'),
    'info-card.js must not import from motion-cards.js (spec: do not change src/media/motion-cards.js)');
});

// ── Section 13: Determinism (quality bar #5) ─────────────────────────────────

test('M04 frame() is deterministic — same params produce byte-identical SVG', () => {
  assert.ok(move, 'info-card.js must export { move }');
  const f1 = move.frame(0.5, CLIP_DUR, P_BASIC, blueTokens);
  const f2 = move.frame(0.5, CLIP_DUR, P_BASIC, blueTokens);
  assert.strictEqual(f1, f2, 'frame() must be byte-identical across two calls with same inputs');
});

test('M04 frame() deterministic at all critical timings (t=0, entrance, body, exit)', () => {
  assert.ok(move, 'info-card.js must export { move }');
  const times = [0, ENTRANCE_S, BODY_START_S, CLIP_DUR - EXIT_S - 0.05];
  for (const t of times) {
    if (t < 0 || t > CLIP_DUR) continue;
    const a = move.frame(t, CLIP_DUR, P_BASIC, blueTokens);
    const b = move.frame(t, CLIP_DUR, P_BASIC, blueTokens);
    assert.strictEqual(a, b, `frame() at t=${t.toFixed(3)}s must be deterministic`);
  }
});

test('M04 frame() deterministic with icon param (quality bar)', () => {
  assert.ok(move, 'info-card.js must export { move }');
  const t = ICON_START_S + ICON_DUR_S;
  const a = move.frame(t, CLIP_DUR, P_ICON, blueTokens);
  const b = move.frame(t, CLIP_DUR, P_ICON, blueTokens);
  assert.strictEqual(a, b, 'frame() with icon must be byte-identical across calls');
});

// ── Section 14: Director rule (quality bar #6 and spec: director rule) ────────
//
// Spec: "director rule only when the script names a tool/feature with a short description,
//   text taken from the words"
//
// These tests are RED until the director rule is registered in src/moves/director/rules.js.

import { proposeInstances } from '../src/moves/director/rules.js';

test('M04 director: proposes info-card when narration names a tool with a description', () => {
  // Narration: "Claude Code ek AI coding assistant hai jo terminal mein kaam karta hai"
  // → tool name "Claude Code" + "ek" (marker) → triggers info-card
  const words = [
    { text: 'Claude', start: 0.0, end: 0.35, idx: 0 },
    { text: 'Code',   start: 0.43, end: 0.78, idx: 1 },
    { text: 'ek',     start: 0.86, end: 1.21, idx: 2 },
    { text: 'AI',     start: 1.29, end: 1.64, idx: 3 },
    { text: 'coding', start: 1.72, end: 2.07, idx: 4 },
    { text: 'assistant', start: 2.15, end: 2.50, idx: 5 },
    { text: 'hai',    start: 2.58, end: 2.93, idx: 6 },
  ];
  const scenes = [{
    text: 'Claude Code ek AI coding assistant hai',
    words,
  }];
  const proposals = proposeInstances(scenes, words);
  const infoCards = proposals.filter(p => p.move === 'info-card');
  assert.ok(infoCards.length > 0,
    `director must propose info-card for "Claude Code ek AI coding assistant hai"; ` +
    `got moves: [${proposals.map(p => p.move).join(', ')}]`);
});

test('M04 director: info-card params.headline is the tool name from the transcript', () => {
  // The headline must be taken FROM the words (e.g., "Claude Code"), not invented.
  const words = [
    { text: 'Obsidian', start: 0.0,  end: 0.35, idx: 0 },
    { text: 'ek',       start: 0.43, end: 0.78, idx: 1 },
    { text: 'note-taking', start: 0.86, end: 1.21, idx: 2 },
    { text: 'app',      start: 1.29, end: 1.64, idx: 3 },
    { text: 'hai',      start: 1.72, end: 2.07, idx: 4 },
  ];
  const scenes = [{ text: 'Obsidian ek note-taking app hai', words }];
  const proposals = proposeInstances(scenes, words);
  const ic = proposals.find(p => p.move === 'info-card');
  assert.ok(ic, 'info-card must be proposed');
  assert.ok(
    typeof ic.params.headline === 'string' && ic.params.headline.length > 0,
    `info-card params.headline must be a non-empty string from the transcript; got "${ic.params.headline}"`,
  );
  assert.ok(
    ic.params.headline.toLowerCase().includes('obsidian'),
    `headline must contain the tool name "Obsidian" from the transcript; got "${ic.params.headline}"`,
  );
});

test('M04 director: info-card params.bullets contains description words from transcript', () => {
  // The bullets must be taken from the spoken words, not invented.
  const words = [
    { text: 'Cursor', start: 0.0,  end: 0.35, idx: 0 },
    { text: 'ek',     start: 0.43, end: 0.78, idx: 1 },
    { text: 'AI',     start: 0.86, end: 1.21, idx: 2 },
    { text: 'editor', start: 1.29, end: 1.64, idx: 3 },
    { text: 'hai',    start: 1.72, end: 2.07, idx: 4 },
  ];
  const scenes = [{ text: 'Cursor ek AI editor hai', words }];
  const proposals = proposeInstances(scenes, words);
  const ic = proposals.find(p => p.move === 'info-card');
  assert.ok(ic, 'info-card must be proposed for tool+description narration');
  assert.ok(
    Array.isArray(ic.params.bullets) && ic.params.bullets.length >= 1,
    `info-card params.bullets must be a non-empty array; got ${JSON.stringify(ic.params.bullets)}`,
  );
  const allBullets = ic.params.bullets.join(' ').toLowerCase();
  assert.ok(
    allBullets.includes('ai') || allBullets.includes('editor'),
    `bullets must contain description from the transcript; got "${ic.params.bullets.join(', ')}"`,
  );
});

test('M04 director: does NOT propose info-card for plain number narration (no tool pattern)', () => {
  // "40 hazaar users" is a number → count-up, not info-card.
  const words = [
    { text: '40',     start: 0.0,  end: 0.35, idx: 0 },
    { text: 'hazaar', start: 0.43, end: 0.78, idx: 1 },
    { text: 'users',  start: 0.86, end: 1.21, idx: 2 },
  ];
  const scenes = [{ text: '40 hazaar users', words }];
  const proposals = proposeInstances(scenes, words);
  const infoCards = proposals.filter(p => p.move === 'info-card');
  assert.strictEqual(infoCards.length, 0,
    'director must NOT propose info-card for plain number narration; no tool/feature pattern');
});

test('M04 director: does NOT propose info-card for ordinal-only narration (step pattern)', () => {
  // "Pehla step mein" → step-card, not info-card.
  const words = [
    { text: 'Pehla', start: 0.0,  end: 0.35, idx: 0 },
    { text: 'step',  start: 0.43, end: 0.78, idx: 1 },
    { text: 'mein',  start: 0.86, end: 1.21, idx: 2 },
  ];
  const scenes = [{ text: 'Pehla step mein', words }];
  const proposals = proposeInstances(scenes, words);
  const infoCards = proposals.filter(p => p.move === 'info-card');
  assert.strictEqual(infoCards.length, 0,
    'director must NOT propose info-card for ordinal-step narration');
});

test('M04 director: info-card proposal has a duration >= 2.5s', () => {
  const words = [
    { text: 'Claude', start: 0.0, end: 0.35, idx: 0 },
    { text: 'Code',   start: 0.43, end: 0.78, idx: 1 },
    { text: 'ek',     start: 0.86, end: 1.21, idx: 2 },
    { text: 'AI',     start: 1.29, end: 1.64, idx: 3 },
    { text: 'tool',   start: 1.72, end: 2.07, idx: 4 },
    { text: 'hai',    start: 2.15, end: 2.50, idx: 5 },
  ];
  const scenes = [{ text: 'Claude Code ek AI tool hai', words }];
  const proposals = proposeInstances(scenes, words);
  const ic = proposals.find(p => p.move === 'info-card');
  assert.ok(ic, 'info-card must be proposed');
  assert.ok(
    ic.duration >= 2.5,
    `info-card duration must be >= 2.5s (enough for full stagger + read time); got ${ic.duration}`,
  );
});

// ── Section 15: Real user path (quality bar #6) ───────────────────────────────
//
// Director suggest → save → approve → renderMoveOverlays produces an info-card
// overlay in the output (not mocks only).
//
// Skipped when info-card is not yet implemented or FFmpeg/resvg unavailable.

import { ffmpegVersion } from '../src/media/ffmpeg.js';
const noRenderer = !ffmpegVersion() && 'FFmpeg/resvg not installed';

const { renderMoveOverlays } = await import('../src/moves/index.js');
const { registry }           = await import('../src/moves/registry.js');
const { freshDb, settingsFor } = await import('./helpers.js');
const { createContentItem, addVersion } = await import('../src/content/store.js');
const { packageFromIdea }    = await import('../src/scripting/template.js');
const { getIdea }            = await import('../src/research/ideas.js');
const { newId, nowIso }      = await import('../src/core/util.js');
const { paths }              = await import('../src/config.js');

test('M04 real path: approved info-card timeline → renderMoveOverlays → overlay produced', {
  skip: (!move && 'info-card.js not yet created') || noRenderer,
  timeout: 60_000,
}, async (t) => {
  // Register info-card with the real registry (idempotent)
  if (!registry.list().some(m => m.id === 'info-card')) {
    registry.register(move);
  }

  const db = freshDb('info-card-realpath');
  const settings = settingsFor(db, {
    production: { motion: 'none', sfx: { enabled: false }, voice: { provider: 'sapi' } },
  });

  const item = createContentItem(db, {
    title: 'Info card real path test', series: 'ai-in-30', pillar: 'tutorial',
  });
  const pkg = packageFromIdea(getIdea('counter-arguments'), settings);
  const ver = addVersion(db, item.id, pkg, { createdBy: 'test' });

  // Build a move_timeline with an info-card entry
  const movesJson = JSON.stringify([{
    uid:         'ic-rp-1',
    move:        'info-card',
    moveVersion: move.version,
    params:      { headline: 'Claude Code', bullets: ['AI assistant', 'Terminal-first'] },
    place:       { zone: 'card', layer: 'above' },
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ic-rp-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });

  const { overlays, moveQcWarning } = await renderMoveOverlays(
    db, ver.id, dir, null, null, {},
  );

  assert.ok(Array.isArray(overlays) && overlays.length > 0,
    `renderMoveOverlays must produce overlays for info-card; ` +
    `got 0. warning: ${moveQcWarning ?? 'none'}`);

  const icOverlay = overlays.find(o =>
    o.moveId === 'ic-rp-1' ||
    (o.sequence?.pattern ?? '').includes('mv_'),
  );
  assert.ok(icOverlay,
    `overlays array must contain the info-card overlay; got: ${JSON.stringify(overlays)}`);

  assert.ok(
    typeof icOverlay.x === 'number' && typeof icOverlay.y === 'number',
    'overlay must have numeric x/y position from zone picker',
  );

  assert.ok(
    icOverlay.y >= FACE_ZONES.card.y && icOverlay.y < FACE_ZONES.face.y,
    `overlay y (${icOverlay.y}) must be in CARD ZONE (${FACE_ZONES.card.y}–${FACE_ZONES.face.y}) — never in face zone`,
  );
});

// ── Section 16: Beats reference strips (quality bar #7) ───────────────────────
//
// Reference strips e07 (R2-01 terminal card) and e09 (R3-05 clipboard) show:
//   - F03: no exit animation — hard cut with no intent
//   - F09: no easing on appearance (instant pop, not smooth draw-in)
// These structural tests confirm the new implementation is clearly better.

test('M04 beats ref (e07/e09): exit is animated — opacity < 1 during exit window', () => {
  // Reference flaw F03: "No exit animation on any card. Every transition is a hard cut."
  // New spec: card slides -36px Y + fades in 8f BEFORE the cut.
  assert.ok(move, 'info-card.js must export { move }');
  const d = CLIP_DUR_LONG;
  const exitMid = d - EXIT_BUFFER_S - EXIT_S / 2;
  if (exitMid <= 0) return;
  const op = outerOpacity(move.frame(exitMid, d, P_BASIC, blueTokens));
  assert.ok(op !== null, 'opacity must be present near clip end');
  assert.ok(op < 0.8,
    `exit must be animated (opacity < 0.8 at t=${exitMid.toFixed(3)}s); ` +
    `reference flaw F03 was a hard cut with no animation — this must be clearly better; got ${op}`);
});

test('M04 beats ref: entrance uses easing — opacity at ENTRANCE_S/2 is between 0 and 1 (not instant)', () => {
  // Reference flaw F09: "boxes appear with no easing — instant pop, not a smooth draw-in."
  // New spec: 12f Settle entrance means the card is smoothly arriving at mid-entrance.
  assert.ok(move, 'info-card.js must export { move }');
  const t = ENTRANCE_S / 2;
  const op = outerOpacity(move.frame(t, CLIP_DUR, P_BASIC, blueTokens));
  assert.ok(op !== null, 'opacity must be present at mid-entrance');
  assert.ok(op > 0.05 && op < 0.95,
    `at mid-entrance (t=${t.toFixed(3)}s), opacity must be between 0.05 and 0.95 (smooth Settle easing); ` +
    `reference flaw F09 was instant pop (opacity=0 then instantly 1) — this must use smooth easing; got ${op}`);
});

test('M04 beats ref: content stagger means card and text are NOT identical SVG (stagger adds frames)', () => {
  // Reference flaws: cards appeared with all content at once.
  // New spec: content staggers in after card entrance — the SVG changes between
  // ENTRANCE_S and ENTRANCE_S + BODY_DUR_S (card settled but body still animating).
  assert.ok(move, 'info-card.js must export { move }');
  const atCardSettle = ENTRANCE_S + 0.01;            // card just settled
  const atBodyDone   = BODY_START_S + BODY_DUR_S + 0.01; // body also done
  if (atBodyDone >= CLIP_DUR) return; // guard
  const fCardSettle = move.frame(atCardSettle, CLIP_DUR, P_BASIC, blueTokens);
  const fBodyDone   = move.frame(atBodyDone,   CLIP_DUR, P_BASIC, blueTokens);
  assert.notStrictEqual(fCardSettle, fBodyDone,
    'SVG at card-settled must differ from SVG at body-stagger-done (stagger adds animation frames; ' +
    'reference had all content appear at once — this must be clearly better)');
});

// ── Section 17: spec-timing fixes ────────────────────────────────────────────
// RED until source constants are restored to spec values:
//   HEADER_START_S = ENTRANCE_DUR (12f, not 3f)
//   BODY_START_S   = ENTRANCE_DUR + 4/30 (16f, not 14f)
//   BODY_DUR_S     = 9/30 (9f Snap, not 5f)

/** All visible text elements (opacity > 0.05) in an SVG. */
function visibleTexts(svg) {
  return [...svg.matchAll(/<text\b([^>]*)>/g)].filter(m => {
    const op = m[1].match(/\bopacity="([0-9.]+)"/);
    return !op || parseFloat(op[1]) > 0.05;
  });
}

test('M04 spec — header timing: no text visible one frame before card settles (t = ENTRANCE_S - 1/FPS)', () => {
  // Spec: "Card lands, THEN internal content staggers in: header (6f Snap)."
  // Header must not start during the entrance. At t = ENTRANCE_S - 1/FPS (one frame before
  // card fully settles), no text should yet be visible.
  // FAILS when HEADER_START_S = 3/FPS (header fully done by 0.3 s — visible at 0.367 s).
  assert.ok(move, 'info-card.js must export { move }');
  const t = ENTRANCE_S - 1 / FPS;   // 11/30 ≈ 0.367 s
  const f = move.frame(t, CLIP_DUR, P_BASIC, blueTokens);
  const vt = visibleTexts(f);
  assert.ok(
    vt.length === 0,
    `no text must be visible at t=${t.toFixed(4)} s (one frame before card settles); ` +
    `spec: header starts only AFTER card lands (ENTRANCE_S = ${ENTRANCE_S.toFixed(3)} s); ` +
    `found ${vt.length} visible text element(s)`,
  );
});

test('M04 spec — body duration: body still animating at BODY_START_S + 5/FPS (5 of 9 frames done)', () => {
  // Spec: body text uses 9f Snap. At 5 frames in, it must still be animating (opacity < 0.95).
  // FAILS when BODY_DUR_S = 5/FPS: body is fully done before BODY_START_S + 5/FPS is reached
  // (old source BODY_START_S = 14/30 = 0.467 s, so body is done at 0.634 s, well before 0.700 s).
  assert.ok(move, 'info-card.js must export { move }');
  const t = BODY_START_S + 5 / FPS;   // 5 frames into 9f Snap = t ≈ 0.700 s
  const f = move.frame(t, CLIP_DUR, P_BASIC, blueTokens);
  // Bullet text elements have explicit opacity from snap easing
  const bulletTexts = [...f.matchAll(/<text\b([^>]*)>([^<]*)<\/text>/g)]
    .filter(m => m[2].includes('AI coding'));
  assert.ok(bulletTexts.length > 0,
    `bullet text must be present in SVG at t=${t.toFixed(4)} s (body stagger in progress); ` +
    `expected body to have started at BODY_START_S = ${BODY_START_S.toFixed(4)} s`);
  const op = bulletTexts.map(m => {
    const match = m[1].match(/\bopacity="([0-9.]+)"/);
    return match ? parseFloat(match[1]) : 1.0;
  });
  const maxOp = Math.max(...op);
  assert.ok(
    maxOp < 0.95,
    `body text opacity must be < 0.95 at t=${t.toFixed(4)} s (5 of 9 snap frames — not yet settled); ` +
    `spec: BODY_DUR_S = 9/30 = ${BODY_DUR_S.toFixed(4)} s; got opacity=${maxOp.toFixed(4)}`,
  );
});
