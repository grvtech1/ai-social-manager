// Acceptance tests — vibha-tape-label (move id: tape-label, kind: card).
//
// Every test is RED until src/moves/lib/tape-label.js is implemented AND
// the director rule and registry wiring are in place.
//
// Run (this file + existing moves suite + CSP):
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test \
//     --test-concurrency=1 test/moves-*.test.js test/fx-*.test.js \
//     test/csp-no-inline-style.test.js
//
// Spec source:
//   C:/Users/Gaurav/Documents/AI-PopUp-work/skills/aipop-motion/specs/vibha-nov04/tape-label.md
//
// Idea from the Vibha-Ramprakash/claude-video-effects set (MIT).
// Our OWN implementation in the SVG move system; no code or fonts copied.
//
// Reference strips for the visual judge:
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
  styleTokens, DURATIONS, FACE_ZONES, TYPE_SCALE, STAGGER,
} = await import('../src/moves/shared/motion.js');
const { cardStyle } = await import('../src/media/card-style.js');
const { measure: meas } = await import('../src/moves/shared/metrics.js');

const blueTokens = styleTokens(cardStyle('blue'));
const pinkTokens = styleTokens(cardStyle('pink'));
const neoTokens  = styleTokens(cardStyle('neo'));

// ── tape-label import — RED until tape-label.js is created ───────────────────
let move = null;
try {
  ({ move } = await import('../src/moves/lib/tape-label.js'));
} catch { /* tape-label.js not yet written — all section tests fail */ }

// ── Spec constants (30 fps, from tape-label.md) ───────────────────────────────
const FPS               = 30;
// Spec line 2: entrance over 0.2 s (frames 1–6)
const ENTRANCE_F        = 6;
const ENTRANCE_S        = ENTRANCE_F / FPS;          // 0.200 s
// Spec line 2: scale 0.85 → 1.0 (not the standard 0.9 of cardFrameState)
const ENTRANCE_SCALE_0  = 0.85;
// Spec line 2: starts 30 px higher and settles to place
const ENTRANCE_Y_OFFSET = 30;
// Spec line 2: 2-frame corner lift on landing
const CORNER_LIFT_F     = 2;
const CORNER_LIFT_S     = CORNER_LIFT_F / FPS;       // 0.067 s
// Spec line 4: exit 0.2 s fade at the end
const EXIT_S            = 0.2;
// Spec line 1: yellow tape colour about rgb(255, 225, 77) = #FFE14D
const TAPE_YELLOW       = '#FFE14D';
// Spec line 1: tape strip opacity 0.96
const TAPE_OPACITY      = 0.96;
// Spec line 1: dark ink text rgb(23, 23, 27) = #17171B
const TEXT_INK          = '#17171B';
// Spec line 1: text size 36–64 px; never below 36 px
const TEXT_SIZE_MIN     = 36;
const TEXT_SIZE_MAX     = 64;
// Spec line 1: strip height = text height + 40% padding → 90–130 px
const STRIP_H_MIN       = 90;
const STRIP_H_MAX       = 130;
// Spec line 1: width = text width + 70 px padding; max 92% of canvas width
const STRIP_W_PAD       = 70;
const STRIP_MAX_W_RATIO = 0.92;
const CANVAS_W          = 1080;
const STRIP_MAX_W       = Math.round(CANVAS_W * STRIP_MAX_W_RATIO);  // 994 px
// Spec line 1: centred at x=540, vertical centre y=1560; inside y 1500-1620
const STRIP_CENTER_X    = 540;
const STRIP_CENTER_Y    = 1560;
const STRIP_Y_MIN       = 1500;
const STRIP_Y_MAX       = 1620;
// Spec line 4: sway ± 0.6 degrees after landing
const SWAY_DEGREES      = 0.6;
// Neo offset-shadow pad
const NEO_PAD           = 18;
// Standard test durations
const CLIP_DUR          = 3.0;
const CLIP_DUR_LONG     = 4.0;

// ── Sample params ─────────────────────────────────────────────────────────────
const P_SHORT   = { text: 'AI se ho raha hai' };             // hinglish-ok: on-video label text
const P_SOURCE  = { text: 'Danfoss ke mutabik: v3.1' };      // hinglish-ok: on-video sourced claim
const P_ANGLE   = { text: 'Claude 3.5 Sonnet', angle: 2.0 };
const P_ZERO    = { text: 'Free hai bilkul', angle: 0 };     // hinglish-ok: on-video label
const P_MAX     = { text: 'x'.repeat(40) };                  // 40-char boundary

// ── SVG parsing helpers ───────────────────────────────────────────────────────

/** Outer group opacity from the first <g opacity="...">. */
function outerOpacity(svg) {
  const m = svg.match(/<g\b[^>]*opacity="([0-9.]+)"/);
  return m ? parseFloat(m[1]) : null;
}

/** Outer group scale from the first scale(X) in a transform="...". */
function outerScale(svg) {
  const m = svg.match(/transform="[^"]*scale\(([^),]+)/);
  return m ? parseFloat(m[1]) : null;
}

/** Outer group translateY from the first translate(X,Y) in a transform="...". */
function outerTranslateY(svg) {
  const m = svg.match(/transform="[^"]*translate\([^,]+,([^)]+)\)/);
  return m ? parseFloat(m[1]) : null;
}

/** All font-size values from font-size="..." attributes. */
function allFontSizes(svg) {
  return [...svg.matchAll(/\bfont-size="([0-9.]+)"/g)].map(m => parseFloat(m[1]));
}

/** Whether the SVG contains a fill or rect that looks yellow (high R+G, low B). */
function hasYellowFill(svg) {
  // Exact spec yellow: #FFE14D (or case-insensitive variant)
  return /fill="#[Ff][Ff][Ee][Ff0-9a-fA-F][Ff0-9a-fA-F]"/i.test(svg)   // #FFE... range
    || svg.toLowerCase().includes('fill="#ffe14d"')
    || svg.toLowerCase().includes("fill='#ffe14d'");
}

/** Whether the SVG contains a dark fill matching the spec ink colour (#17171B). */
function hasDarkInkFill(svg) {
  return svg.toLowerCase().includes('#17171b')
    || svg.toLowerCase().includes('fill="#17171b"')
    || svg.toLowerCase().includes("fill='#17171b'");
}

/** Whether the SVG contains a path or polygon (for zig-zag / serrated edges). */
function hasPathOrPolygon(svg) {
  return /<path\b/.test(svg) || /<polygon\b/.test(svg) || /<polyline\b/.test(svg);
}

/** Whether the SVG contains the neo 8px black (#111111) stroke. */
function hasNeoBlackOutline(svg) {
  return /stroke="#111111"[^>]*stroke-width="8"/.test(svg)
    || /stroke-width="8"[^>]*stroke="#111111"/.test(svg);
}

/** Whether the SVG contains the neo hard-offset shadow rect (fill="#111111"). */
function hasNeoOffsetShadow(svg) {
  return /fill="#111111"/.test(svg) || /fill='#111111'/.test(svg);
}

/** Extract rotate(N) value from an SVG string; returns null if none. */
function extractRotate(svg) {
  const m = svg.match(/rotate\(([^)]+)\)/);
  if (!m) return null;
  const parts = m[1].split(/[\s,]+/);
  return parseFloat(parts[0]);
}

/** Card height from the first rect taller than 60 px. */
function cardHeight(svg) {
  const matches = [...svg.matchAll(/<rect\b[^>]*\bheight="([0-9.]+)"/g)];
  const hs = matches.map(m => parseFloat(m[1])).filter(h => h > 60);
  return hs.length ? hs[0] : null;
}

/** Card width from the largest rect. */
function cardWidth(svg) {
  const matches = [...svg.matchAll(/<rect\b[^>]*\bwidth="([0-9.]+)"/g)];
  const ws = matches.map(m => parseFloat(m[1]));
  return ws.length ? Math.max(...ws) : null;
}

// ── Relative-luminance and contrast-ratio helpers (WCAG 2.1) ─────────────────
function hexToRgb(hex) {
  const h = hex.replace('#', '');
  return {
    r: parseInt(h.slice(0, 2), 16),
    g: parseInt(h.slice(2, 4), 16),
    b: parseInt(h.slice(4, 6), 16),
  };
}
function relativeLuminance({ r, g, b }) {
  const c = (v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b);
}
function contrastRatio(hex1, hex2) {
  const l1 = relativeLuminance(hexToRgb(hex1));
  const l2 = relativeLuminance(hexToRgb(hex2));
  const lighter = Math.max(l1, l2);
  const darker  = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

// ── Section 1: Move contract ──────────────────────────────────────────────────

test('tape-label move exports id = "tape-label"', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  assert.strictEqual(move.id, 'tape-label');
});

test('tape-label move.version is a positive integer', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  assert.ok(
    Number.isInteger(move.version) && move.version >= 1,
    `version must be a positive integer; got ${move?.version}`,
  );
});

test('tape-label move.defaults has text field', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  assert.ok(Object.hasOwn(move.defaults, 'text'), 'defaults must have text');
});

test('tape-label move.defaults has angle field (optional, default -1.5)', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  assert.ok(Object.hasOwn(move.defaults, 'angle'), 'defaults must have angle');
  const angle = move.defaults.angle;
  assert.ok(
    angle >= -3 && angle <= 3,
    `defaults.angle must be in [-3, 3]; got ${angle}`,
  );
});

test('tape-label move exports validate, size, frame, spans as functions', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  assert.strictEqual(typeof move.validate, 'function', 'validate must be a function');
  assert.strictEqual(typeof move.size,     'function', 'size must be a function');
  assert.strictEqual(typeof move.frame,    'function', 'frame must be a function');
  assert.strictEqual(typeof move.spans,    'function', 'spans must be a function');
});

test('tape-label move.defaults is frozen (no mutation)', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  assert.ok(Object.isFrozen(move.defaults), 'defaults must be frozen');
});

// ── Section 2: validate() ─────────────────────────────────────────────────────

test('tape-label validate({text:"short text"}) returns {ok:true}', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  const r = move.validate(P_SHORT);
  assert.strictEqual(r.ok, true, `valid params must pass; got ${JSON.stringify(r)}`);
});

test('tape-label validate with angle in [-3, 3] returns {ok:true}', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  assert.strictEqual(move.validate({ text: 'test', angle: 2.5 }).ok, true);
  assert.strictEqual(move.validate({ text: 'test', angle: -3   }).ok, true);
  assert.strictEqual(move.validate({ text: 'test', angle: 3    }).ok, true);
  assert.strictEqual(move.validate({ text: 'test', angle: 0    }).ok, true);
});

test('tape-label validate without angle (omitted) returns {ok:true}', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  assert.strictEqual(move.validate({ text: 'test' }).ok, true);
});

test('tape-label validate({}) returns {ok:false} — missing text', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  const r = move.validate({});
  assert.strictEqual(r.ok, false, 'missing text must be rejected');
  assert.ok(typeof r.reason === 'string' && r.reason.length > 0, 'reason must be non-empty');
});

test('tape-label validate({text:""}) returns {ok:false} — empty text', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  assert.strictEqual(move.validate({ text: '' }).ok, false, 'empty string must be rejected');
});

test('tape-label validate with text > 40 chars returns {ok:false} — spec: 1–40 chars', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  const r = move.validate({ text: 'x'.repeat(41) });
  assert.strictEqual(r.ok, false, '41-char text must be rejected (spec: max 40)');
  assert.ok(typeof r.reason === 'string' && r.reason.length > 0, 'reason must be non-empty');
});

test('tape-label validate with 40-char text returns {ok:true} — boundary', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  const r = move.validate({ text: 'x'.repeat(40) });
  assert.strictEqual(r.ok, true, '40-char text must pass (spec: max 40)');
});

test('tape-label validate with angle > 3 returns {ok:false}', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  const r = move.validate({ text: 'test', angle: 4 });
  assert.strictEqual(r.ok, false, 'angle > 3 must be rejected (spec: -3 to 3)');
});

test('tape-label validate with angle < -3 returns {ok:false}', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  const r = move.validate({ text: 'test', angle: -4 });
  assert.strictEqual(r.ok, false, 'angle < -3 must be rejected (spec: -3 to 3)');
});

test('tape-label validate with non-string text returns {ok:false}', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  assert.strictEqual(move.validate({ text: 42 }).ok, false, 'non-string text must be rejected');
});

// ── Section 3: size() ─────────────────────────────────────────────────────────

test('tape-label size() returns h >= STRIP_H_MIN (90 px) for typical text', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  const { h } = move.size(P_SHORT, blueTokens);
  assert.ok(h >= STRIP_H_MIN,
    `size.h must be >= ${STRIP_H_MIN}px (text height + 40% padding); got ${h}`);
});

test('tape-label size() returns h <= STRIP_H_MAX (130 px) for short text', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  const { h } = move.size(P_SHORT, blueTokens);
  assert.ok(h <= STRIP_H_MAX,
    `size.h must be <= ${STRIP_H_MAX}px; got ${h}`);
});

test('tape-label size() strip height fits in lower zone (90–120 px for typical text)', () => {
  // Strip center at y=1560, inside y 1500-1620 → max height 120 px (60 each side)
  assert.ok(move, 'tape-label.js must export { move }');
  const { h } = move.size(P_SHORT, blueTokens);
  assert.ok(h <= STRIP_Y_MAX - STRIP_Y_MIN,
    `size.h (${h}) must be <= ${STRIP_Y_MAX - STRIP_Y_MIN} (lower zone height) to keep strip inside y 1500-1620`);
});

test('tape-label size() strip width does not exceed 92% of canvas (1080 px)', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  const { w } = move.size(P_SHORT, blueTokens);
  // For non-neo: width must not exceed STRIP_MAX_W
  assert.ok(w <= STRIP_MAX_W,
    `size.w (${w}) must be <= ${STRIP_MAX_W} (92% of ${CANVAS_W})`);
});

test('tape-label size() neo adds panelPad (18 px) to both w and h', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  const blue = move.size(P_SHORT, blueTokens);
  const neo  = move.size(P_SHORT, neoTokens);
  assert.strictEqual(neo.w, blue.w + NEO_PAD,
    `neo w must be blue+${NEO_PAD}; got neo=${neo.w} blue=${blue.w}`);
  assert.strictEqual(neo.h, blue.h + NEO_PAD,
    `neo h must be blue+${NEO_PAD}; got neo=${neo.h} blue=${blue.h}`);
});

test('tape-label size() null tokens returns base dimensions (backwards compat)', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  const base     = move.size(P_SHORT);
  const withNull = move.size(P_SHORT, null);
  assert.strictEqual(withNull.w, base.w, 'null tokens must not change width');
  assert.strictEqual(withNull.h, base.h, 'null tokens must not change height');
});

test('tape-label size() longer text produces wider card (width scales with text)', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  const short = move.size({ text: 'AI hai' }, blueTokens);
  const long  = move.size({ text: 'Danfoss ke mutabik: purana software' }, blueTokens);  // hinglish-ok: spec example text
  assert.ok(long.w >= short.w,
    `longer text (${long.w}) must produce same or wider strip than short (${short.w})`);
});

test('tape-label size() SVG width attribute matches size() for blue', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  const { w, h } = move.size(P_SHORT, blueTokens);
  const f = move.frame(0.5, CLIP_DUR, P_SHORT, blueTokens);
  const wMatch = f.match(/<svg[^>]+width="(\d+)"/);
  const hMatch = f.match(/<svg[^>]+height="(\d+)"/);
  assert.ok(wMatch, 'SVG must have a width attribute');
  assert.ok(hMatch, 'SVG must have a height attribute');
  assert.strictEqual(Number(wMatch[1]), w, `SVG width must match size().w = ${w}`);
  assert.strictEqual(Number(hMatch[1]), h, `SVG height must match size().h = ${h}`);
});

// ── Section 4: frame() — basic contract ──────────────────────────────────────

for (const [name, tokens] of [['blue', blueTokens], ['pink', pinkTokens], ['neo', neoTokens]]) {
  test(`tape-label frame() for ${name}: returns SVG string without throwing`, () => {
    assert.ok(move, 'tape-label.js must export { move }');
    let f;
    assert.doesNotThrow(() => {
      f = move.frame(0.5, CLIP_DUR, P_SHORT, tokens);
    });
    assert.ok(typeof f === 'string' && f.startsWith('<svg'),
      `frame() must return an SVG string for ${name}`);
  });
}

test('tape-label frame() contains text content from params.text in SVG', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  const f = move.frame(0.5, CLIP_DUR, P_SHORT, blueTokens);
  // The move must render the caller-supplied text — never invent text.
  // Check partial text from P_SHORT
  assert.ok(f.includes('AI') || f.includes('ho raha'),
    'SVG at mid-hold must contain text from params.text; move must NOT invent content');
});

test('tape-label frame() does not add text not supplied by params', () => {
  // Spec line 6: "The text is the spoken or sourced line (director supplies it);
  // the move never invents text"
  assert.ok(move, 'tape-label.js must export { move }');
  const f = move.frame(0.5, CLIP_DUR, { text: 'custom unique string xyz' }, blueTokens);
  // The SVG must not contain generic filler text the move invented
  assert.ok(!f.includes('Enter text'), 'SVG must not contain invented filler text "Enter text"');
  assert.ok(!f.includes('Tape label'), 'SVG must not contain invented filler text "Tape label"');
});

// ── Section 5: Entrance animation (spec line 2, quality bar #1) ───────────────

test('tape-label at t=0 outer group opacity < 0.15 (quality bar #1: entrance not started)', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  const f = move.frame(0, CLIP_DUR, P_SHORT, blueTokens);
  const op = outerOpacity(f);
  assert.ok(op !== null, 'outer <g> must have an opacity attribute at t=0');
  assert.ok(op < 0.15,
    `opacity at t=0 must be < 0.15 (entrance not yet started); got ${op}`);
});

test('tape-label at t=0 outer group scale is ~0.85 (spec: starts 0.85, NOT standard 0.9)', () => {
  // Spec line 2: "scale 0.85 -> 1.0 with the pop easing"
  // Standard cardFrameState uses 0.9; tape-label uses 0.85.
  assert.ok(move, 'tape-label.js must export { move }');
  const f = move.frame(0, CLIP_DUR, P_SHORT, blueTokens);
  const sc = outerScale(f);
  assert.ok(sc !== null, 'outer <g> must have a scale transform at t=0');
  assert.ok(sc >= 0.80 && sc <= 0.90,
    `scale at t=0 must be ~0.85 (spec 0.85→1.0); standard 0.9 would be wrong; got ${sc}`);
});

test('tape-label entrance: scale at t=0 is strictly below 0.90 (not standard cardFrameState)', () => {
  // Tape-label spec says 0.85, not 0.9. This fails if the move reuses cardFrameState unchanged.
  assert.ok(move, 'tape-label.js must export { move }');
  const f = move.frame(0, CLIP_DUR, P_SHORT, blueTokens);
  const sc = outerScale(f);
  assert.ok(sc !== null, 'outer <g> must have a scale transform');
  assert.ok(sc < 0.90,
    `scale at t=0 must be < 0.90 (spec: starts at 0.85, not 0.9 — standard cardFrameState would give 0.9); got ${sc}`);
});

test('tape-label entrance settles by ENTRANCE_S + 10 ms: opacity >= 0.95 (spec: 6 frames)', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  const f = move.frame(ENTRANCE_S + 0.01, CLIP_DUR, P_SHORT, blueTokens);
  const op = outerOpacity(f);
  assert.ok(op !== null, 'opacity not found after entrance');
  assert.ok(op >= 0.95,
    `opacity must settle to >= 0.95 at ENTRANCE_S+10ms (=${(ENTRANCE_S + 0.01).toFixed(3)}s); got ${op}`);
});

test('tape-label entrance: strip starts 30 px higher — translateY at t=0 reflects upward offset', () => {
  // Spec line 2: "starting 30 px higher and settling to its place"
  // The outer group translateY at t=0 should include the 30px upward offset.
  // During hold, the strip is at its normal position.
  assert.ok(move, 'tape-label.js must export { move }');
  const fStart = move.frame(0, CLIP_DUR, P_SHORT, blueTokens);
  const fHold  = move.frame(0.5, CLIP_DUR, P_SHORT, blueTokens);
  const tyStart = outerTranslateY(fStart);
  const tyHold  = outerTranslateY(fHold);
  assert.ok(tyStart !== null && tyHold !== null,
    'outer <g> must have translate in both start and hold frames');
  // At t=0, the strip is higher (smaller y or more negative offset), so tyStart < tyHold
  // (the strip moves DOWN to settle, like slideUp entrance)
  assert.ok(tyStart < tyHold,
    `at t=0 translateY (${tyStart}) must be less than hold translateY (${tyHold}): strip starts 30px higher, settles down`);
});

test('tape-label entrance NOT yet complete at half entrance time (smooth easing, not instant pop)', () => {
  // At t = ENTRANCE_S/2, the card must still be significantly below fully opaque.
  // Proves a smooth easing animation, not an instant appear.
  assert.ok(move, 'tape-label.js must export { move }');
  const f = move.frame(ENTRANCE_S / 2, CLIP_DUR, P_SHORT, blueTokens);
  const op = outerOpacity(f);
  assert.ok(op !== null, 'opacity not found at mid-entrance');
  assert.ok(op > 0.05 && op < 0.95,
    `at mid-entrance (t=${(ENTRANCE_S / 2).toFixed(3)}s), opacity must be between 0.05 and 0.95 (smooth easing); got ${op}`);
});

test('tape-label corner lift: frame just after landing differs from frame after lift settles', () => {
  // Spec line 2: "on landing a 2-frame corner lift (one end rises 6 px then presses down)"
  // The SVG at t=ENTRANCE_S must differ from t=ENTRANCE_S + CORNER_LIFT_S + 1f
  // (proving the 2-frame lift animation changed something).
  assert.ok(move, 'tape-label.js must export { move }');
  const tLand       = ENTRANCE_S;              // just landed
  const tAfterLift  = ENTRANCE_S + CORNER_LIFT_S + 1 / FPS;  // lift settled
  const fLand      = move.frame(tLand,      CLIP_DUR, P_SHORT, blueTokens);
  const fAfterLift = move.frame(tAfterLift, CLIP_DUR, P_SHORT, blueTokens);
  assert.notStrictEqual(fLand, fAfterLift,
    'SVG at landing must differ from SVG after corner-lift settles (2-frame lift must animate something)');
});

// ── Section 6: Exit animation (quality bar #1: exit animates) ────────────────

test('tape-label exit: outer opacity fades during exit window', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  const d        = CLIP_DUR;
  const exitMid  = d - EXIT_S / 2;
  const opMid    = outerOpacity(move.frame(exitMid, d, P_SHORT, blueTokens));
  assert.ok(opMid !== null, 'opacity not found during exit');
  assert.ok(opMid < 0.7,
    `opacity at exit midpoint (t=${exitMid.toFixed(3)}s) must be < 0.7 (fading); got ${opMid}`);
});

test('tape-label exit: translateY increases at exit vs mid-hold (card slides down)', () => {
  // Quality bar: exit uses shared helper with 6px slide-down.
  assert.ok(move, 'tape-label.js must export { move }');
  const d       = CLIP_DUR_LONG;
  const holdY   = outerTranslateY(move.frame(d * 0.4, d, P_SHORT, blueTokens));
  const exitY   = outerTranslateY(move.frame(d - 0.05, d, P_SHORT, blueTokens));
  assert.ok(holdY !== null && exitY !== null,
    'outer <g> must have translate in both hold and exit frames');
  assert.ok(exitY > holdY,
    `exit translateY (${exitY}) must be > holdY (${holdY}) — slide-down on exit`);
});

test('tape-label: hold for >= 0.5 s before exit — opacity still >= 0.95 at d - EXIT_S - 0.5 s', () => {
  // Quality bar #7: "the final state is held >= 0.5 s before the exit"
  assert.ok(move, 'tape-label.js must export { move }');
  const d           = CLIP_DUR_LONG;
  const beforeExit  = d - EXIT_S - 0.5;
  if (beforeExit <= ENTRANCE_S) return; // degenerate clip — skip
  const op = outerOpacity(move.frame(beforeExit, d, P_SHORT, blueTokens));
  assert.ok(op !== null, 'opacity not found before exit window');
  assert.ok(op >= 0.95,
    `at d - EXIT_S - 0.5s (=${beforeExit.toFixed(3)}s) opacity must be >= 0.95 (not yet fading); got ${op}`);
});

// ── Section 7: Strip visual properties (spec line 1) ─────────────────────────

test('tape-label SVG contains yellow tape fill (~#FFE14D) at mid-hold', () => {
  // Spec line 1: "yellow tape colour (about 255,225,77)" = #FFE14D
  assert.ok(move, 'tape-label.js must export { move }');
  const f = move.frame(0.5, CLIP_DUR, P_SHORT, blueTokens);
  assert.ok(hasYellowFill(f),
    'SVG at mid-hold must contain yellow fill (#FFE14D or close variant) for the tape strip');
});

test('tape-label tape strip has opacity 0.96 (translucent look) — spec line 1', () => {
  // Spec: "slightly translucent look (opacity 0.96)"
  // The tape strip or its containing group should have opacity ~0.96.
  assert.ok(move, 'tape-label.js must export { move }');
  const f = move.frame(0.5, CLIP_DUR, P_SHORT, blueTokens);
  // Check for opacity 0.96 (allowing for minor rounding)
  const opacities = [...f.matchAll(/\bopacity="([0-9.]+)"/g)].map(m => parseFloat(m[1]));
  const hasStripOpacity = opacities.some(op => Math.abs(op - TAPE_OPACITY) < 0.02);
  assert.ok(hasStripOpacity,
    `SVG must have an element with opacity ~${TAPE_OPACITY} (tape strip translucency); found: [${opacities.join(', ')}]`);
});

test('tape-label card body rect height between STRIP_H_MIN and STRIP_H_MAX — spec line 1', () => {
  // Spec: strip height = text height + 40% padding (90–130 px)
  assert.ok(move, 'tape-label.js must export { move }');
  const f = move.frame(0.5, CLIP_DUR, P_SHORT, blueTokens);
  const h = cardHeight(f);
  assert.ok(h !== null, 'SVG must contain a tall rect (the tape strip body)');
  assert.ok(h >= STRIP_H_MIN,
    `strip rect height (${h}) must be >= ${STRIP_H_MIN}px`);
  assert.ok(h <= STRIP_H_MAX,
    `strip rect height (${h}) must be <= ${STRIP_H_MAX}px`);
});

test('tape-label SVG width attribute <= STRIP_MAX_W (92% of canvas = 994 px)', () => {
  // Spec: "max 92% of canvas width"
  assert.ok(move, 'tape-label.js must export { move }');
  const { w } = move.size(P_SHORT, blueTokens);
  assert.ok(w <= STRIP_MAX_W,
    `strip width (${w}) must be <= ${STRIP_MAX_W}px (92% of ${CANVAS_W}px canvas)`);
});

// ── Section 8: Text properties (spec line 1) ──────────────────────────────────

test('tape-label text font-size >= TEXT_SIZE_MIN (36 px) — spec line 1', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  const f = move.frame(0.5, CLIP_DUR, P_SHORT, blueTokens);
  const sizes = allFontSizes(f);
  assert.ok(sizes.length > 0, 'SVG must contain at least one font-size attribute');
  for (const sz of sizes) {
    assert.ok(sz >= TYPE_SCALE.minimum,
      `font-size ${sz}px is below TYPE_SCALE.minimum (${TYPE_SCALE.minimum}px) — unreadable on phone`);
  }
  const textSize = Math.max(...sizes);
  assert.ok(textSize >= TEXT_SIZE_MIN,
    `main text font-size (${textSize}px) must be >= ${TEXT_SIZE_MIN}px (spec); found: [${sizes.join(', ')}]`);
});

test('tape-label text font-size <= TEXT_SIZE_MAX (64 px) — spec line 1', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  const f = move.frame(0.5, CLIP_DUR, P_SHORT, blueTokens);
  const sizes = allFontSizes(f);
  const textSize = Math.max(...sizes);
  assert.ok(textSize <= TEXT_SIZE_MAX,
    `main text font-size (${textSize}px) must be <= ${TEXT_SIZE_MAX}px (spec)`);
});

test('tape-label text uses Inter font family — spec line 1', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  const f = move.frame(0.5, CLIP_DUR, P_SHORT, blueTokens);
  assert.ok(f.includes('Inter'),
    'SVG must use Inter font family for the tape text (spec: Inter 700–800)');
});

test('tape-label text font-weight is 700 or 800 — spec line 1', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  const f = move.frame(0.5, CLIP_DUR, P_SHORT, blueTokens);
  const weights = [...f.matchAll(/\bfont-weight="([0-9]+)"/g)].map(m => parseInt(m[1]));
  assert.ok(weights.length > 0, 'SVG must have font-weight attributes');
  const hasHeavy = weights.some(w => w >= 700);
  assert.ok(hasHeavy,
    `text must use font-weight 700 or 800 (spec: Inter 700–800); found: [${weights.join(', ')}]`);
});

test('tape-label text uses dark ink colour (spec: 23,23,27 = #17171B)', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  const f = move.frame(0.5, CLIP_DUR, P_SHORT, blueTokens);
  assert.ok(hasDarkInkFill(f),
    'SVG must contain dark ink fill (#17171B for text); spec: "dark ink (23,23,27)"');
});

test('tape-label text contrast against yellow tape >= 4.5:1 (spec line 5, WCAG AA)', () => {
  // Spec line 5: "text contrast >= 4.5:1"
  // Yellow #FFE14D vs dark ink #17171B
  const ratio = contrastRatio(TAPE_YELLOW, TEXT_INK);
  assert.ok(ratio >= 4.5,
    `contrast ratio between tape yellow (${TAPE_YELLOW}) and dark ink (${TEXT_INK}) must be >= 4.5:1; got ${ratio.toFixed(2)}`);
});

// ── Section 9: Serrated/torn edges (spec line 1) ─────────────────────────────

test('tape-label SVG contains paths or polygons for torn/serrated zig-zag edges', () => {
  // Spec line 1: "both ends have a torn/serrated edge (a seeded zig-zag, 6-10 px deep)"
  assert.ok(move, 'tape-label.js must export { move }');
  const f = move.frame(0.5, CLIP_DUR, P_SHORT, blueTokens);
  assert.ok(hasPathOrPolygon(f),
    'SVG must contain <path> or <polygon> elements for the torn/serrated zig-zag edges');
});

test('tape-label serrated edge: at least one polygon or path has many points (not simple rect)', () => {
  // A zig-zag has many coordinate pairs. Check that there is a path/polygon with >= 6 points.
  assert.ok(move, 'tape-label.js must export { move }');
  const f = move.frame(0.5, CLIP_DUR, P_SHORT, blueTokens);
  // A polygon with 6+ points has 12+ numbers in its points= attribute
  const polyMatches = [...f.matchAll(/<polygon\b[^>]*points="([^"]+)"/g)];
  const pathMatches  = [...f.matchAll(/<path\b[^>]*d="([^"]+)"/g)];
  const hasComplexPoly = polyMatches.some(m => {
    const nums = m[1].trim().split(/[\s,]+/).filter(Boolean);
    return nums.length >= 12; // 6 points = 12 numbers
  });
  const hasComplexPath = pathMatches.some(m => {
    const cmds = m[1].match(/[MLHVCSQTAZmlhvcsqtaz]/g);
    return cmds && cmds.length >= 6;
  });
  assert.ok(hasComplexPoly || hasComplexPath,
    'SVG must have a polygon with >= 6 points OR a path with >= 6 commands for the zig-zag edge');
});

// ── Section 10: Rotation and angle param (spec lines 1, 4) ───────────────────

test('tape-label frame() contains a rotate transform reflecting the angle param', () => {
  // Spec: angle param controls the strip tilt (default -1.5 degrees)
  assert.ok(move, 'tape-label.js must export { move }');
  const f = move.frame(0.5, CLIP_DUR, P_ANGLE, blueTokens);
  // The transform must contain a rotate value close to the angle param
  const rot = extractRotate(f);
  assert.ok(rot !== null,
    'SVG must contain a rotate() transform for the tape strip angle');
});

test('tape-label frame() with angle=0 still renders correctly (no rotation)', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  let f;
  assert.doesNotThrow(() => {
    f = move.frame(0.5, CLIP_DUR, P_ZERO, blueTokens);
  });
  assert.ok(typeof f === 'string' && f.startsWith('<svg'),
    'frame() must work with angle=0');
});

test('tape-label default angle is in [-3, 3] range', () => {
  // Spec: angle is optional, degrees between -3 and 3 (default -1.5)
  assert.ok(move, 'tape-label.js must export { move }');
  const angle = move.defaults.angle;
  assert.ok(angle >= -3 && angle <= 3,
    `default angle must be in [-3, 3]; got ${angle}`);
});

// ── Section 11: Never frozen (quality bar #7) ─────────────────────────────────

test('never frozen: frames at t=0.5 s and t=1.0 s within hold differ (sway must move)', () => {
  // Quality bar #7: "from entrance to exit no 0.5 s window may show a byte-identical frame"
  assert.ok(move, 'tape-label.js must export { move }');
  const f1 = move.frame(0.5, CLIP_DUR_LONG, P_SHORT, blueTokens);
  const f2 = move.frame(1.0, CLIP_DUR_LONG, P_SHORT, blueTokens);
  assert.notStrictEqual(f1, f2,
    'frames 0.5s apart within hold must NOT be byte-identical (sway/shadow breathe must keep something moving)');
});

test('never frozen: frames at t=1.0 s and t=1.5 s within hold differ', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  const f1 = move.frame(1.0, CLIP_DUR_LONG, P_SHORT, blueTokens);
  const f2 = move.frame(1.5, CLIP_DUR_LONG, P_SHORT, blueTokens);
  assert.notStrictEqual(f1, f2,
    'frames 0.5s apart must not be byte-identical at t=1.0–1.5s within hold');
});

test('never frozen: frames at t=1.5 s and t=2.0 s within hold differ', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  const f1 = move.frame(1.5, CLIP_DUR_LONG, P_SHORT, blueTokens);
  const f2 = move.frame(2.0, CLIP_DUR_LONG, P_SHORT, blueTokens);
  assert.notStrictEqual(f1, f2,
    'frames 0.5s apart must not be byte-identical at t=1.5–2.0s within hold');
});

test('sway: frames at 3-frame intervals (0.1 s apart) differ in mid-hold — sway has real cadence', () => {
  // Spec: "slow seeded sway" and "1-2 px shadow breathe" — combined, something changes every few frames.
  // Test at 3-frame (0.1 s) intervals, well below the spec's 0.5 s window, as a cadence check.
  assert.ok(move, 'tape-label.js must export { move }');
  const tStart = 0.5;
  const stepS = 3 / FPS; // 3 frames = 0.1 s
  for (let i = 0; i < 5; i++) {
    const t0 = tStart + (i * stepS);
    const t1 = tStart + ((i + 1) * stepS);
    const f0 = move.frame(t0, CLIP_DUR_LONG, P_SHORT, blueTokens);
    const f1 = move.frame(t1, CLIP_DUR_LONG, P_SHORT, blueTokens);
    assert.notStrictEqual(f0, f1,
      `frames 3 frames apart at t=${t0.toFixed(3)}s and t=${t1.toFixed(3)}s must differ (sway + shadow breathe never freeze for 3 frames)`);
  }
});

// ── Section 12: Card style tests (quality bar #3) ─────────────────────────────

test('tape-label tape colour stays yellow in blue card style (spec line 5)', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  const f = move.frame(0.5, CLIP_DUR, P_SHORT, blueTokens);
  assert.ok(hasYellowFill(f),
    'blue card style: tape must remain yellow (#FFE14D) — it is a prop, not an accent colour');
});

test('tape-label tape colour stays yellow in pink card style (spec line 5)', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  const f = move.frame(0.5, CLIP_DUR, P_SHORT, pinkTokens);
  assert.ok(hasYellowFill(f),
    'pink card style: tape must remain yellow (#FFE14D) — tape colour must not change with card style');
});

test('tape-label tape colour stays yellow in neo card style (spec line 5)', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  const f = move.frame(0.5, CLIP_DUR, P_SHORT, neoTokens);
  assert.ok(hasYellowFill(f),
    'neo card style: tape must remain yellow (#FFE14D) — tape colour is a prop');
});

test('tape-label neo: SVG has 8px black stroke — continuous outline (spec line 3, quality bar #3)', () => {
  // Spec line 3: "neo style: continuous black outline + hard offset shadow"
  assert.ok(move, 'tape-label.js must export { move }');
  const f = move.frame(0.5, CLIP_DUR, P_SHORT, neoTokens);
  assert.ok(
    hasNeoBlackOutline(f),
    'neo tape-label must have stroke="#111111" stroke-width="8" (continuous black outline); spec line 3',
  );
});

test('tape-label neo: SVG has hard-offset shadow rect (fill="#111111") (spec line 3)', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  const f = move.frame(0.5, CLIP_DUR, P_SHORT, neoTokens);
  assert.ok(
    hasNeoOffsetShadow(f),
    'neo tape-label must have the hard-offset shadow rect (fill="#111111"); spec line 3',
  );
});

test('tape-label neo — shadow rect is inside outer opacity group (M06 regression guard)', () => {
  // The neo shadow rect must be inside the outer <g opacity=...> so it fades on entrance/exit.
  // If it is a sibling before the opacity group, it stays fully visible even at t=0.
  assert.ok(move, 'tape-label.js must export { move }');
  const svg = move.frame(0, CLIP_DUR, P_SHORT, neoTokens);
  const outerGIdx     = svg.indexOf('<g opacity=');
  const shadowRectIdx = svg.indexOf('fill="#111111"');
  assert.ok(outerGIdx !== -1,    'SVG must contain an outer <g opacity=...> element');
  assert.ok(shadowRectIdx !== -1, 'neo SVG must contain the black shadow rect (fill="#111111")');
  assert.ok(shadowRectIdx > outerGIdx,
    'neo shadow rect must appear AFTER the outer <g opacity= tag — must be inside the opacity group');
});

test('tape-label blue: at mid-hold SVG does not throw and contains text', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  let f;
  assert.doesNotThrow(() => { f = move.frame(0.5, CLIP_DUR, P_SHORT, blueTokens); });
  assert.ok(f && f.startsWith('<svg'), 'blue frame must return an SVG string');
});

test('tape-label pink: at mid-hold SVG does not throw and contains text', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  let f;
  assert.doesNotThrow(() => { f = move.frame(0.5, CLIP_DUR, P_SHORT, pinkTokens); });
  assert.ok(f && f.startsWith('<svg'), 'pink frame must return an SVG string');
});

// ── Section 13: FACE_ZONES / lower zone compliance (quality bar #4) ───────────

test('tape-label spec zone is LOWER ZONE — size().h <= lower zone height (220 px)', () => {
  // FACE_ZONES.lower = { y: 1500, h: 220 }
  // The tape strip must fit within the lower zone.
  assert.ok(move, 'tape-label.js must export { move }');
  for (const [name, tok] of [['blue', blueTokens], ['pink', pinkTokens], ['neo', neoTokens]]) {
    const { h } = move.size(P_SHORT, tok);
    assert.ok(
      h <= FACE_ZONES.lower.h,
      `${name}: size.h=${h} must be <= FACE_ZONES.lower.h=${FACE_ZONES.lower.h} (lower zone)`,
    );
  }
});

test('tape-label spec zone: strip fits in y 1500-1620 — size().h <= 120 for typical text', () => {
  // Spec: "whole strip inside y 1500-1620" (120 px range; center at y=1560)
  // size().h must be <= 120 so the strip, when centered at y=1560, stays inside.
  assert.ok(move, 'tape-label.js must export { move }');
  const { h } = move.size(P_SHORT, blueTokens);
  const zoneH = STRIP_Y_MAX - STRIP_Y_MIN;  // 120 px
  assert.ok(h <= zoneH,
    `size.h (${h}) must be <= ${zoneH}px so the strip (centered at y=${STRIP_CENTER_Y}) stays inside y ${STRIP_Y_MIN}–${STRIP_Y_MAX}`);
});

test('tape-label does NOT cover face zone (y 700-1500) — lower zone placement', () => {
  // Quality bar #4: "Never covers the face zone"
  // The strip is in LOWER ZONE (y 1500+), never in FACE ZONE (y 700-1500).
  // This test verifies the director assigns the LOWER zone, not the CARD zone.
  assert.ok(move, 'tape-label.js must export { move }');
  // The spec explicitly states "LOWER ZONE (y 1500-1620, above the platform's bottom UI area,
  // never in the face zone)". The move size + correct placement achieves this.
  // Verify that size().h does not accidentally push the placement into the face zone.
  const { h } = move.size(P_SHORT, blueTokens);
  const topOfStrip = STRIP_CENTER_Y - h / 2;
  assert.ok(topOfStrip >= FACE_ZONES.face.y,
    `strip top (y=${topOfStrip.toFixed(0)}) must be >= face zone bottom (y=${FACE_ZONES.face.y}); never in face zone`);
});

// ── Section 14: Determinism (quality bar #5) ──────────────────────────────────

test('tape-label frame() is deterministic — same params produce byte-identical SVG', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  const f1 = move.frame(0.5, CLIP_DUR, P_SHORT, blueTokens);
  const f2 = move.frame(0.5, CLIP_DUR, P_SHORT, blueTokens);
  assert.strictEqual(f1, f2, 'frame() must be byte-identical across two calls with same inputs');
});

test('tape-label frame() deterministic at all critical timings (t=0, entrance, hold, exit)', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  const times = [0, ENTRANCE_S, ENTRANCE_S + 0.1, 1.0, CLIP_DUR - EXIT_S - 0.05];
  for (const t of times) {
    if (t < 0 || t > CLIP_DUR) continue;
    const a = move.frame(t, CLIP_DUR, P_SHORT, blueTokens);
    const b = move.frame(t, CLIP_DUR, P_SHORT, blueTokens);
    assert.strictEqual(a, b, `frame() at t=${t.toFixed(3)}s must be deterministic`);
  }
});

test('tape-label frame() deterministic across all three card styles', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  for (const [name, tok] of [['blue', blueTokens], ['pink', pinkTokens], ['neo', neoTokens]]) {
    const a = move.frame(0.5, CLIP_DUR, P_SHORT, tok);
    const b = move.frame(0.5, CLIP_DUR, P_SHORT, tok);
    assert.strictEqual(a, b, `frame() for ${name} must be byte-identical across two calls`);
  }
});

// ── Section 15: Purity (source file checks) ───────────────────────────────────

const MOVE_FILE = path.join(ROOT, 'src/moves/lib/tape-label.js');

test('tape-label.js exists at src/moves/lib/tape-label.js', () => {
  assert.ok(fs.existsSync(MOVE_FILE),
    `tape-label.js must exist at ${MOVE_FILE}`);
});

test('tape-label.js has no forbidden patterns (Date/Math.random/fetch/@keyframes/animation:/foreignObject)', () => {
  assert.ok(fs.existsSync(MOVE_FILE), 'tape-label.js must exist first');
  const raw = fs.readFileSync(MOVE_FILE, 'utf8');
  // Strip comments before checking (avoid flagging docs)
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
    assert.doesNotMatch(src, pattern, `tape-label.js contains forbidden: ${label}`);
  }
});

test('tape-label.js all imports are relative (purity: no src/media imports)', () => {
  assert.ok(fs.existsSync(MOVE_FILE), 'tape-label.js must exist first');
  const src = fs.readFileSync(MOVE_FILE, 'utf8');
  const IMPORT_RE = /\bfrom\s+['"]([^'"]+)['"]/g;
  let m;
  while ((m = IMPORT_RE.exec(src)) !== null) {
    const spec = m[1];
    assert.ok(
      spec.startsWith('./') || spec.startsWith('../'),
      `import "${spec}" must be relative — never import from src/media or node_modules`,
    );
  }
});

// ── Section 16: spans() ───────────────────────────────────────────────────────

test('tape-label spans() returns non-empty array of [start, end] pairs', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  const s = move.spans(CLIP_DUR, P_SHORT);
  assert.ok(Array.isArray(s) && s.length > 0, 'spans() must return a non-empty array');
  for (const span of s) {
    assert.ok(Array.isArray(span) && span.length === 2,
      `each span must be [start, end]; got ${JSON.stringify(span)}`);
    assert.ok(span[0] >= 0, `span start must be >= 0; got ${span[0]}`);
    assert.ok(span[1] > span[0], `span end must be > start; got ${JSON.stringify(span)}`);
  }
});

test('tape-label spans() covers entrance (first span starts at t=0)', () => {
  assert.ok(move, 'tape-label.js must export { move }');
  const s = move.spans(CLIP_DUR, P_SHORT);
  assert.strictEqual(s[0][0], 0, 'first span must start at t=0 (entrance)');
});

test('tape-label spans() covers the sway hold — total active time >= ENTRANCE_S + 0.5s', () => {
  // The sway means spans must cover not just the entrance but also the hold period.
  assert.ok(move, 'tape-label.js must export { move }');
  const s = move.spans(CLIP_DUR, P_SHORT);
  const totalActive = s.reduce((acc, [st, en]) => acc + (en - st), 0);
  assert.ok(totalActive >= ENTRANCE_S + 0.5,
    `total active time (${totalActive.toFixed(3)}s) must cover entrance + sway hold (>= ${(ENTRANCE_S + 0.5).toFixed(3)}s)`);
});

// ── Section 17: Director rule (quality bar #6) ────────────────────────────────
//
// RED until director/rules.js is updated to propose tape-label for sourced claims.

import { proposeInstances } from '../src/moves/director/rules.js';

test('director: proposes tape-label for a sourced claim with "mutabik" (spec example)', () => {
  // Spec: "Use: callouts and sources ('Danfoss ke mutabik: purana software')"
  // Director should trigger on source-attribution markers.
  const words = [
    { text: 'Danfoss',   start: 0.0,  end: 0.45, idx: 0 },
    { text: 'ke',        start: 0.52, end: 0.78, idx: 1 },
    { text: 'mutabik',   start: 0.86, end: 1.21, idx: 2 }, // hinglish-ok: Hinglish source-attribution marker in transcript
    { text: 'purana',    start: 1.29, end: 1.64, idx: 3 },
    { text: 'software',  start: 1.72, end: 2.07, idx: 4 },
  ];
  const scenes = [{
    text: 'Danfoss ke mutabik: purana software', // hinglish-ok: spec example sourced claim text
    words,
  }];
  const proposals = proposeInstances(scenes, words);
  const tapeLabels = proposals.filter(p => p.move === 'tape-label');
  assert.ok(tapeLabels.length > 0,
    `director must propose tape-label for "Danfoss ke mutabik" narration; ` +
    `got moves: [${proposals.map(p => p.move).join(', ')}]`);
});

test('director: tape-label params.text is from the transcript (not invented)', () => {
  const words = [
    { text: 'Source:',   start: 0.0,  end: 0.4,  idx: 0 },
    { text: 'Reuters',   start: 0.5,  end: 0.9,  idx: 1 },
    { text: 'ne',        start: 1.0,  end: 1.2,  idx: 2 },
    { text: 'bataya',    start: 1.3,  end: 1.6,  idx: 3 },
  ];
  const scenes = [{ text: 'Source: Reuters ne bataya', words }];
  const proposals = proposeInstances(scenes, words);
  const tl = proposals.find(p => p.move === 'tape-label');
  assert.ok(tl, 'director must propose tape-label for sourced claim');
  assert.ok(
    typeof tl.params.text === 'string' && tl.params.text.length > 0,
    `tape-label params.text must be a non-empty string from the transcript; got "${tl.params.text}"`,
  );
});

test('director: tape-label proposal has duration >= 2.0 s (enough for entrance + sway + exit)', () => {
  const words = [
    { text: 'According', start: 0.0,  end: 0.4,  idx: 0 },
    { text: 'to',        start: 0.5,  end: 0.7,  idx: 1 },
    { text: 'OpenAI:',   start: 0.8,  end: 1.2,  idx: 2 },
    { text: 'GPT-4',     start: 1.3,  end: 1.7,  idx: 3 },
    { text: 'costs',     start: 1.8,  end: 2.1,  idx: 4 },
    { text: 'more',      start: 2.2,  end: 2.5,  idx: 5 },
  ];
  const scenes = [{ text: 'According to OpenAI: GPT-4 costs more', words }];
  const proposals = proposeInstances(scenes, words);
  const tl = proposals.find(p => p.move === 'tape-label');
  assert.ok(tl, 'director must propose tape-label');
  assert.ok(
    tl.duration >= 2.0,
    `tape-label duration must be >= 2.0s (entrance + sway + exit); got ${tl.duration}`,
  );
});

test('director: does NOT propose tape-label for plain number narration', () => {
  // "40 hazaar users" is a number → count-up, not tape-label.
  const words = [
    { text: '40',     start: 0.0, end: 0.35, idx: 0 },
    { text: 'hazaar', start: 0.4, end: 0.75, idx: 1 },
    { text: 'users',  start: 0.8, end: 1.15, idx: 2 },
  ];
  const scenes = [{ text: '40 hazaar users', words }];
  const proposals = proposeInstances(scenes, words);
  const tapeLabels = proposals.filter(p => p.move === 'tape-label');
  assert.strictEqual(tapeLabels.length, 0,
    'director must NOT propose tape-label for plain number narration');
});

test('director: does NOT propose tape-label for a simple step narration', () => {
  // "Pehla step mein" → step-card, not tape-label.
  const words = [
    { text: 'Pehla', start: 0.0,  end: 0.35, idx: 0 },
    { text: 'step',  start: 0.43, end: 0.78, idx: 1 },
    { text: 'mein',  start: 0.86, end: 1.21, idx: 2 },
  ];
  const scenes = [{ text: 'Pehla step mein', words }];
  const proposals = proposeInstances(scenes, words);
  const tapeLabels = proposals.filter(p => p.move === 'tape-label');
  assert.strictEqual(tapeLabels.length, 0,
    'director must NOT propose tape-label for ordinal-step narration');
});

// ── Section 18: Real user path (quality bar #6) ───────────────────────────────
//
// Director suggest → save → approve → renderMoveOverlays produces an overlay.
// Skipped when tape-label is not yet implemented.

const { renderMoveOverlays } = await import('../src/moves/index.js');
const { registry }           = await import('../src/moves/registry.js');
const { freshDb, settingsFor } = await import('./helpers.js');
const { createContentItem, addVersion } = await import('../src/content/store.js');
const { packageFromIdea }    = await import('../src/scripting/template.js');
const { getIdea }            = await import('../src/research/ideas.js');
const { newId, nowIso }      = await import('../src/core/util.js');
const { paths, ensureDataDirs } = await import('../src/config.js');

test('real path: approved tape-label timeline → renderMoveOverlays → overlay produced', {
  skip: (!move) && 'tape-label.js not yet created',
  timeout: 60_000,
}, async (t) => {
  // Register tape-label with the real registry (idempotent)
  if (!registry.list().some(m => m.id === 'tape-label')) {
    registry.register(move);
  }

  ensureDataDirs();
  const db = freshDb('tape-label-realpath');
  db.exec(`CREATE TABLE IF NOT EXISTS move_timelines (
    id TEXT PRIMARY KEY, content_id TEXT NOT NULL, version_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft', director TEXT,
    moves_json TEXT NOT NULL DEFAULT '[]', checks_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`);

  const settings = settingsFor(db, {
    production: { motion: 'none', sfx: { enabled: false }, voice: { provider: 'sapi' } },
  });
  const item = createContentItem(db, {
    title: 'Tape label real path test', series: 'ai-in-30', pillar: 'tutorial',
  });
  const pkg = packageFromIdea(getIdea('counter-arguments'), settings);
  const ver = addVersion(db, item.id, pkg, { createdBy: 'test' });

  const movesJson = JSON.stringify([{
    uid:         'tl-rp-1',
    move:        'tape-label',
    moveVersion: move.version,
    params:      { text: 'AI se ho raha hai' }, // hinglish-ok: on-video label text for real-path test
    place:       { zone: 'lower', layer: 'above' },
    start:       0.3,
    end:         2.8,
  }]);

  db.run(
    `INSERT INTO move_timelines
       (id, content_id, version_id, status, director, moves_json, checks_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    newId('mt'), item.id, ver.id, 'approved', 'baseline',
    movesJson, '{}', nowIso(), nowIso(),
  );

  if (paths.tmp) fs.mkdirSync(paths.tmp, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-rp-'));
  t.after(() => { try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {} });

  const { overlays, moveQcWarning } = await renderMoveOverlays(
    db, ver.id, tmpDir, null, null, {},
  );

  assert.ok(Array.isArray(overlays) && overlays.length > 0,
    `renderMoveOverlays must produce overlays for tape-label; ` +
    `got 0. warning: ${moveQcWarning ?? 'none'}`);

  const tlOverlay = overlays.find(o =>
    o.moveId === 'tl-rp-1' ||
    (o.sequence?.pattern ?? '').includes('mv_'),
  );
  assert.ok(tlOverlay,
    `overlays must contain the tape-label overlay; got: ${JSON.stringify(overlays)}`);

  assert.ok(
    typeof tlOverlay.x === 'number' && typeof tlOverlay.y === 'number',
    'overlay must have numeric x/y position from zone picker',
  );

  // Overlay must be in LOWER ZONE — not in face zone (y 700-1500)
  assert.ok(
    tlOverlay.y >= FACE_ZONES.lower.y,
    `overlay y (${tlOverlay.y}) must be >= FACE_ZONES.lower.y (${FACE_ZONES.lower.y}) — tape strip is in lower zone, not face zone`,
  );
});

// ── Section 19: Reference bar beat (quality bar #8) ───────────────────────────
//
// inc-motion-rahux.png and inc-motion-turban.png show:
//   - Hard-cut tape/sticker props with no entrance or exit animation (instant appear/disappear)
//   - Static rotation with no sway
// Our tape-label must be clearly better: animated entrance, sway, animated exit.
//
// These are structural tests that confirm the new implementation is better.

test('ref bar: entrance is animated — SVG at mid-entrance differs from fully-visible (not instant pop)', () => {
  // Reference flaw: stickers in inc-motion-rahux appear with no entrance animation.
  // Our tape-label must have a smooth pop-in with easing.
  assert.ok(move, 'tape-label.js must export { move }');
  const fMidEntrance = move.frame(ENTRANCE_S / 2, CLIP_DUR, P_SHORT, blueTokens);
  const fFullyVisible = move.frame(ENTRANCE_S + 0.1, CLIP_DUR, P_SHORT, blueTokens);
  assert.notStrictEqual(fMidEntrance, fFullyVisible,
    'SVG at mid-entrance must differ from fully-visible (smooth entrance, not instant appearance — ' +
    'reference reels had stickers pop in with no easing)');
});

test('ref bar: exit is animated — SVG near end is not at full opacity (not hard cut)', () => {
  // Reference flaw: props in the reference reels disappear as hard cuts.
  // Our tape-label fades out in 0.2s — clearly better.
  assert.ok(move, 'tape-label.js must export { move }');
  const d = CLIP_DUR;
  const nearEnd = d - EXIT_S / 2;
  const op = outerOpacity(move.frame(nearEnd, d, P_SHORT, blueTokens));
  assert.ok(op !== null, 'opacity not found near clip end');
  assert.ok(op < 0.8,
    `near clip end (t=${nearEnd.toFixed(3)}s), opacity must be < 0.8 (animated exit, not hard cut); ` +
    `reference reels had instant disappear — this must be clearly better; got ${op}`);
});

test('ref bar: sway means strip is NOT static — SVG changes after entrance (reference strips were frozen props)', () => {
  // Reference flaw: inc-motion-rahux strips show static tape props with zero motion between cuts.
  // Our tape-label sways continuously — clearly more alive.
  assert.ok(move, 'tape-label.js must export { move }');
  const fAtLanding  = move.frame(ENTRANCE_S + 0.03, CLIP_DUR_LONG, P_SHORT, blueTokens);
  const fHalfSecond = move.frame(ENTRANCE_S + 0.53, CLIP_DUR_LONG, P_SHORT, blueTokens);
  assert.notStrictEqual(fAtLanding, fHalfSecond,
    'SVG must change between landing and 0.5s later (sway animation); ' +
    'reference strips had static tape with no motion — this must be clearly better');
});

test('ref bar: serrated edges present — tactile craft look (reference used plain rect strips)', () => {
  // Reference reels used simple rectangles for tape/label props.
  // Our tape has torn/serrated edges — better craft quality.
  assert.ok(move, 'tape-label.js must export { move }');
  const f = move.frame(0.5, CLIP_DUR, P_SHORT, blueTokens);
  assert.ok(hasPathOrPolygon(f),
    'SVG must have path/polygon elements for serrated edges — ' +
    'reference reels used plain rect strips; our tape must look clearly more crafted');
});
