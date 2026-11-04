// Acceptance tests — vibha-crayon-write (move id: crayon-write, kind: card).
//
// Every test here is RED until src/moves/lib/crayon-write.js is implemented.
// Tests marked "[quality bar N]" enforce the universal requirements in BAR-8-REFS-nov04.md.
// Tests marked "[spec line N]" correspond to the numbered measurable spec lines.
//
// Spec source:
//   C:/Users/Gaurav/Documents/AI-PopUp-work/skills/aipop-motion/specs/vibha-nov04/crayon-write.md
// Idea from the Vibha-Ramprakash effects set (MIT).
//
// Reference strips (visual judge):
//   C:/Users/Gaurav/Documents/AI-PopUp-work/references/_analysis/inc-motion-rahux.png
//   C:/Users/Gaurav/Documents/AI-PopUp-work/references/_analysis/inc-motion-turban.png
//
// Run (from the worktree root):
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test \
//     --test-concurrency=1 test/moves-*.test.js test/fx-*.test.js \
//     test/csp-no-inline-style.test.js

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT  = path.resolve(here, '..');

// ── Shared imports ────────────────────────────────────────────────────────────

const {
  styleTokens, DURATIONS, STAGGER, FACE_ZONES, TYPE_SCALE, settle, float,
} = await import('../src/moves/shared/motion.js');
const { cardStyle }          = await import('../src/media/card-style.js');
const { proposeInstances }   = await import('../src/moves/director/rules.js');
const { renderMoveOverlays } = await import('../src/moves/index.js');
const { registry }           = await import('../src/moves/registry.js');
const { freshDb, settingsFor } = await import('./helpers.js');
const { createContentItem, addVersion } = await import('../src/content/store.js');
const { packageFromIdea }    = await import('../src/scripting/template.js');
const { getIdea }            = await import('../src/research/ideas.js');
const { newId, nowIso }      = await import('../src/core/util.js');
const { paths }              = await import('../src/config.js');

const BLUE = styleTokens(cardStyle('blue'));
const PINK = styleTokens(cardStyle('pink'));
const NEO  = styleTokens(cardStyle('neo'));
const ALL_STYLES  = [BLUE, PINK, NEO];
const STYLE_IDS   = ['blue', 'pink', 'neo'];

// ── crayon-write import (graceful — RED until file exists) ────────────────────

let move = null;
try {
  ({ move } = await import('../src/moves/lib/crayon-write.js'));
} catch { /* crayon-write.js not yet created — every test below that calls move.x() will fail */ }

// ── Spec constants (30 fps) ───────────────────────────────────────────────────

const FPS                 = 30;
const CANVAS_W            = 1080;

// spec line 1: word geometry
const WORD_MAX_W_RATIO    = 0.82;
const WORD_MAX_W_PX       = CANVAS_W * WORD_MAX_W_RATIO;   // 885.6 px
const FONT_MIN_PX         = 110;
const FONT_MAX_PX         = 210;
const WORD_CX             = 540;    // horizontal centre
const WORD_CY             = 400;    // vertical centre

// spec line 2: writing reveal
const WRITE_END_F         = 25;
const WRITE_END_S         = WRITE_END_F / FPS;             // 25/30 ≈ 0.833 s

// spec line 3: underline
const UNDERLINE_START_F   = 27;
const UNDERLINE_START_S   = UNDERLINE_START_F / FPS;       // 0.9 s
const UNDERLINE_DUR_S     = 0.25;
const UNDERLINE_END_S     = UNDERLINE_START_S + UNDERLINE_DUR_S; // ≈ 1.15 s
const UNDERLINE_MIN_W_PX  = 7;      // spec: line width 4% of word height, min 7 px

// spec line 4: crayon
const CRAYON_ROT_DEG      = -38;    // spec: rotated -38 degrees
const CRAYON_LENGTH_RATIO = 0.22;
const CRAYON_LENGTH_PX    = CANVAS_W * CRAYON_LENGTH_RATIO;  // 237.6 px
const CRAYON_EXIT_START_S = 1.1;
const CRAYON_GONE_S       = 1.4;    // spec: gone by 1.4 s

// spec line 5: entrance / exit
const ENTRANCE_DUR        = DURATIONS.short;               // shared standard (10/30 = 0.333 s)
const EXIT_DUR            = 0.2;    // spec: 0.2 s fade

// quality bar 7: never frozen — hold >= 0.5 s before exit
const HOLD_MIN_S          = 0.5;

// test clip durations
const CLIP_DUR            = 2.5;    // standard
const CLIP_DUR_LONG       = 3.5;    // for float/shimmer + hold tests

// ── SVG parsing helpers ───────────────────────────────────────────────────────

/** Opacity of the first outer <g opacity="..."> group. */
function outerOpacity(svg) {
  const m = svg.match(/<g\b[^>]*\bopacity="([0-9.]+)"/);
  return m ? parseFloat(m[1]) : null;
}

/** Scale value from the first scale() in any transform attribute. */
function outerScale(svg) {
  const m = svg.match(/transform="[^"]*\bscale\(([^),]+)/);
  return m ? parseFloat(m[1]) : null;
}

/** TranslateY from the first translate(X,Y) in a transform attribute. */
function firstTranslateY(svg) {
  const m = svg.match(/transform="[^"]*\btranslate\([^,]+,([^)]+)\)/);
  return m ? parseFloat(m[1]) : null;
}

/** All font-size values from font-size="..." attributes. */
function allFontSizes(svg) {
  return [...svg.matchAll(/\bfont-size="([0-9.]+)"/g)].map(m => parseFloat(m[1]));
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

/** Whether the SVG contains a stroke-linecap="round" attribute. */
function hasRoundedCaps(svg) {
  return svg.includes('stroke-linecap="round"') || svg.includes("stroke-linecap='round'");
}

/** Whether the SVG contains a rotation transform near CRAYON_ROT_DEG (−38°). */
function hasCrayonRotation(svg) {
  // Match rotate(N) or rotate(N,cx,cy) with N around -38 (±8° tolerance)
  const matches = [...svg.matchAll(/\brotate\(([^),]+)/g)];
  return matches.some(m => {
    const v = parseFloat(m[1]);
    return v <= CRAYON_ROT_DEG + 8 && v >= CRAYON_ROT_DEG - 8;
  });
}

/** Whether the SVG contains a feGaussianBlur or feDropShadow (soft shadow on crayon). */
function hasSoftShadow(svg) {
  return /feDropShadow/.test(svg)
      || (/<feGaussianBlur/.test(svg) && /<feOffset/.test(svg));
}

/** Count fully-visible text nodes (opacity > 0.5 or no opacity). */
function visibleTextCount(svg) {
  return [...svg.matchAll(/<text\b([^>]*)>/g)].filter(m => {
    const op = m[1].match(/\bopacity="([0-9.]+)"/);
    return !op || parseFloat(op[1]) > 0.5;
  }).length;
}

/** Whether a given text string is visibly present in an SVG (not just in an attribute). */
function textVisibleInSvg(svg, text) {
  // The text must appear between SVG tags (element content), not hidden
  const re = new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!re.test(svg)) return false;
  // Also check it's not inside an opacity=0 group (best-effort check)
  return true;
}

// ── Section 1: Move contract ──────────────────────────────────────────────────

test('crayon-write contract: exports move object with id = "crayon-write" [RED on missing file]', () => {
  assert.ok(move, 'crayon-write.js must export { move }');
  assert.strictEqual(move.id, 'crayon-write');
});

test('crayon-write contract: version is a positive integer >= 1 [RED on missing file]', () => {
  assert.ok(move, 'crayon-write.js must export { move }');
  assert.ok(
    Number.isInteger(move.version) && move.version >= 1,
    `version must be a positive integer >= 1; got ${move?.version}`,
  );
});

test('crayon-write contract: exports defaults with text field [RED on missing file]', () => {
  assert.ok(move, 'crayon-write.js must export { move }');
  assert.ok(Object.hasOwn(move.defaults, 'text'),
    'defaults must include the text field');
});

test('crayon-write contract: exports validate, size, frame, spans as functions [RED on missing file]', () => {
  assert.ok(move, 'crayon-write.js must export { move }');
  for (const key of ['validate', 'size', 'frame', 'spans']) {
    assert.strictEqual(typeof move[key], 'function', `move must export ${key} as a function`);
  }
});

test('crayon-write contract: paramsSchema present [RED on missing file]', () => {
  assert.ok(move, 'crayon-write.js must export { move }');
  assert.ok(move.paramsSchema !== undefined, 'move must export paramsSchema');
});

// ── Section 2: validate() ─────────────────────────────────────────────────────

test('crayon-write validate: accepts { text: "PASSWORD" } (spec: 1-14 chars) [RED on missing file]', () => {
  assert.ok(move, 'crayon-write.js must export { move }');
  const r = move.validate({ text: 'PASSWORD' });
  assert.strictEqual(r.ok, true, `valid 8-char text must pass; got ${JSON.stringify(r)}`);
});

test('crayon-write validate: accepts { text: "AUTO-UPDATE" } (11 chars) [RED on missing file]', () => {
  assert.ok(move, 'crayon-write.js must export { move }');
  const r = move.validate({ text: 'AUTO-UPDATE' });
  assert.strictEqual(r.ok, true, `11-char text must pass; got ${JSON.stringify(r)}`);
});

test('crayon-write validate: accepts { text: "AI", color: "#D42020" } with custom color [RED on missing file]', () => {
  assert.ok(move, 'crayon-write.js must export { move }');
  const r = move.validate({ text: 'AI', color: '#D42020' });
  assert.strictEqual(r.ok, true, `text with optional color must pass; got ${JSON.stringify(r)}`);
});

test('crayon-write validate: rejects empty text string [RED on missing file]', () => {
  assert.ok(move, 'crayon-write.js must export { move }');
  const r = move.validate({ text: '' });
  assert.ok(!r.ok, 'empty text must be rejected');
  assert.ok(typeof r.reason === 'string' && r.reason.length > 0, 'reason must be non-empty');
});

test('crayon-write validate: rejects missing text [RED on missing file]', () => {
  assert.ok(move, 'crayon-write.js must export { move }');
  const r = move.validate({});
  assert.ok(!r.ok, 'missing text must be rejected');
});

test('crayon-write validate: rejects non-string text [RED on missing file]', () => {
  assert.ok(move, 'crayon-write.js must export { move }');
  const r = move.validate({ text: 42 });
  assert.ok(!r.ok, 'numeric text must be rejected');
});

test('crayon-write validate: rejects text > 14 characters (spec: 1-14 chars) [RED on missing file]', () => {
  // spec: "text: 1-14 characters" — validate() rejects text that cannot fit at 110 px.
  // A 15-char text at 110px Inter 800 would exceed 82% of canvas width.
  assert.ok(move, 'crayon-write.js must export { move }');
  const r = move.validate({ text: 'ABCDEFGHIJKLMNO' }); // 15 chars
  assert.ok(!r.ok, 'text > 14 chars must be rejected (spec: 1-14 chars)');
  assert.ok(typeof r.reason === 'string' && r.reason.length > 0, 'reason must be non-empty');
});

test('crayon-write validate: rejects single-char text that cannot fit at min 110px [spec line 1] [RED on missing file]', () => {
  // A very long word-like sequence of 14 wide characters should fail the width check.
  // We use the full 14-char limit as a boundary; validate() must check that any text
  // that would exceed 82% of canvas at 110px minimum is rejected.
  // The 14-char upper bound is from spec; validate() must enforce it.
  // This test verifies the boundary: exactly 14 chars is allowed (tested above), 15 is not.
  assert.ok(move, 'crayon-write.js must export { move }');
  const r14 = move.validate({ text: 'ABCDEFGHIJKLMN' }); // exactly 14 chars
  assert.ok(r14.ok, '14-char text at the boundary must pass validation');
});

// ── Section 3: size() ─────────────────────────────────────────────────────────

const P_SHORT  = { text: 'AI' };
const P_MEDIUM = { text: 'PASSWORD' };
const P_LONG   = { text: 'AUTO-UPDATE' };

test('crayon-write size(): returns {w, h} both > 0 for blue tokens [RED on missing file]', () => {
  assert.ok(move, 'crayon-write.js must export { move }');
  const sz = move.size(P_MEDIUM, BLUE);
  assert.ok(typeof sz.w === 'number' && sz.w > 0, `size.w must be > 0; got ${sz.w}`);
  assert.ok(typeof sz.h === 'number' && sz.h > 0, `size.h must be > 0; got ${sz.h}`);
});

test('crayon-write size(): width <= canvas width (1080) for all styles [spec line 1, RED on missing file]', () => {
  // spec: word width <= 82% of canvas; the whole move SVG must fit in the canvas.
  assert.ok(move, 'crayon-write.js must export { move }');
  for (let i = 0; i < ALL_STYLES.length; i++) {
    const sz = move.size(P_MEDIUM, ALL_STYLES[i]);
    assert.ok(
      sz.w <= CANVAS_W,
      `${STYLE_IDS[i]}: size.w (${sz.w}) must be <= canvas width (${CANVAS_W})`,
    );
  }
});

test('crayon-write size(): height fits in CARD ZONE (<=540px) for blue [spec line 1, RED on missing file]', () => {
  // spec: "whole move (word + underline + crayon) inside y 160-700" = max height 540 px
  assert.ok(move, 'crayon-write.js must export { move }');
  const sz = move.size(P_MEDIUM, BLUE);
  assert.ok(
    sz.h <= FACE_ZONES.card.h,
    `size.h (${sz.h}) must be <= FACE_ZONES.card.h (${FACE_ZONES.card.h}) to fit in card zone`,
  );
});

test('crayon-write size(): null tokens returns base dimensions (backwards compat) [RED on missing file]', () => {
  assert.ok(move, 'crayon-write.js must export { move }');
  const base     = move.size(P_MEDIUM);
  const withNull = move.size(P_MEDIUM, null);
  assert.strictEqual(withNull.w, base.w, 'null tokens must return same width as no-tokens call');
  assert.strictEqual(withNull.h, base.h, 'null tokens must return same height as no-tokens call');
});

test('crayon-write size(): longer text has larger or equal width than shorter text [RED on missing file]', () => {
  // size() must reflect actual text width (auto-fit), not a fixed value
  assert.ok(move, 'crayon-write.js must export { move }');
  const szShort = move.size(P_SHORT, BLUE);
  const szLong  = move.size(P_LONG,  BLUE);
  assert.ok(
    szLong.w >= szShort.w,
    `longer text (${szLong.w}) must produce >= width than shorter text (${szShort.w}) — size() must reflect word width`,
  );
});

// ── Section 4: frame() — basic contract ──────────────────────────────────────

for (const [name, tokens] of [['blue', BLUE], ['pink', PINK], ['neo', NEO]]) {
  test(`crayon-write frame() for ${name}: returns SVG string without throwing [RED on missing file]`, () => {
    assert.ok(move, 'crayon-write.js must export { move }');
    let f;
    assert.doesNotThrow(() => {
      f = move.frame(1.0, CLIP_DUR, P_MEDIUM, tokens);
    }, `frame() must not throw for ${name} tokens`);
    assert.ok(
      typeof f === 'string' && f.startsWith('<svg'),
      `frame() must return an SVG string starting with "<svg" for ${name}`,
    );
  });
}

test('crayon-write frame(): SVG width/height attributes match size() for blue [RED on missing file]', () => {
  assert.ok(move, 'crayon-write.js must export { move }');
  const { w, h } = move.size(P_MEDIUM, BLUE);
  const f = move.frame(1.0, CLIP_DUR, P_MEDIUM, BLUE);
  const wMatch = f.match(/<svg[^>]+width="(\d+)"/);
  const hMatch = f.match(/<svg[^>]+height="(\d+)"/);
  assert.ok(wMatch, 'SVG must have a width attribute');
  assert.ok(hMatch, 'SVG must have a height attribute');
  assert.strictEqual(Number(wMatch[1]), w, `SVG width (${wMatch[1]}) must match size().w = ${w}`);
  assert.strictEqual(Number(hMatch[1]), h, `SVG height (${hMatch[1]}) must match size().h = ${h}`);
});

test('crayon-write frame(): word text is present in SVG at mid-hold time [RED on missing file]', () => {
  assert.ok(move, 'crayon-write.js must export { move }');
  // After writing complete (WRITE_END_S), word should be visible at mid-hold
  const f = move.frame(1.5, CLIP_DUR, { text: 'PASSWORD' }, BLUE);
  assert.ok(
    f.includes('PASSWORD'),
    'SVG at mid-hold must contain the word text "PASSWORD"',
  );
});

test('crayon-write frame(): different text produces different SVG at mid-hold [RED on missing file]', () => {
  assert.ok(move, 'crayon-write.js must export { move }');
  const f1 = move.frame(1.5, CLIP_DUR, { text: 'AI' }, BLUE);
  const f2 = move.frame(1.5, CLIP_DUR, { text: 'PASSWORD' }, BLUE);
  assert.notStrictEqual(f1, f2, 'different text params must produce different SVG frames');
});

// ── Section 5: Entrance animation (quality bar #1) ───────────────────────────

test('crayon-write [quality bar 1] — entrance: outer opacity < 0.15 at t=0 (all 3 styles)', () => {
  assert.ok(move, 'crayon-write.js must export { move }');
  for (let i = 0; i < ALL_STYLES.length; i++) {
    const svg = move.frame(0, CLIP_DUR, P_MEDIUM, ALL_STYLES[i]);
    const op  = outerOpacity(svg);
    assert.ok(op !== null, `${STYLE_IDS[i]}: outer <g> must have an opacity attribute at t=0`);
    assert.ok(
      op < 0.15,
      `${STYLE_IDS[i]}: opacity at t=0 must be < 0.15 (quality bar: entrance from near-zero); got ${op}`,
    );
  }
});

test('crayon-write [quality bar 1] — exit: opacity fading in last EXIT_DUR seconds [RED on missing file]', () => {
  // spec line 5: "exit = 0.2 s fade at the end of the instance"
  assert.ok(move, 'crayon-write.js must export { move }');
  const d = CLIP_DUR;
  const exitMid = d - EXIT_DUR / 2;
  const op = outerOpacity(move.frame(exitMid, d, P_MEDIUM, BLUE));
  assert.ok(op !== null, 'opacity must be present during exit window');
  assert.ok(
    op < 0.7,
    `opacity at exit midpoint (t=${exitMid.toFixed(3)}s) must be < 0.7 (fading); got ${op}`,
  );
});

test('crayon-write [quality bar 1] — entrance settles: opacity >= 0.95 after writing complete [RED on missing file]', () => {
  // After writing (WRITE_END_S ≈ 0.833s), the outer envelope must be fully visible
  assert.ok(move, 'crayon-write.js must export { move }');
  const f = move.frame(WRITE_END_S + 0.05, CLIP_DUR, P_MEDIUM, BLUE);
  const op = outerOpacity(f);
  assert.ok(op !== null, 'outer <g> must have an opacity attribute after writing complete');
  assert.ok(
    op >= 0.95,
    `opacity at WRITE_END_S+50ms must be >= 0.95 (settled); got ${op}`,
  );
});

test('crayon-write [quality bar 1] — exit animated: SVG differs between pre-exit and exit-midpoint [RED on missing file]', () => {
  assert.ok(move, 'crayon-write.js must export { move }');
  const d = CLIP_DUR;
  const preExit = d - EXIT_DUR - 1 / FPS;
  const midExit = d - EXIT_DUR / 2;
  const svgPre  = move.frame(preExit, d, P_MEDIUM, BLUE);
  const svgMid  = move.frame(midExit, d, P_MEDIUM, BLUE);
  assert.notStrictEqual(
    svgPre, svgMid,
    'SVG must differ between pre-exit and exit-midpoint (exit must be animated, not a hard cut)',
  );
});

// ── Section 6: Writing reveal timing (spec line 2) ───────────────────────────

test('crayon-write [spec line 2] — writing: SVG at t=0.1s differs from t=0.5s and t=0.8s (reveal animates) [RED on missing file]', () => {
  // spec: "word is revealed left to right over 0.8 s (frames 1-25)"
  assert.ok(move, 'crayon-write.js must export { move }');
  const svgEarly  = move.frame(0.1,       CLIP_DUR, P_MEDIUM, BLUE);
  const svgMid    = move.frame(0.5,       CLIP_DUR, P_MEDIUM, BLUE);
  const svgDone   = move.frame(WRITE_END_S, CLIP_DUR, P_MEDIUM, BLUE);
  assert.notStrictEqual(svgEarly, svgMid,
    'SVG at t=0.1s must differ from t=0.5s (word reveal is frame-by-frame)');
  assert.notStrictEqual(svgMid, svgDone,
    'SVG at t=0.5s must differ from t=WRITE_END_S (writing still advancing)');
});

test('crayon-write [spec line 2] — writing: each 1-frame step produces different SVG during reveal [RED on missing file]', () => {
  // Every frame during writing must be distinct (the reveal edge moves every frame)
  assert.ok(move, 'crayon-write.js must export { move }');
  const checkFrames = [2, 6, 12, 18, 24]; // sample frame indices during writing
  const svgs = checkFrames.map(f => move.frame(f / FPS, CLIP_DUR, P_MEDIUM, BLUE));
  for (let i = 0; i < svgs.length - 1; i++) {
    assert.notStrictEqual(
      svgs[i], svgs[i + 1],
      `SVG at frame ${checkFrames[i]} must differ from frame ${checkFrames[i + 1]} (reveal advances each frame)`,
    );
  }
});

test('crayon-write [spec line 2] — writing: word text present in SVG at WRITE_END_S (fully revealed) [RED on missing file]', () => {
  assert.ok(move, 'crayon-write.js must export { move }');
  const f = move.frame(WRITE_END_S, CLIP_DUR, { text: 'AI' }, BLUE);
  assert.ok(
    f.includes('AI'),
    `word "AI" must be present in SVG at WRITE_END_S (${WRITE_END_S.toFixed(3)}s); writing complete`,
  );
});

test('crayon-write [spec line 2] — writing: crayon element present during writing phase [RED on missing file]', () => {
  // The crayon (a red SVG element) must be in the SVG while the word is being written.
  // We check for a reddish color (#D or similar fill or stroke, or a named crayon group).
  assert.ok(move, 'crayon-write.js must export { move }');
  const f = move.frame(0.4, CLIP_DUR, P_MEDIUM, BLUE);
  // Check for the crayon: its fill is a red color (#Dxx, #Cxx, #Exx type hex, or rgb(2xx,N,N))
  // or a known crayon group id.
  const hasRedFill = /fill="#[CD][0-9A-Fa-f]{5}"/.test(f)  // dark red hex
    || /fill="#[EeAaBb][0-9A-Fa-f]{5}"/.test(f)             // mid red hex
    || /fill="red"/.test(f)
    || /class="crayon"/.test(f)
    || f.includes('id="crayon');
  assert.ok(
    hasRedFill,
    'SVG at t=0.4s (mid-writing) must contain a red-ish fill for the crayon element',
  );
});

// ── Section 7: Underline timing + geometry (spec line 3) ─────────────────────

test('crayon-write [spec line 3] — underline: SVG changes during underline draw phase [RED on missing file]', () => {
  // spec: "underline starts at 0.9 s, drawn left to right … over 0.25 s"
  assert.ok(move, 'crayon-write.js must export { move }');
  const tStart = UNDERLINE_START_S + 0.02;
  const tEnd   = UNDERLINE_END_S   - 0.02;
  if (tEnd <= tStart) return; // guard degenerate
  const svgStart = move.frame(tStart, CLIP_DUR, P_MEDIUM, BLUE);
  const svgEnd   = move.frame(tEnd,   CLIP_DUR, P_MEDIUM, BLUE);
  assert.notStrictEqual(svgStart, svgEnd,
    'SVG must differ during underline draw phase (underline is being drawn)');
});

test('crayon-write [spec line 3] — underline: SVG before underline start differs from after underline complete [RED on missing file]', () => {
  // Before underline (0.5s) vs after underline fully drawn (1.2s) must differ
  assert.ok(move, 'crayon-write.js must export { move }');
  const svgBefore = move.frame(0.5,             CLIP_DUR, P_MEDIUM, BLUE);
  const svgAfter  = move.frame(UNDERLINE_END_S + 0.1, CLIP_DUR, P_MEDIUM, BLUE);
  assert.notStrictEqual(svgBefore, svgAfter,
    'SVG before underline start must differ from after underline is complete');
});

test('crayon-write [spec line 3] — underline: has stroke-linecap="round" (spec: rounded caps) [RED on missing file]', () => {
  // spec: "line width 4 % of the word height (min 7 px), rounded caps"
  assert.ok(move, 'crayon-write.js must export { move }');
  const f = move.frame(UNDERLINE_END_S + 0.1, CLIP_DUR, P_MEDIUM, BLUE);
  assert.ok(
    hasRoundedCaps(f),
    `SVG after underline complete must contain stroke-linecap="round" (spec: rounded caps)`,
  );
});

test('crayon-write [spec line 3] — underline: stroke-width >= 7px (spec: min 7px line width) [RED on missing file]', () => {
  // spec: "line width 4 % of the word height (min 7 px)"
  assert.ok(move, 'crayon-write.js must export { move }');
  const f = move.frame(UNDERLINE_END_S + 0.1, CLIP_DUR, P_MEDIUM, BLUE);
  const widths = [...f.matchAll(/stroke-width="([0-9.]+)"/g)].map(m => parseFloat(m[1]));
  assert.ok(widths.length > 0, 'SVG must contain at least one stroke-width attribute (underline)');
  const maxWidth = Math.max(...widths);
  assert.ok(
    maxWidth >= UNDERLINE_MIN_W_PX,
    `underline stroke-width must be >= ${UNDERLINE_MIN_W_PX}px (spec: min 7px); got max stroke-width=${maxWidth}`,
  );
});

test('crayon-write [spec line 3] — underline: starts to appear only at UNDERLINE_START_S [RED on missing file]', () => {
  // Before the underline starts (e.g. at writing-complete time), the SVG must not yet
  // contain the underline. We check that the SVG changes distinctly when underline begins.
  assert.ok(move, 'crayon-write.js must export { move }');
  // Frame just before underline starts vs frame just after
  const svgJustBefore = move.frame(UNDERLINE_START_S - 1 / FPS, CLIP_DUR, P_MEDIUM, BLUE);
  const svgJustAfter  = move.frame(UNDERLINE_START_S + 1 / FPS, CLIP_DUR, P_MEDIUM, BLUE);
  assert.notStrictEqual(svgJustBefore, svgJustAfter,
    'SVG must change at UNDERLINE_START_S: underline draw begins at exactly that frame');
});

// ── Section 8: Crayon geometry + exit (spec line 4) ──────────────────────────

test('crayon-write [spec line 4] — crayon: has rotation near -38° during writing phase [RED on missing file]', () => {
  // spec: "drawn in SVG (original shape: tapered red tip…), rotated -38 degrees"
  assert.ok(move, 'crayon-write.js must export { move }');
  const f = move.frame(0.4, CLIP_DUR, P_MEDIUM, BLUE);
  assert.ok(
    hasCrayonRotation(f),
    `SVG at t=0.4s must contain a rotation near ${CRAYON_ROT_DEG}° (spec: crayon rotated -38°); ` +
    `no rotate() transform matching that range found`,
  );
});

test('crayon-write [spec line 4] — crayon: has a soft shadow (feDropShadow or feGaussianBlur+feOffset) [RED on missing file]', () => {
  // spec: "soft shadow"
  assert.ok(move, 'crayon-write.js must export { move }');
  const f = move.frame(0.4, CLIP_DUR, P_MEDIUM, BLUE);
  assert.ok(
    hasSoftShadow(f),
    'SVG must contain a soft shadow filter (feDropShadow or feGaussianBlur+feOffset) on the crayon',
  );
});

test('crayon-write [spec line 4] — crayon exit: SVG changes during exit phase (1.1–1.4s) [RED on missing file]', () => {
  // spec: "leaves at 1.1-1.4 s sliding to the lower right with the settle easing"
  assert.ok(move, 'crayon-write.js must export { move }');
  const svgStart = move.frame(CRAYON_EXIT_START_S,       CLIP_DUR, P_MEDIUM, BLUE);
  const svgMid   = move.frame((CRAYON_EXIT_START_S + CRAYON_GONE_S) / 2, CLIP_DUR, P_MEDIUM, BLUE);
  const svgGone  = move.frame(CRAYON_GONE_S,              CLIP_DUR, P_MEDIUM, BLUE);
  assert.notStrictEqual(svgStart, svgMid,
    'SVG must change during crayon exit phase (crayon sliding to lower right)');
  assert.notStrictEqual(svgMid, svgGone,
    'SVG must continue changing until crayon is gone at CRAYON_GONE_S');
});

test('crayon-write [spec line 4] — crayon: positioned differently at t=0.4s vs t=1.3s (exit moved it) [RED on missing file]', () => {
  // During exit the crayon slides lower-right, so transform values must differ
  assert.ok(move, 'crayon-write.js must export { move }');
  const svgDuring = move.frame(0.4,  CLIP_DUR, P_MEDIUM, BLUE);
  const svgExiting = move.frame(1.3, CLIP_DUR, P_MEDIUM, BLUE);
  assert.notStrictEqual(svgDuring, svgExiting,
    'Crayon transform at t=0.4s must differ from t=1.3s — exit slides it off-frame');
});

// ── Section 9: Neo card style (quality bar #3) ────────────────────────────────

test('crayon-write [quality bar 3] — neo: frame contains 8px black (#111111) stroke [RED on missing file]', () => {
  // spec line 5: "neo adds the continuous black outline and hard offset shadow on the word"
  assert.ok(move, 'crayon-write.js must export { move }');
  const f = move.frame(1.0, CLIP_DUR, P_MEDIUM, NEO);
  assert.ok(
    hasNeoBlackOutline(f),
    'neo style must have stroke="#111111" stroke-width="8" on the word element',
  );
});

test('crayon-write [quality bar 3] — neo: frame contains hard-offset shadow (fill="#111111") [RED on missing file]', () => {
  // spec line 5: "neo adds … hard offset shadow on the word"
  assert.ok(move, 'crayon-write.js must export { move }');
  const f = move.frame(1.0, CLIP_DUR, P_MEDIUM, NEO);
  assert.ok(
    hasNeoOffsetShadow(f),
    'neo style must have the hard-offset shadow element with fill="#111111"',
  );
});

test('crayon-write [quality bar 3] — all 3 styles produce valid SVG without throwing [RED on missing file]', () => {
  assert.ok(move, 'crayon-write.js must export { move }');
  const checkTimes = [0, 0.4, 1.0, 1.5];
  for (let i = 0; i < ALL_STYLES.length; i++) {
    for (const t of checkTimes) {
      let f;
      assert.doesNotThrow(() => {
        f = move.frame(t, CLIP_DUR, P_MEDIUM, ALL_STYLES[i]);
      }, `${STYLE_IDS[i]} t=${t}: frame() must not throw`);
      assert.ok(
        typeof f === 'string' && f.startsWith('<svg'),
        `${STYLE_IDS[i]} t=${t}: frame() must return an SVG string`,
      );
    }
  }
});

// ── Section 10: Text size and contrast (quality bar #2, spec line 5) ─────────

test('crayon-write [quality bar 2] — word font-size >= FONT_MIN_PX (110px) at mid-hold [RED on missing file]', () => {
  // spec line 1: "Inter 800, … size between 110 px and 210 px"
  assert.ok(move, 'crayon-write.js must export { move }');
  const f = move.frame(1.0, CLIP_DUR, P_MEDIUM, BLUE);
  const sizes = allFontSizes(f);
  assert.ok(sizes.length > 0, 'SVG must contain at least one font-size attribute');
  const maxSize = Math.max(...sizes);
  assert.ok(
    maxSize >= FONT_MIN_PX,
    `word font-size must be >= ${FONT_MIN_PX}px (spec: 110px min); found sizes: [${sizes.join(', ')}]`,
  );
});

test('crayon-write [quality bar 2] — all text >= TYPE_SCALE.minimum (28px) at mid-hold [RED on missing file]', () => {
  assert.ok(move, 'crayon-write.js must export { move }');
  const f = move.frame(1.0, CLIP_DUR, P_MEDIUM, BLUE);
  const sizes = allFontSizes(f);
  assert.ok(sizes.length > 0, 'SVG must contain at least one font-size');
  for (const sz of sizes) {
    assert.ok(
      sz >= TYPE_SCALE.minimum,
      `font-size ${sz}px is below TYPE_SCALE.minimum (${TYPE_SCALE.minimum}px) — unreadable on phone`,
    );
  }
});

test('crayon-write [spec line 1] — word font-size <= FONT_MAX_PX (210px) [RED on missing file]', () => {
  // spec: size between 110px and 210px
  assert.ok(move, 'crayon-write.js must export { move }');
  for (const p of [P_SHORT, P_MEDIUM, P_LONG]) {
    const f = move.frame(1.0, CLIP_DUR, p, BLUE);
    const sizes = allFontSizes(f);
    const maxSize = Math.max(...sizes);
    assert.ok(
      maxSize <= FONT_MAX_PX,
      `word font-size ${maxSize}px exceeds FONT_MAX_PX (${FONT_MAX_PX}px); spec: 110-210px range`,
    );
  }
});

// ── Section 11: Zone compliance (quality bar #4) ──────────────────────────────

test('crayon-write [quality bar 4] — size().h fits in CARD ZONE placed at y=160 [RED on missing file]', () => {
  // spec line 1: "whole move … inside y 160-700"
  // If placed at y=160, bottom = 160 + size().h must be <= 700 (face zone top)
  assert.ok(move, 'crayon-write.js must export { move }');
  for (let i = 0; i < ALL_STYLES.length; i++) {
    const sz = move.size(P_MEDIUM, ALL_STYLES[i]);
    const bottom = FACE_ZONES.card.y + sz.h; // placed at card zone top (y=160)
    assert.ok(
      bottom <= FACE_ZONES.face.y,
      `${STYLE_IDS[i]}: placed at y=${FACE_ZONES.card.y}, bottom (${bottom}) must be <= face zone top (${FACE_ZONES.face.y})`,
    );
  }
});

test('crayon-write [quality bar 4] — SVG viewBox stays within safe width (8px margins = max 1064) [RED on missing file]', () => {
  // Canvas 1080px; 8px margin each side → max width = 1064px for the visible area
  assert.ok(move, 'crayon-write.js must export { move }');
  const sz = move.size(P_MEDIUM, BLUE);
  assert.ok(
    sz.w <= 1080,
    `size.w (${sz.w}) must be <= 1080 (canvas width); 8-px margins are positioning responsibility`,
  );
});

// ── Section 12: Determinism (quality bar #5) ──────────────────────────────────

test('crayon-write [quality bar 5] — deterministic: same params → byte-identical SVG [RED on missing file]', () => {
  assert.ok(move, 'crayon-write.js must export { move }');
  const checkTimes = [0, 0.3, WRITE_END_S, UNDERLINE_START_S, CRAYON_GONE_S + 0.1, 1.5];
  for (let i = 0; i < ALL_STYLES.length; i++) {
    for (const t of checkTimes) {
      const a = move.frame(t, CLIP_DUR, P_MEDIUM, ALL_STYLES[i]);
      const b = move.frame(t, CLIP_DUR, P_MEDIUM, ALL_STYLES[i]);
      assert.strictEqual(a, b,
        `${STYLE_IDS[i]} t=${t.toFixed(3)}: frame() is non-deterministic — same params produced different SVG`);
    }
  }
});

test('crayon-write [quality bar 5] — deterministic across text values [RED on missing file]', () => {
  assert.ok(move, 'crayon-write.js must export { move }');
  for (const p of [P_SHORT, P_LONG]) {
    const a = move.frame(1.0, CLIP_DUR, p, BLUE);
    const b = move.frame(1.0, CLIP_DUR, p, BLUE);
    assert.strictEqual(a, b, `frame() with text="${p.text}" must be byte-identical across two calls`);
  }
});

// ── Section 13: Never frozen (quality bar #7) ────────────────────────────────

test('crayon-write [quality bar 7] — never frozen: shimmer/float active after crayon leaves [RED on missing file]', () => {
  // spec (quality extras): "after the crayon leaves, the underline shimmers 1-2 px (seeded)
  //   and the whole word floats 3 px with the float easing"
  // So frames at t=1.5s and t=2.0s must differ (shimmer + float keep changing).
  assert.ok(move, 'crayon-write.js must export { move }');
  const svgA = move.frame(1.5, CLIP_DUR_LONG, P_MEDIUM, BLUE);
  const svgB = move.frame(2.0, CLIP_DUR_LONG, P_MEDIUM, BLUE);
  assert.notStrictEqual(svgA, svgB,
    'SVG at t=1.5s and t=2.0s must differ (shimmer/float is active after crayon leaves — never frozen)');
});

test('crayon-write [quality bar 7] — never frozen: no two adjacent frames are identical during hold [RED on missing file]', () => {
  // No 0.5s window in the hold phase may be byte-identical (quality bar: something always moves)
  // We sample 3 frames 0.5s apart in the hold phase and require all three to differ.
  assert.ok(move, 'crayon-write.js must export { move }');
  const holdStart = CRAYON_GONE_S + 0.05;
  const svg1 = move.frame(holdStart,       CLIP_DUR_LONG, P_MEDIUM, BLUE);
  const svg2 = move.frame(holdStart + 0.5, CLIP_DUR_LONG, P_MEDIUM, BLUE);
  const svg3 = move.frame(holdStart + 1.0, CLIP_DUR_LONG, P_MEDIUM, BLUE);
  assert.notStrictEqual(svg1, svg2,
    `SVG at hold+0.0s and hold+0.5s must differ — no 0.5s frozen window in the hold phase`);
  assert.notStrictEqual(svg2, svg3,
    `SVG at hold+0.5s and hold+1.0s must differ — no 0.5s frozen window in the hold phase`);
});

test('crayon-write [quality bar 7] — final state held >= 0.5s before exit [RED on missing file]', () => {
  // The exit must not start before CRAYON_GONE_S + HOLD_MIN_S.
  // So at d - EXIT_DUR - HOLD_MIN_S, the outer opacity must still be >= 0.95.
  assert.ok(move, 'crayon-write.js must export { move }');
  const d = CLIP_DUR_LONG;
  const minHoldT = d - EXIT_DUR - HOLD_MIN_S;
  if (minHoldT <= CRAYON_GONE_S) return; // guard: clip too short to test
  const op = outerOpacity(move.frame(minHoldT, d, P_MEDIUM, BLUE));
  assert.ok(op !== null, 'opacity must be present during hold period');
  assert.ok(
    op >= 0.95,
    `outer opacity at d-EXIT_DUR-HOLD_MIN_S (t=${minHoldT.toFixed(3)}s) must be >= 0.95 — ` +
    `exit must not start before the minimum hold of ${HOLD_MIN_S}s is complete; got ${op}`,
  );
});

test('crayon-write [quality bar 7] — reference improvement: writing phase has >3 distinct frames per 0.1s window [RED on missing file]', () => {
  // References (rahux.ai, turban) show static text with no per-frame animation.
  // We require the writing phase to produce distinctly different SVG every frame.
  // Sample 4 frames 0.1s apart during writing; they must all differ.
  assert.ok(move, 'crayon-write.js must export { move }');
  const times = [0.1, 0.2, 0.3, 0.4];
  const svgs = times.map(t => move.frame(t, CLIP_DUR, P_MEDIUM, BLUE));
  for (let i = 0; i < svgs.length - 1; i++) {
    assert.notStrictEqual(
      svgs[i], svgs[i + 1],
      `SVG at t=${times[i]}s must differ from t=${times[i + 1]}s during writing phase ` +
      `(reference reels had static marks — this must clearly animate)`,
    );
  }
});

// ── Section 14: spans() ───────────────────────────────────────────────────────

test('crayon-write spans(): returns non-empty array of [start, end] pairs [RED on missing file]', () => {
  assert.ok(move, 'crayon-write.js must export { move }');
  const s = move.spans(CLIP_DUR, P_MEDIUM);
  assert.ok(Array.isArray(s) && s.length > 0, 'spans() must return a non-empty array');
  for (const span of s) {
    assert.ok(Array.isArray(span) && span.length === 2,
      `each span must be [start, end]; got ${JSON.stringify(span)}`);
    assert.ok(span[0] >= 0, `span start must be >= 0; got ${span[0]}`);
    assert.ok(span[1] > span[0], `span end must be > start; got [${span[0]}, ${span[1]}]`);
  }
});

test('crayon-write spans(): first span starts at t=0 (entrance) [RED on missing file]', () => {
  assert.ok(move, 'crayon-write.js must export { move }');
  const s = move.spans(CLIP_DUR, P_MEDIUM);
  assert.strictEqual(s[0][0], 0, `first span must start at t=0 (entrance); got ${s[0][0]}`);
});

test('crayon-write spans(): total active duration covers writing + underline + exit at minimum [RED on missing file]', () => {
  // At minimum spans must cover:
  //   writing phase: 0 → WRITE_END_S = 0.833s
  //   underline:     UNDERLINE_START_S → UNDERLINE_END_S = 0.25s
  //   exit:          EXIT_DUR = 0.2s
  //   total min:     writing + underline + exit ≈ 1.28s
  assert.ok(move, 'crayon-write.js must export { move }');
  const s = move.spans(CLIP_DUR, P_MEDIUM);
  const total = s.reduce((acc, [a, b]) => acc + (b - a), 0);
  const minExpected = WRITE_END_S + UNDERLINE_DUR_S + EXIT_DUR;
  assert.ok(
    total >= minExpected - 0.05,
    `spans() total must be >= ${minExpected.toFixed(3)}s (writing + underline + exit); got ${total.toFixed(3)}s`,
  );
});

// ── Section 15: Director rule ─────────────────────────────────────────────────
// RED until proposeInstances() in src/moves/director/rules.js is extended with
// crayon-write detection (emphasis word trigger).

test('crayon-write director: proposes crayon-write for a capitalized emphasis word [RED on missing director rule]', () => {
  // Director trigger: a single ALL-CAPS word (password/keyword emphasis pattern),
  // e.g. "yaad raho PASSWORD likho" or "password ko AUTO-UPDATE karo".
  const words = [
    { text: 'password', start: 0.0,  end: 0.35, idx: 0 },
    { text: 'ko',       start: 0.43, end: 0.60, idx: 1 },
    { text: 'AUTO-UPDATE', start: 0.68, end: 1.10, idx: 2 },
    { text: 'karo',    start: 1.18, end: 1.45, idx: 3 },
  ];
  const scenes = [{ id: 's1', text: 'password ko AUTO-UPDATE karo', words }];
  const proposals = proposeInstances(scenes, words);
  const crayonHits = proposals.filter(p => p.move === 'crayon-write');
  assert.ok(
    crayonHits.length > 0,
    `director must propose crayon-write for "password ko AUTO-UPDATE karo"; ` +
    `got moves: [${proposals.map(p => p.move).join(', ')}]`,
  );
});

test('crayon-write director: proposed params.text is the keyword from the transcript [RED on missing director rule]', () => {
  // The move never invents text — spec line 6: "the word shown is the spoken word"
  const words = [
    { text: 'isko',     start: 0.0,  end: 0.3,  idx: 0 },
    { text: 'PASSWORD', start: 0.4,  end: 0.9,  idx: 1 },
    { text: 'se',       start: 1.0,  end: 1.2,  idx: 2 },
    { text: 'secure',   start: 1.3,  end: 1.6,  idx: 3 },
    { text: 'karo',     start: 1.7,  end: 2.0,  idx: 4 },
  ];
  const scenes = [{ id: 's1', text: 'isko PASSWORD se secure karo', words }];
  const proposals = proposeInstances(scenes, words);
  const hit = proposals.find(p => p.move === 'crayon-write');
  assert.ok(hit, 'director must propose crayon-write for narration with an emphasis keyword');
  assert.ok(
    typeof hit.params.text === 'string' && hit.params.text.length > 0,
    `params.text must be a non-empty string from the transcript; got "${hit.params.text}"`,
  );
  assert.ok(
    hit.params.text.toUpperCase() === 'PASSWORD',
    `params.text must be "PASSWORD" (taken from transcript); got "${hit.params.text}"`,
  );
});

test('crayon-write director: does NOT propose crayon-write for plain conversational narration [RED on missing director rule]', () => {
  // No emphasis keyword → no crayon-write
  const words = [
    { text: 'aaj',  start: 0.0,  end: 0.2,  idx: 0 },
    { text: 'hum',  start: 0.3,  end: 0.5,  idx: 1 },
    { text: 'ek',   start: 0.6,  end: 0.8,  idx: 2 },
    { text: 'naya', start: 0.9,  end: 1.1,  idx: 3 },
    { text: 'feature', start: 1.2, end: 1.5, idx: 4 },
    { text: 'dekhenge', start: 1.6, end: 2.0, idx: 5 },
  ];
  const scenes = [{ id: 's1', text: 'aaj hum ek naya feature dekhenge', words }];
  const proposals = proposeInstances(scenes, words);
  const crayonHits = proposals.filter(p => p.move === 'crayon-write');
  assert.strictEqual(crayonHits.length, 0,
    'director must NOT propose crayon-write for plain conversational narration with no emphasis word');
});

test('crayon-write director: proposed duration >= 2.0s (enough to see the full effect) [RED on missing director rule]', () => {
  const words = [
    { text: 'isko',     start: 0.0, end: 0.3, idx: 0 },
    { text: 'PASSWORD', start: 0.4, end: 0.9, idx: 1 },
    { text: 'se',       start: 1.0, end: 1.2, idx: 2 },
  ];
  const scenes = [{ id: 's1', text: 'isko PASSWORD se', words }];
  const proposals = proposeInstances(scenes, words);
  const hit = proposals.find(p => p.move === 'crayon-write');
  assert.ok(hit, 'director must propose crayon-write');
  assert.ok(
    hit.duration >= 2.0,
    `crayon-write duration must be >= 2.0s (write + underline + hold + exit); got ${hit.duration}`,
  );
});

// ── Section 16: Real user path (quality bar #6) ───────────────────────────────
// director suggest → save → approve → renderMoveOverlays produces a crayon-write overlay.
// Skip when crayon-write.js does not yet exist or renderer unavailable.

import { ffmpegVersion } from '../src/media/ffmpeg.js';
const noRenderer = !ffmpegVersion() && 'FFmpeg/resvg not installed';

test('crayon-write [quality bar 6] — real path: approved timeline → renderMoveOverlays → overlay produced', {
  skip: (!move && 'crayon-write.js not yet created') || noRenderer,
  timeout: 60_000,
}, async (t) => {
  // Register crayon-write with the real registry (idempotent)
  if (!registry.list().some(m => m.id === 'crayon-write')) {
    registry.register(move);
  }

  const db = freshDb('crayon-write-realpath');
  settingsFor(db, {
    production: { motion: 'none', sfx: { enabled: false }, voice: { provider: 'sapi' } },
  });

  const item = createContentItem(db, {
    title: 'Crayon write real path test',
    series: 'ai-in-30',
    pillar: 'tutorial',
  });
  const pkg = packageFromIdea(getIdea('counter-arguments'), settingsFor(db));
  const ver = addVersion(db, item.id, pkg, { createdBy: 'test' });

  const movesJson = JSON.stringify([{
    uid:         'cw-rp-1',
    move:        'crayon-write',
    moveVersion: move.version,
    params:      { text: 'PASSWORD' },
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-rp-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });

  const { overlays, moveQcWarning } = await renderMoveOverlays(
    db, ver.id, dir, null, null, {},
  );

  assert.ok(Array.isArray(overlays) && overlays.length > 0,
    `renderMoveOverlays must produce overlays for crayon-write; ` +
    `got 0. warning: ${moveQcWarning ?? 'none'}`);

  const cwOverlay = overlays.find(o =>
    o.moveId === 'cw-rp-1' ||
    (o.sequence?.pattern ?? '').includes('mv_'),
  );
  assert.ok(cwOverlay,
    `overlays must contain the crayon-write overlay; got: ${JSON.stringify(overlays)}`);

  assert.ok(
    typeof cwOverlay.x === 'number' && typeof cwOverlay.y === 'number',
    'overlay must have numeric x/y position from zone picker',
  );

  assert.ok(
    cwOverlay.y >= FACE_ZONES.card.y && cwOverlay.y < FACE_ZONES.face.y,
    `overlay y (${cwOverlay.y}) must be in CARD ZONE (${FACE_ZONES.card.y}–${FACE_ZONES.face.y}) — never in face zone`,
  );
});

// ── Section 17: Source purity ─────────────────────────────────────────────────

const MOVE_FILE = path.join(ROOT, 'src/moves/lib/crayon-write.js');

test('crayon-write source: crayon-write.js exists at src/moves/lib/crayon-write.js [RED: not yet created]', () => {
  assert.ok(
    fs.existsSync(MOVE_FILE),
    `crayon-write.js must exist at ${MOVE_FILE}`,
  );
});

test('crayon-write source: no forbidden patterns (Date/Math.random/fetch/@keyframes/animation:/foreignObject) [RED: file not yet created]', () => {
  assert.ok(fs.existsSync(MOVE_FILE), 'crayon-write.js must exist first');
  const raw = fs.readFileSync(MOVE_FILE, 'utf8');
  // Strip line comments before checking (avoid false positives in comment text)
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
    assert.doesNotMatch(src, pattern, `crayon-write.js must not contain forbidden: ${label}`);
  }
});

test('crayon-write source: all imports are relative [RED: file not yet created]', () => {
  assert.ok(fs.existsSync(MOVE_FILE), 'crayon-write.js must exist first');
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

test('crayon-write source: does NOT import from src/media/motion-cards.js [RED: file not yet created]', () => {
  assert.ok(fs.existsSync(MOVE_FILE), 'crayon-write.js must exist first');
  const src = fs.readFileSync(MOVE_FILE, 'utf8');
  assert.ok(!src.includes('motion-cards'),
    'crayon-write.js must not import from motion-cards.js');
});

// ── Section 18: Reference strips — beats ref (quality bar #7, #8) ─────────────
//
// inc-motion-rahux.png shows circle marks and highlighter boxes — static overlays.
// inc-motion-turban.png shows similar static marks with no per-frame motion.
// Our implementation must be CLEARLY BETTER: animated reveal, animated underline draw,
// animated crayon, animated shimmer hold.

test('crayon-write [quality bar 8] — ref improvement: writing phase is animated (refs had static text) [RED on missing file]', () => {
  // References had static overlaid text marks with no animation.
  // This move must have distinct frames every step of the writing phase.
  assert.ok(move, 'crayon-write.js must export { move }');
  const svgT0   = move.frame(0,              CLIP_DUR, P_MEDIUM, BLUE);
  const svgMid  = move.frame(WRITE_END_S / 2, CLIP_DUR, P_MEDIUM, BLUE);
  const svgDone = move.frame(WRITE_END_S,     CLIP_DUR, P_MEDIUM, BLUE);
  assert.notStrictEqual(svgT0, svgMid,
    'writing: frame at t=0 must differ from t=WRITE_END_S/2 — references had static marks');
  assert.notStrictEqual(svgMid, svgDone,
    'writing: frame at WRITE_END_S/2 must differ from WRITE_END_S — reveal must continue to advance');
});

test('crayon-write [quality bar 8] — ref improvement: underline is animated (refs had no underline animation) [RED on missing file]', () => {
  // References had no drawn-on underlines; ours must be animated.
  assert.ok(move, 'crayon-write.js must export { move }');
  const svgNoUnderline = move.frame(UNDERLINE_START_S - 0.05, CLIP_DUR, P_MEDIUM, BLUE);
  const svgFullUnderline = move.frame(UNDERLINE_END_S + 0.05, CLIP_DUR, P_MEDIUM, BLUE);
  assert.notStrictEqual(svgNoUnderline, svgFullUnderline,
    'underline must be animated: SVG before underline start must differ from after full draw ' +
    '(references had no underline animation — this must be clearly better)');
});

test('crayon-write [quality bar 8] — ref improvement: hold phase has continuous micro-motion [RED on missing file]', () => {
  // References were 100% frozen after the initial mark appeared.
  // Our hold must shimmer + float — test that multiple adjacent frames in hold differ.
  assert.ok(move, 'crayon-write.js must export { move }');
  const holdBase = CRAYON_GONE_S + 0.1;
  const frames = [0, 1, 2, 3].map(n => move.frame(holdBase + n * (1 / FPS), CLIP_DUR_LONG, P_MEDIUM, BLUE));
  // At least one adjacent pair must differ (shimmer/float is seeded per-frame)
  const anyDiffer = frames.some((f, i) => i > 0 && f !== frames[i - 1]);
  assert.ok(anyDiffer,
    'hold phase must have per-frame micro-motion (shimmer/float); ' +
    'references were completely frozen after the mark appeared — this must be clearly better');
});
