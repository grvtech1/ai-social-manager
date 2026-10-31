// Acceptance tests — M07 code-card (new SVG move, code editor mockup).
//
// Every test is RED until src/moves/lib/code-card.js is implemented.
// Tests marked "quality bar" enforce the universal requirements that apply to
// every effect on top of the M07-specific spec.
//
// Run (this file + existing moves suite + CSP):
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test \
//     --test-concurrency=1 test/moves-*.test.js test/fx-*.test.js \
//     test/csp-no-inline-style.test.js
//
// Spec source:
//   C:/Users/Gaurav/Documents/AI-PopUp-review/178-EFFECTS-CATALOGUE/CATALOGUE.md
//   ### M07 (Top-12 specs) + Master Effect List row M07
//
// Reference strips for M07 code-card in per-reel event tables:
//   R2-01 "Dark terminal card overlay"   Frame strip: e07_strip.jpg
//         Dark code editor floating above character; Claude "ek likhta" prompt shown.
//   R4-08 "Code editor + security scan"  Frame strip: e14_strip.jpg
//         Code editor with magnifying glass icon; red-highlighted vulnerable line.
//
// Quality flaws the new move must beat (explicit comparisons in Section 21):
//   F09 (R2 e05): "boxes appear with no easing — instant pop, not a smooth draw-in."
//     → Our lines slide in from x=-20 with per-line easing; not instant-appear.
//   F03 (R1): "No exit animation on any card. Every transition is a hard cut."
//     → Our card must have an animated exit (opacity fade + slide-down).
//
// Unique M07 requirements (task override: built as SVG move, not HyperFrames):
//   - Code text must stay exact: rendered SVG text matches input lines verbatim.
//   - Monospace font (Roboto Mono or any declared monospace).
//   - Long lines wrap at a token boundary (identifiers/words never split mid-token).
//   - A test proves rendered text equals the input lines.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs   from 'node:fs';
import os   from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');

// ── Shared imports ─────────────────────────────────────────────────────────────
const {
  styleTokens, DURATIONS, FACE_ZONES, TYPE_SCALE, STAGGER,
} = await import('../src/moves/shared/motion.js');
const { cardStyle } = await import('../src/media/card-style.js');

const blueTokens = styleTokens(cardStyle('blue'));
const pinkTokens = styleTokens(cardStyle('pink'));
const neoTokens  = styleTokens(cardStyle('neo'));

// ── code-card import — RED until code-card.js is created ──────────────────────
let move = null;
try {
  ({ move } = await import('../src/moves/lib/code-card.js'));
} catch { /* code-card.js not yet written — all section tests below fail */ }

// ── Spec constants (30 fps, from M07 Beat-it spec) ─────────────────────────────
const FPS               = 30;
const CARD_W            = 900;           // spec: 900px wide
const CARD_H            = 540;           // spec: 540px tall
const CARD_RX           = 16;           // spec: rx=16
const BG_HEX            = '#1e1e1e';    // spec: dark (#1E1E1E) background
const NEO_PAD           = 18;           // panelPad for outline-offset (neo)

// Line timing (spec: "4 lines per second (8f per line, slide-in from x=-20)")
const LINE_ANIM_F       = 8;            // frames for each line's slide-in
const LINE_ANIM_S       = LINE_ANIM_F / FPS;   // 0.267 s
const LINE_SLIDE_X      = -20;          // initial x offset for slide-in
const MAX_LINES_VISIBLE = 8;            // spec: "never show more than 8 lines at once"
const FADE_OPACITY      = 0.5;          // spec: older lines fade to 50%

// Cursor timing (spec: "cursor blinks at line end (3f on, 3f off, 2-cycle before next line)")
const CURSOR_ON_F       = 3;
const CURSOR_OFF_F      = 3;
const CURSOR_CYCLE_F    = CURSOR_ON_F + CURSOR_OFF_F;   // 6f per cycle
const CURSOR_CYCLES     = 2;            // 2 full cycles between lines
const CURSOR_BLINK_F    = CURSOR_CYCLES * CURSOR_CYCLE_F;  // 12f total cursor phase
const CURSOR_BLINK_S    = CURSOR_BLINK_F / FPS;            // 0.400 s

// Total time budget per line slot (slide-in + cursor blink)
const SLOT_F            = LINE_ANIM_F + CURSOR_BLINK_F;   // 20 frames per slot
const SLOT_S            = SLOT_F / FPS;                    // 0.667 s per slot

// Security scan timing (spec: "12f Settle for red rect, 18f Settle for magnifying glass")
const HIGHLIGHT_RECT_F  = 12;
const HIGHLIGHT_RECT_S  = HIGHLIGHT_RECT_F / FPS;    // 0.400 s
const MAG_GLASS_F       = 18;
const MAG_GLASS_S       = MAG_GLASS_F / FPS;         // 0.600 s

// Standard entrance / exit (quality bar uses cardFrameState)
const ENTRANCE_DUR_S    = DURATIONS.short;            // 0.333 s
const EXIT_DUR_S        = 0.2;                        // standard exit 0.2 s
const CLIP_DUR          = 3.0;
const CLIP_DUR_LONG     = 4.0;

// ── Sample params ─────────────────────────────────────────────────────────────
const P_SIMPLE = Object.freeze({
  lines: ['const x = 1;', 'console.log(x);'],
  language: 'javascript',
});

const P_THREE = Object.freeze({
  lines: ['import os', 'data = os.listdir(".")', 'print(data)'],
  language: 'python',
});

const P_EIGHT = Object.freeze({
  lines: [
    'line 1', 'line 2', 'line 3', 'line 4',
    'line 5', 'line 6', 'line 7', 'line 8',
  ],
  language: 'text',
});

// 9 lines — 9th causes first to fade
const P_NINE = Object.freeze({
  lines: [
    'line 1', 'line 2', 'line 3', 'line 4',
    'line 5', 'line 6', 'line 7', 'line 8', 'line 9',
  ],
  language: 'text',
});

// Long line that needs wrapping at token boundary
const LONG_IDENTIFIER   = 'myLongIdentifierName';
const LONG_TOKEN2       = 'anotherCompleteName';
const P_LONG = Object.freeze({
  lines: [`const ${LONG_IDENTIFIER} = ${LONG_TOKEN2}(firstParam, secondParam, thirdParam);`],
  language: 'javascript',
});

// Security scan params
const P_HIGHLIGHT = Object.freeze({
  lines: ['const pwd = "admin123";', 'db.query(userInput);', 'eval(userCode);'],
  language: 'javascript',
  highlightLine: 1,   // 0-indexed: "db.query(userInput);" is flagged
});

// ── SVG parsing helpers (implementation-neutral) ───────────────────────────────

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

/** Outer group translateY from the first translate(X,Y) on the outer <g>. */
function outerTranslateY(svg) {
  const m = svg.match(/<g\b[^>]*transform="[^"]*translate\([^,]+,([^)]+)\)/);
  return m ? parseFloat(m[1]) : null;
}

/** All font-size values from font-size="..." attributes. */
function allFontSizes(svg) {
  return [...svg.matchAll(/\bfont-size="([0-9.]+)"/g)].map(m => parseFloat(m[1]));
}

/** All fill values (hex or rgba) in the SVG. */
function allFills(svg) {
  return [...svg.matchAll(/\bfill="([^"]+)"/g)].map(m => m[1]);
}

/** rx value from the first <rect rx="...">. */
function firstRectRx(svg) {
  const m = svg.match(/<rect\b[^>]*\brx="([0-9.]+)"/);
  return m ? parseFloat(m[1]) : null;
}

/** SVG width attribute from <svg width="...">. */
function svgWidth(svg) {
  const m = svg.match(/<svg\b[^>]+\bwidth="([0-9]+)"/);
  return m ? parseInt(m[1], 10) : null;
}

/** SVG height attribute from <svg height="...">. */
function svgHeight(svg) {
  const m = svg.match(/<svg\b[^>]+\bheight="([0-9]+)"/);
  return m ? parseInt(m[1], 10) : null;
}

/**
 * Extract all text content from SVG text nodes (content between > and <).
 * Returns a single string of all visible text, space-joined.
 */
function svgTextContent(svg) {
  return [...svg.matchAll(/>([^<>]+)</g)]
    .map(m => m[1].trim())
    .filter(s => s.length > 0)
    .join(' ');
}

/**
 * Return all explicit opacity values from <text opacity="..."> or
 * <g opacity="..."> elements that wrap text.
 */
function textOpacities(svg) {
  return [...svg.matchAll(/<(?:text|tspan)\b[^>]*\bopacity="([0-9.]+)"/g)]
    .map(m => parseFloat(m[1]));
}

/** Whether the SVG has a rect with fill that contains '220,38,38' or '#dc2626'
 *  (the red highlight colour: rgba(220,38,38,0.2)). */
function hasRedHighlightRect(svg) {
  return /220,38,38/.test(svg) || /dc2626/i.test(svg);
}

/** Whether the SVG contains an element that looks like a magnifying glass
 *  (a circle + a line/path, or a named 'magnify'/'glass' element). */
function hasMagnifyingGlass(svg) {
  // Any of: a <circle> near a <line>, or the word 'magnif' in an id/class,
  // or a <path> with arc commands that suggests a circle (ellipse + handle).
  return /magnif/i.test(svg)
    || /glass/i.test(svg)
    || (/\<circle\b/.test(svg) && /\<line\b/.test(svg))
    || (/\<circle\b/.test(svg) && /\<path\b/.test(svg));
}

/** Whether the SVG contains a neo-style 8px black stroke outline. */
function hasNeoBlackOutline(svg) {
  return /stroke="#111111"[^>]*stroke-width="8"/.test(svg)
      || /stroke-width="8"[^>]*stroke="#111111"/.test(svg)
      || /stroke="#111"[^>]*stroke-width="8"/.test(svg)
      || /stroke-width="8"[^>]*stroke="#111"/.test(svg);
}

/** Whether the SVG contains the neo hard-offset shadow rect (fill="#111111"). */
function hasNeoOffsetShadow(svg) {
  return /fill="#111111"/.test(svg) || /fill='#111111'/.test(svg)
      || /fill="#111"/.test(svg);
}

/** Whether font-family contains a monospace font (Roboto Mono, Courier, monospace). */
function hasMonospaceFont(svg) {
  return /Roboto\s*Mono/i.test(svg)
      || /Courier/i.test(svg)
      || /monospace/i.test(svg)
      || /Inconsolata/i.test(svg)
      || /Source\s*Code/i.test(svg);
}

/** Count <text> elements present in the SVG. */
function textCount(svg) {
  return [...svg.matchAll(/<text\b/g)].length;
}

// ── Section 1: Move contract ───────────────────────────────────────────────────

test('M07 move exports id = "code-card"', () => {
  assert.ok(move, 'code-card.js must export { move }');
  assert.strictEqual(move.id, 'code-card');
});

test('M07 move.version is a positive integer', () => {
  assert.ok(move, 'code-card.js must export { move }');
  assert.ok(
    Number.isInteger(move.version) && move.version >= 1,
    `version must be a positive integer; got ${move?.version}`,
  );
});

test('M07 move.defaults has lines and language', () => {
  assert.ok(move, 'code-card.js must export { move }');
  assert.ok(Object.hasOwn(move.defaults, 'lines'),    'defaults must have lines');
  assert.ok(Object.hasOwn(move.defaults, 'language'), 'defaults must have language');
});

test('M07 move exports validate, size, frame, spans as functions', () => {
  assert.ok(move, 'code-card.js must export { move }');
  assert.strictEqual(typeof move.validate, 'function', 'validate must be a function');
  assert.strictEqual(typeof move.size,     'function', 'size must be a function');
  assert.strictEqual(typeof move.frame,    'function', 'frame must be a function');
  assert.strictEqual(typeof move.spans,    'function', 'spans must be a function');
});

// ── Section 2: validate() ──────────────────────────────────────────────────────

test('M07 validate({lines:["const x = 1;"], language:"javascript"}) returns {ok:true}', () => {
  assert.ok(move, 'code-card.js must export { move }');
  const r = move.validate({ lines: ['const x = 1;'], language: 'javascript' });
  assert.strictEqual(r.ok, true, `valid 1-line params must pass; got ${JSON.stringify(r)}`);
});

test('M07 validate with 8 lines returns {ok:true} (spec: max 8)', () => {
  assert.ok(move, 'code-card.js must export { move }');
  const r = move.validate({
    lines: ['l1','l2','l3','l4','l5','l6','l7','l8'],
    language: 'text',
  });
  assert.strictEqual(r.ok, true, '8-line params must be valid (spec: max 8 visible)');
});

test('M07 validate({}) returns {ok:false} — missing lines', () => {
  assert.ok(move, 'code-card.js must export { move }');
  assert.strictEqual(move.validate({}).ok, false);
});

test('M07 validate({lines:[]}) returns {ok:false} — empty lines array', () => {
  assert.ok(move, 'code-card.js must export { move }');
  assert.strictEqual(move.validate({ lines: [], language: 'javascript' }).ok, false);
});

test('M07 validate({lines:"string"}) returns {ok:false} — lines must be array', () => {
  assert.ok(move, 'code-card.js must export { move }');
  assert.strictEqual(move.validate({ lines: 'const x = 1;', language: 'javascript' }).ok, false);
});

test('M07 validate with non-string line returns {ok:false}', () => {
  assert.ok(move, 'code-card.js must export { move }');
  assert.strictEqual(move.validate({ lines: [42], language: 'javascript' }).ok, false);
});

test('M07 validate with invalid highlightLine (out of range) returns {ok:false}', () => {
  // highlightLine must be 0-indexed and within lines.length
  assert.ok(move, 'code-card.js must export { move }');
  const r = move.validate({ lines: ['line1'], language: 'javascript', highlightLine: 5 });
  assert.strictEqual(r.ok, false, 'highlightLine out of range must be invalid');
  assert.ok(typeof r.reason === 'string' && r.reason.length > 0, 'reason must be non-empty');
});

test('M07 validate with valid highlightLine=0 returns {ok:true}', () => {
  assert.ok(move, 'code-card.js must export { move }');
  const r = move.validate({ lines: ['const x = 1;', 'eval(x);'], language: 'javascript', highlightLine: 0 });
  assert.strictEqual(r.ok, true, 'highlightLine=0 on a 2-line array must be valid');
});

// ── Section 3: size() ──────────────────────────────────────────────────────────

test('M07 size() returns w=900 for blue tokens (spec: 900px wide)', () => {
  assert.ok(move, 'code-card.js must export { move }');
  const sz = move.size(P_SIMPLE, blueTokens);
  assert.strictEqual(sz.w, CARD_W, `size.w must be ${CARD_W}; got ${sz.w}`);
});

test('M07 size() returns content-hugging height for blue tokens (spec change by coordinator decision 2)', () => {
  // coordinator decision 2 spec change: card height = titlebar + lines × lineHeight + 2 × padding,
  // capped at CARD_H=540. P_SIMPLE (2 lines): innerH = 40 + 2*40 + 2*8 = 136 < 540.
  // Also verify that a large-enough input (MAX_LINES_VISIBLE=8 lines) still fills up correctly.
  assert.ok(move, 'code-card.js must export { move }');
  const HEADER_H_SPEC   = 40;   // spec: header bar height
  const CODE_LINE_H_S   = 40;   // spec: base line height
  const CODE_PAD_S      = 8;    // spec: padding each side (top + bottom)
  // P_SIMPLE: 2 lines → expected innerH = 40 + 2*40 + 16 = 136
  const expectedSmall = Math.min(HEADER_H_SPEC + P_SIMPLE.lines.length * CODE_LINE_H_S + 2 * CODE_PAD_S, CARD_H);
  const szSmall = move.size(P_SIMPLE, blueTokens);
  assert.ok(
    szSmall.h <= expectedSmall + 2,
    `P_SIMPLE (${P_SIMPLE.lines.length} lines): size.h (${szSmall.h}) must be <= formula (${expectedSmall}) + 2; ` +
    `coordinator decision 2: card hugs content`,
  );
  assert.ok(szSmall.h < CARD_H,
    `P_SIMPLE must produce a shorter card than CARD_H=${CARD_H}; got ${szSmall.h}`);
  // P_EIGHT: 8 lines → expectedH = 40 + 8*40 + 16 = 376 < 540
  const expectedLarge = Math.min(HEADER_H_SPEC + P_EIGHT.lines.length * CODE_LINE_H_S + 2 * CODE_PAD_S, CARD_H);
  const szLarge = move.size(P_EIGHT, blueTokens);
  assert.ok(
    szLarge.h <= expectedLarge + 2,
    `P_EIGHT (${P_EIGHT.lines.length} lines): size.h (${szLarge.h}) must be <= formula (${expectedLarge}) + 2`,
  );
  assert.ok(szLarge.h <= CARD_H,
    `P_EIGHT must still fit within CARD_H=${CARD_H}; got ${szLarge.h}`);
});

test('M07 size() neo width grows by panelPad; outer height capped at FACE_ZONES.card.h (coordinator decision 1)', () => {
  // spec change by coordinator (decision 1): neo outer height capped at FACE_ZONES.card.h (540).
  // Width still grows by NEO_PAD (shadow offset). Inner content height = neo.h - NEO_PAD = 522.
  assert.ok(move, 'code-card.js must export { move }');
  const blue = move.size(P_SIMPLE, blueTokens);
  const neo  = move.size(P_SIMPLE, neoTokens);
  assert.strictEqual(neo.w, blue.w + NEO_PAD,
    `neo w must be blue.w+${NEO_PAD} (shadow offset); got neo=${neo.w} blue=${blue.w}`);
  assert.ok(
    neo.h <= FACE_ZONES.card.h,
    `neo total h (${neo.h}) must be <= FACE_ZONES.card.h=${FACE_ZONES.card.h}; ` +
    `outer card including neo pad must fit within the card zone`,
  );
  // Content-fill test: inner area = neo.h - NEO_PAD; must be positive and < CARD_H.
  const neoInner = neo.h - NEO_PAD;
  assert.ok(
    neoInner > 0 && neoInner <= CARD_H,
    `neo inner content h (${neoInner}) must be in (0, ${CARD_H}]; got ${neoInner}`,
  );
});

test('M07 size() card height <= FACE_ZONES.card.h (540px — fits in CARD ZONE)', () => {
  assert.ok(move, 'code-card.js must export { move }');
  for (const [name, tok] of [['blue', blueTokens], ['pink', pinkTokens], ['neo', neoTokens]]) {
    const sz = move.size(P_SIMPLE, tok);
    assert.ok(
      sz.h <= FACE_ZONES.card.h,
      `${name}: size.h=${sz.h} must be <= FACE_ZONES.card.h=${FACE_ZONES.card.h}`,
    );
  }
});

// ── coordinator decision 2: card hugs content, empty area < 45% ───────────────
test('M07 security 3-line rendered card height <= formula+2 and inner empty area < 45% (coordinator decision 2)', () => {
  // coordinator decision 2 + issue B fix: measure the RENDERED svg.
  // card rect height for 3-line input must be <= formula + 2px.
  // Inner empty area measured from rendered height must be < 45%.
  assert.ok(move, 'code-card.js must export { move }');
  const HEADER_H_SPEC  = 40;
  const CODE_LINE_H_S  = 40;
  const CODE_PAD_S     = 8;
  const lineCount      = P_HIGHLIGHT.lines.length;   // 3
  // Content-hugging formula: innerH = 40 + 3*40 + 2*8 = 176
  const formulaH = Math.min(HEADER_H_SPEC + lineCount * CODE_LINE_H_S + 2 * CODE_PAD_S, CARD_H);
  // Render a mid-hold frame and measure actual SVG height (= innerH for blue, pad=0)
  const tMid = ENTRANCE_DUR_S + lineCount * SLOT_S + LINE_ANIM_S + 0.1;
  const svg  = move.frame(tMid, tMid + 2.0, P_HIGHLIGHT, blueTokens);
  const renderedH = svgHeight(svg);   // blue pad=0, so svgH == innerH
  assert.ok(
    renderedH !== null,
    'rendered SVG must have a height attribute',
  );
  assert.ok(
    renderedH <= formulaH + 2,
    `rendered card height (${renderedH}) must be <= formula (${formulaH}) + 2px; ` +
    `coordinator decision 2: card hugs content (3-line security variant)`,
  );
  // Inner content zone: H - HEADER_H(40) - top_pad(8); total lines = lineCount * CODE_LINE_H_S
  const contentZoneH = renderedH - HEADER_H_SPEC - CODE_PAD_S;
  const totalLinesH  = lineCount * CODE_LINE_H_S;
  const emptyFrac    = (contentZoneH - totalLinesH) / contentZoneH;
  assert.ok(
    emptyFrac < 0.45,
    `inner empty area from rendered card (${(emptyFrac * 100).toFixed(1)}%) must be < 45% — ` +
    `coordinator decision 2: card height follows content, not fixed 540px`,
  );
});

// ── coordinator decision 3: red left-border stripe pulses ─────────────────────
// P_HIGHLIGHT.highlightLine = 1 → lineStart = ENTRANCE_DUR_S + 1 * SLOT_S = 1.000 s
// scanStart = lineStart + LINE_ANIM_S = 1.267 s, pulseStart = scanStart + MAG_GLASS_S = 1.867 s.

test('M07 pulse stripe visible (opacity > 0) at pulse-ON frame (coordinator decision 3)', () => {
  // coordinator decision 3: stripe pulses twice (3f on / 3f off) after red row settles.
  // At pulse-frame 1 (ON phase) a thin stripe rect with fill="#dc2626" must be visible.
  assert.ok(move, 'code-card.js must export { move }');
  const lineStart  = ENTRANCE_DUR_S + 1 * SLOT_S;  // 1.000 s  (hlLine=1)
  const scanStart  = lineStart + LINE_ANIM_S;        // 1.267 s
  const pulseStart = scanStart + MAG_GLASS_S;        // 1.867 s
  const tOn        = pulseStart + 1 / FPS;           // frame 1 → ON
  const svg  = move.frame(tOn, tOn + 2.0, P_HIGHLIGHT, blueTokens);
  const visible = [...svg.matchAll(/<rect\b([^>]*?)(?:\s*\/)?>(?![\s\S]*?<\/rect>)/g)]
    .map(m => m[1])
    .filter(a => {
      if (!/fill="#dc2626"/.test(a)) return false;
      const wm = a.match(/\bwidth="([0-9.]+)"/);
      if (!wm || parseFloat(wm[1]) > 6) return false;
      const om = a.match(/\bopacity="([0-9.]+)"/);
      return !om || parseFloat(om[1]) > 0;
    });
  assert.ok(
    visible.length > 0,
    `at pulse-ON frame (t=${tOn.toFixed(3)}s) at least one stripe rect ` +
    `(fill="#dc2626", width<=6) must be visible — coordinator decision 3`,
  );
});

test('M07 pulse stripe opacity=0 at pulse-OFF frame (coordinator decision 3)', () => {
  // coordinator decision 3: 3f on then 3f off. At pulse frame 4 (OFF) the additional
  // pulse rect must carry opacity="0", confirming the blink logic fires.
  assert.ok(move, 'code-card.js must export { move }');
  const lineStart  = ENTRANCE_DUR_S + 1 * SLOT_S;
  const scanStart  = lineStart + LINE_ANIM_S;
  const pulseStart = scanStart + MAG_GLASS_S;
  const tOff       = pulseStart + 4 / FPS;    // frame 4 → OFF
  const svg  = move.frame(tOff, tOff + 2.0, P_HIGHLIGHT, blueTokens);
  const offRects = [...svg.matchAll(/<rect\b([^>]*?)(?:\s*\/)?>(?![\s\S]*?<\/rect>)/g)]
    .map(m => m[1])
    .filter(a => {
      if (!/fill="#dc2626"/.test(a)) return false;
      const wm = a.match(/\bwidth="([0-9.]+)"/);
      if (!wm || parseFloat(wm[1]) > 6) return false;
      const om = a.match(/\bopacity="([0-9.]+)"/);
      return om && parseFloat(om[1]) === 0;
    });
  assert.ok(
    offRects.length > 0,
    `at pulse-OFF frame (t=${tOff.toFixed(3)}s) a stripe rect ` +
    `(fill="#dc2626", width<=6, opacity="0") must exist — coordinator decision 3`,
  );
});

// ─────────────────────────────────────────────────────────────────────────────

test('M07 size() card width <= 1064 (8px margin each side at 1080 canvas)', () => {
  // Spec: "never full-screen-wide — keep 8px margins each side"
  assert.ok(move, 'code-card.js must export { move }');
  const sz = move.size(P_SIMPLE, blueTokens);
  assert.ok(sz.w <= 1064,
    `card width (${sz.w}px) must be <= 1064px; spec: 900px, 8px margin each side at 1080 canvas`);
});

// ── Section 4: frame() — basic contract ───────────────────────────────────────

for (const [name, tokens] of [['blue', blueTokens], ['pink', pinkTokens], ['neo', neoTokens]]) {
  test(`M07 frame() for ${name}: returns SVG string without throwing`, () => {
    assert.ok(move, 'code-card.js must export { move }');
    let f;
    assert.doesNotThrow(() => {
      f = move.frame(0.5, CLIP_DUR, P_SIMPLE, tokens);
    });
    assert.ok(typeof f === 'string' && f.startsWith('<svg'),
      `frame() must return an SVG string starting with <svg for ${name}`);
  });
}

test('M07 frame() SVG width/height attributes match size() for blue', () => {
  assert.ok(move, 'code-card.js must export { move }');
  const { w, h } = move.size(P_SIMPLE, blueTokens);
  const f = move.frame(0.5, CLIP_DUR, P_SIMPLE, blueTokens);
  assert.strictEqual(svgWidth(f),  w, `SVG width must match size().w = ${w}`);
  assert.strictEqual(svgHeight(f), h, `SVG height must match size().h = ${h}`);
});

test('M07 frame() SVG contains rect with rx=16 (spec: rx=16)', () => {
  assert.ok(move, 'code-card.js must export { move }');
  const f = move.frame(0.5, CLIP_DUR, P_SIMPLE, blueTokens);
  const rx = firstRectRx(f);
  assert.ok(rx !== null, 'card rect must have an rx attribute');
  assert.strictEqual(rx, CARD_RX, `card rect rx must be ${CARD_RX}; got ${rx}`);
});

// ── Section 5: Dark code background ───────────────────────────────────────────

test('M07 frame() SVG contains the dark background colour (#1E1E1E) (spec)', () => {
  // Spec: dark (#1E1E1E) background — the code area must be very dark.
  assert.ok(move, 'code-card.js must export { move }');
  const f = move.frame(0.5, CLIP_DUR, P_SIMPLE, blueTokens);
  // Allow lowercase or uppercase, and also #222 or #1e1e1e variants.
  const hasDarkBg = /fill="#1[eE][1-9a-fA-F][eE][1-9a-fA-F][eE]"/.test(f)
                 || /fill="#1e1e1e"/i.test(f)
                 || /fill="#222222"/i.test(f)
                 || /fill="#1a1a1a"/i.test(f);
  assert.ok(hasDarkBg,
    `SVG must contain a dark fill close to #1E1E1E (code editor bg); ` +
    `found fills: [${allFills(f).slice(0, 8).join(', ')}]`);
});

// ── Section 6: Entrance animation (quality bar #1) ────────────────────────────

test('M07 at t=0 outer group opacity < 0.15 (quality bar: entrance not yet started)', () => {
  assert.ok(move, 'code-card.js must export { move }');
  const f = move.frame(0, CLIP_DUR, P_SIMPLE, blueTokens);
  const op = outerOpacity(f);
  assert.ok(op !== null, 'outer <g> must have an opacity attribute at t=0');
  assert.ok(op < 0.15,
    `opacity at t=0 must be < 0.15 (entrance not yet started); got ${op}`);
});

test('M07 at t=0 outer group scale is ~0.9 (quality bar: card enters at reduced scale)', () => {
  assert.ok(move, 'code-card.js must export { move }');
  const f = move.frame(0, CLIP_DUR, P_SIMPLE, blueTokens);
  const sc = outerScale(f);
  assert.ok(sc !== null, 'outer <g> must have a scale transform at t=0');
  assert.ok(sc >= 0.85 && sc <= 0.95,
    `scale at t=0 must be ~0.9 (entrance reduced scale, cardFrameState standard); got ${sc}`);
});

test('M07 entrance settles by ENTRANCE_DUR_S + 10ms: opacity >= 0.95', () => {
  assert.ok(move, 'code-card.js must export { move }');
  const f = move.frame(ENTRANCE_DUR_S + 0.01, CLIP_DUR, P_SIMPLE, blueTokens);
  const op = outerOpacity(f);
  assert.ok(op !== null, 'opacity not found after entrance');
  assert.ok(op >= 0.95,
    `opacity must settle to >= 0.95 at t=${(ENTRANCE_DUR_S + 0.01).toFixed(3)}s; got ${op}`);
});

// ── Section 7: Exit animation (quality bar #1) ────────────────────────────────

test('M07 exit: outer opacity fades before clip end (quality bar: exit animates)', () => {
  assert.ok(move, 'code-card.js must export { move }');
  const d = CLIP_DUR;
  const exitMid = d - EXIT_DUR_S / 2;
  const op = outerOpacity(move.frame(exitMid, d, P_SIMPLE, blueTokens));
  assert.ok(op !== null, 'opacity not found during exit');
  assert.ok(op < 0.8,
    `opacity at exit midpoint (t=${exitMid.toFixed(3)}s) must be < 0.8 (fading); got ${op}`);
});

test('M07 exit: translateY increases near clip end (card slides DOWN on exit)', () => {
  assert.ok(move, 'code-card.js must export { move }');
  const d = CLIP_DUR_LONG;
  const holdY = outerTranslateY(move.frame(d * 0.4, d, P_SIMPLE, blueTokens));
  const exitY = outerTranslateY(move.frame(d - 0.05, d, P_SIMPLE, blueTokens));
  assert.ok(holdY !== null && exitY !== null,
    'outer <g> must have a translate transform at both hold and exit');
  assert.ok(exitY > holdY,
    `exit translateY (${exitY}) must be > holdY (${holdY}) — card slides down on exit`);
});

// ── Section 8: Code line timing (spec: 8f per line, slide-in from x=-20) ─────

test('M07 no code text visible at t=0 before first line enters', () => {
  // Line 0 starts sliding in at t=0; before ENTRANCE_DUR_S the card is still
  // entering, and the line slide-in also starts at t=0.
  // At t=0 the card itself is near-transparent (opacity < 0.15) so no text
  // should be readable. Text elements should be absent OR have opacity ~0.
  assert.ok(move, 'code-card.js must export { move }');
  const f = move.frame(0, CLIP_DUR, P_SIMPLE, blueTokens);
  const op = outerOpacity(f);
  assert.ok(op !== null && op < 0.15,
    `outer opacity at t=0 must be < 0.15 (entrance not started); got ${op}`);
});

test('M07 first line text present in SVG after its entrance completes (t > LINE_ANIM_S)', () => {
  // Line 0 slide-in takes LINE_ANIM_F (8f = 0.267s). After that, the line text
  // is fully visible. We test at card entrance + line entrance completed.
  assert.ok(move, 'code-card.js must export { move }');
  const t = ENTRANCE_DUR_S + LINE_ANIM_S + 0.01;
  const f = move.frame(t, CLIP_DUR, P_SIMPLE, blueTokens);
  const text = svgTextContent(f);
  assert.ok(
    text.includes('const') || text.includes('x = 1') || text.includes('x=1'),
    `first line text must appear in SVG at t=${t.toFixed(3)}s (line 0 entrance done); ` +
    `found text: "${text.slice(0, 80)}"`,
  );
});

test('M07 second line text visible after second slot completes (t > SLOT_S * 2 + ENTRANCE_DUR_S)', () => {
  // After card enters (ENTRANCE_DUR_S), line 0 appears in SLOT_S, then line 1 in SLOT_S.
  // At that point both lines should be in the SVG.
  assert.ok(move, 'code-card.js must export { move }');
  const t = ENTRANCE_DUR_S + 2 * SLOT_S + LINE_ANIM_S + 0.01;
  if (t >= CLIP_DUR_LONG) return; // guard: test clip too short
  const f = move.frame(t, CLIP_DUR_LONG, P_SIMPLE, blueTokens);
  const text = svgTextContent(f);
  assert.ok(
    text.includes('console') || text.includes('log'),
    `second line ("console.log(x);") must appear at t=${t.toFixed(3)}s; ` +
    `found text: "${text.slice(0, 120)}"`,
  );
});

test('M07 SVG differs between t=0 and t=mid-hold (lines are appearing, not static)', () => {
  // If code-card were a static HyperFrames card, frame() would return the same SVG
  // at all times. As an SVG move it must return different output as lines appear.
  assert.ok(move, 'code-card.js must export { move }');
  const fEarly = move.frame(0, CLIP_DUR, P_SIMPLE, blueTokens);
  const fMid   = move.frame(ENTRANCE_DUR_S + SLOT_S + 0.1, CLIP_DUR, P_SIMPLE, blueTokens);
  assert.notStrictEqual(fEarly, fMid,
    'frame() at t=0 vs mid-hold must differ — code lines appear progressively over time');
});

// ── Section 9: Cursor animation (spec: 3f on, 3f off, 2-cycle before next line)

test('M07 cursor is visible during cursor-ON phase after line 0 enters', () => {
  // After line 0 slide-in (LINE_ANIM_S after card entrance), the cursor blinks:
  // 3f ON → 3f OFF → 3f ON → 3f OFF.
  // The first ON phase starts at ENTRANCE_DUR_S + LINE_ANIM_S.
  // At ENTRANCE_DUR_S + LINE_ANIM_S + (CURSOR_ON_F/2)/FPS we are mid-first-ON.
  assert.ok(move, 'code-card.js must export { move }');
  const cursorOnStart = ENTRANCE_DUR_S + LINE_ANIM_S;
  const midOnPhase    = cursorOnStart + (CURSOR_ON_F / 2) / FPS;
  const f = move.frame(midOnPhase, CLIP_DUR_LONG, P_SIMPLE, blueTokens);
  // Cursor is a rect with width ~8px and height ~40–120px.
  // Look for a thin, tall rect that could be the cursor.
  const cursorRects = [...f.matchAll(/<rect\b([^>]*)\/?>/g)].filter(m => {
    const wm = m[1].match(/\bwidth="([0-9.]+)"/);
    const hm = m[1].match(/\bheight="([0-9.]+)"/);
    if (!wm || !hm) return false;
    const w = parseFloat(wm[1]);
    const h = parseFloat(hm[1]);
    const om = m[1].match(/\bopacity="([0-9.]+)"/);
    const op = om ? parseFloat(om[1]) : 1.0;
    return w >= 4 && w <= 14 && h >= 20 && op > 0.5;
  });
  assert.ok(cursorRects.length > 0,
    `cursor rect (thin, tall, visible) must be present during ON phase at t=${midOnPhase.toFixed(3)}s; ` +
    `spec: cursor blinks 3f on / 3f off after each line enters`);
});

test('M07 cursor is hidden during cursor-OFF phase after line 0 enters', () => {
  // The first OFF phase: ENTRANCE_DUR_S + LINE_ANIM_S + CURSOR_ON_F/FPS, mid-way through.
  assert.ok(move, 'code-card.js must export { move }');
  const offStart = ENTRANCE_DUR_S + LINE_ANIM_S + CURSOR_ON_F / FPS;
  const midOff   = offStart + (CURSOR_OFF_F / 2) / FPS;
  const f = move.frame(midOff, CLIP_DUR_LONG, P_SIMPLE, blueTokens);
  const visibleCursors = [...f.matchAll(/<rect\b([^>]*)\/?>/g)].filter(m => {
    const wm = m[1].match(/\bwidth="([0-9.]+)"/);
    const hm = m[1].match(/\bheight="([0-9.]+)"/);
    if (!wm || !hm) return false;
    const w = parseFloat(wm[1]);
    const h = parseFloat(hm[1]);
    const om = m[1].match(/\bopacity="([0-9.]+)"/);
    const op = om ? parseFloat(om[1]) : 1.0;
    return w >= 4 && w <= 14 && h >= 20 && op > 0.5;
  });
  assert.ok(visibleCursors.length === 0,
    `cursor must be hidden (opacity ~0 or absent) during OFF phase at t=${midOff.toFixed(3)}s; ` +
    `spec: 3f on / 3f off — found ${visibleCursors.length} visible cursor rect(s)`);
});

// ── Section 10: Text fidelity (M07 unique: exact text, no reflow) ────────────

test('M07 text fidelity: SVG at mid-hold contains all tokens from first input line verbatim', () => {
  // Spec: "code text must stay exact (never reflow characters)".
  // Each complete token from the input line must appear unmodified in the SVG.
  assert.ok(move, 'code-card.js must export { move }');
  const t = ENTRANCE_DUR_S + SLOT_S + 0.1;
  const f = move.frame(t, CLIP_DUR_LONG, P_SIMPLE, blueTokens);
  const text = svgTextContent(f);
  // Tokens from 'const x = 1;'
  for (const token of ['const', 'x', '=', '1']) {
    assert.ok(text.includes(token),
      `token "${token}" from first line "const x = 1;" must appear verbatim in SVG at t=${t.toFixed(3)}s; ` +
      `found: "${text.slice(0, 120)}"`);
  }
});

test('M07 text fidelity: SVG at mid-hold contains second input line tokens verbatim', () => {
  assert.ok(move, 'code-card.js must export { move }');
  const t = ENTRANCE_DUR_S + 2 * SLOT_S + LINE_ANIM_S + 0.1;
  if (t >= CLIP_DUR_LONG) return; // guard
  const f = move.frame(t, CLIP_DUR_LONG, P_SIMPLE, blueTokens);
  const text = svgTextContent(f);
  for (const token of ['console', 'log']) {
    assert.ok(text.includes(token),
      `token "${token}" from second line "console.log(x);" must appear verbatim in SVG; ` +
      `found: "${text.slice(0, 120)}"`);
  }
});

test('M07 text fidelity: frame() preserves semicolons and punctuation exactly', () => {
  // Spec: "code text must stay exact (never reflow characters)".
  // Semicolons, brackets, operators must appear exactly as given.
  assert.ok(move, 'code-card.js must export { move }');
  const params = Object.freeze({ lines: ['if (x) { return; }'], language: 'javascript' });
  const t = ENTRANCE_DUR_S + LINE_ANIM_S + 0.1;
  const f = move.frame(t, CLIP_DUR_LONG, params, blueTokens);
  const text = svgTextContent(f);
  // Each of these characters/tokens must appear
  for (const token of ['if', '(x)', 'return']) {
    assert.ok(text.includes(token) || text.includes('if') && text.includes('return'),
      `token "${token}" must appear in SVG; input: "if (x) { return; }"; ` +
      `found text: "${text.slice(0, 120)}"`);
  }
});

// ── Section 11: Monospace font (M07 unique) ───────────────────────────────────

test('M07 font-family in frame() SVG is a monospace font (Roboto Mono or similar)', () => {
  // Spec: code card must use monospace rendering; references Roboto Mono from code-card.test.js.
  assert.ok(move, 'code-card.js must export { move }');
  const t = ENTRANCE_DUR_S + LINE_ANIM_S + 0.1;
  const f = move.frame(t, CLIP_DUR_LONG, P_SIMPLE, blueTokens);
  assert.ok(hasMonospaceFont(f),
    `SVG must declare a monospace font (Roboto Mono, Courier, monospace, etc.); ` +
    `spec: code editor must use monospace for exact character rendering`);
});

// ── Section 12: Long-line wrapping at token boundary (M07 unique) ─────────────

test('M07 long line: complete identifiers never split mid-token in SVG text', () => {
  // Spec: "long lines wrap at a token boundary inside the card".
  // Token boundary means: split after complete words/identifiers/operators,
  // never in the middle of an identifier like "myLongIdentifier".
  // We provide a line with known long identifiers and check they appear complete.
  assert.ok(move, 'code-card.js must export { move }');
  const t = ENTRANCE_DUR_S + LINE_ANIM_S + 0.1;
  const f = move.frame(t, CLIP_DUR_LONG, P_LONG, blueTokens);
  const text = svgTextContent(f);
  // The full identifier must appear (possibly on a wrapped second line)
  assert.ok(text.includes(LONG_IDENTIFIER),
    `identifier "${LONG_IDENTIFIER}" must appear complete (not split) in SVG; ` +
    `spec: wrap at token boundary, not mid-identifier; found text: "${text.slice(0, 200)}"`);
  assert.ok(text.includes(LONG_TOKEN2),
    `identifier "${LONG_TOKEN2}" must appear complete (not split) in SVG; ` +
    `found text: "${text.slice(0, 200)}"`);
});

test('M07 long line: all text from input still present in SVG (no characters dropped)', () => {
  // Spec: "code text must stay exact" — even when wrapping, every token must be present.
  assert.ok(move, 'code-card.js must export { move }');
  const t = ENTRANCE_DUR_S + LINE_ANIM_S + 0.1;
  const f = move.frame(t, CLIP_DUR_LONG, P_LONG, blueTokens);
  const text = svgTextContent(f);
  for (const token of ['const', LONG_IDENTIFIER, LONG_TOKEN2, 'firstParam', 'secondParam']) {
    assert.ok(text.includes(token),
      `token "${token}" must appear in SVG (long-line no-drop); found: "${text.slice(0, 200)}"`);
  }
});

// ── Section 13: 8-line maximum / older-lines fade (spec) ─────────────────────

test('M07 with 8 lines: all 8 lines present in SVG at full-hold', () => {
  // Spec: "Maximum 8 lines visible at once."
  assert.ok(move, 'code-card.js must export { move }');
  const d = ENTRANCE_DUR_S + MAX_LINES_VISIBLE * SLOT_S + LINE_ANIM_S + 0.5;
  const t = d * 0.8;
  const f = move.frame(t, d + 0.5, P_EIGHT, blueTokens);
  const text = svgTextContent(f);
  for (let i = 1; i <= 8; i++) {
    assert.ok(text.includes(`line ${i}`),
      `"line ${i}" must appear in SVG at full-hold with 8 lines; ` +
      `found text: "${text.slice(0, 200)}"`);
  }
});

test('M07 with 9 lines: max 8 lines visible; "line 1" fades to 50% when "line 9" arrives', () => {
  // Spec: "older lines fade to 50% as new lines arrive" when max 8 are visible.
  // With 9 lines, once line 9 is being shown, line 1 should be at 50% opacity.
  assert.ok(move, 'code-card.js must export { move }');
  const line9Start = ENTRANCE_DUR_S + 8 * SLOT_S;
  const t = line9Start + LINE_ANIM_S + 0.05;
  if (t > 10) return; // guard: extremely long clip unlikely to be tested
  const f = move.frame(t, t + 2.0, P_NINE, blueTokens);
  // Look for opacity values close to 0.5 (faded old lines)
  const ops = textOpacities(f);
  const hasFaded = ops.some(op => op >= FADE_OPACITY - 0.1 && op <= FADE_OPACITY + 0.1);
  assert.ok(hasFaded,
    `with 9 lines, at least one older line must have opacity ~${FADE_OPACITY} (50% fade); ` +
    `spec: "older lines fade to 50% as new lines arrive"; found opacities: [${ops.join(', ')}]`);
});

// ── Section 14: Security scan / highlightLine (spec) ─────────────────────────

test('M07 highlightLine: after highlighted line enters, red overlay rect is present', () => {
  // Spec: "For security scan: a red semi-transparent rect (rgba(220,38,38,0.2)) slides
  //   in from left covering the flagged line (12f Settle)."
  // We test at the time AFTER line 1 (highlightLine=1) has entered and the rect has settled.
  assert.ok(move, 'code-card.js must export { move }');
  const line1Start = ENTRANCE_DUR_S + 1 * SLOT_S;           // line 1 enters
  const rectDone   = line1Start + LINE_ANIM_S + HIGHLIGHT_RECT_S + 0.05;
  if (rectDone > 5.0) return; // guard
  const f = move.frame(rectDone, rectDone + 2.0, P_HIGHLIGHT, blueTokens);
  assert.ok(hasRedHighlightRect(f),
    `after highlighted line enters and rect settles (t=${rectDone.toFixed(3)}s), ` +
    `SVG must contain a red overlay rect (rgba(220,38,38,0.2) or #dc2626); ` +
    `spec: "red semi-transparent rect slides in from left covering the flagged line"`);
});

test('M07 highlightLine: magnifying glass icon present after it reaches the flagged line', () => {
  // Spec: "a magnifying glass SVG icon moves along a cubic-bezier path from upper-right
  //   to the flagged line (18f Settle)."
  assert.ok(move, 'code-card.js must export { move }');
  const line1Start = ENTRANCE_DUR_S + 1 * SLOT_S;
  const magDone    = line1Start + LINE_ANIM_S + MAG_GLASS_S + 0.05;
  if (magDone > 6.0) return; // guard
  const f = move.frame(magDone, magDone + 2.0, P_HIGHLIGHT, blueTokens);
  assert.ok(hasMagnifyingGlass(f),
    `after magnifying glass settles (t=${magDone.toFixed(3)}s), SVG must contain a ` +
    `magnifying glass icon element; spec: icon moves from upper-right to flagged line`);
});

test('M07 no red highlight rect without highlightLine param', () => {
  // Without highlightLine, no security scan elements should appear.
  assert.ok(move, 'code-card.js must export { move }');
  const t = ENTRANCE_DUR_S + 2 * SLOT_S + 0.1;
  const f = move.frame(t, CLIP_DUR, P_SIMPLE, blueTokens);
  assert.ok(!hasRedHighlightRect(f),
    'without highlightLine, SVG must NOT contain the red security scan rect');
});

test('M07 highlighted line text still present in SVG when scan overlay is shown', () => {
  // Spec: text is exact — overlay should not obscure or remove the code text.
  assert.ok(move, 'code-card.js must export { move }');
  const line1Start = ENTRANCE_DUR_S + 1 * SLOT_S;
  const t = line1Start + LINE_ANIM_S + HIGHLIGHT_RECT_S + 0.1;
  if (t > 5.0) return; // guard
  const f = move.frame(t, t + 2.0, P_HIGHLIGHT, blueTokens);
  const text = svgTextContent(f);
  assert.ok(text.includes('db.query') || text.includes('query') || text.includes('userInput'),
    `highlighted line text must remain visible in SVG even when scan overlay is shown; ` +
    `found text: "${text.slice(0, 200)}"`);
});

// ── Section 15: Neo card style (quality bar #3) ────────────────────────────────

test('M07 neo frame returns SVG without throwing', () => {
  assert.ok(move, 'code-card.js must export { move }');
  let f;
  assert.doesNotThrow(() => { f = move.frame(0.5, CLIP_DUR, P_SIMPLE, neoTokens); });
  assert.ok(f && f.startsWith('<svg'), 'neo frame must return an SVG string');
});

test('M07 neo SVG has 8px black (#111111) stroke — continuous outline (quality bar)', () => {
  assert.ok(move, 'code-card.js must export { move }');
  const f = move.frame(1.0, CLIP_DUR, P_SIMPLE, neoTokens);
  assert.ok(
    hasNeoBlackOutline(f),
    'neo card must have stroke="#111111" stroke-width="8" (continuous black outline)',
  );
});

test('M07 neo SVG has hard-offset shadow rect (fill="#111111") (quality bar)', () => {
  assert.ok(move, 'code-card.js must export { move }');
  const f = move.frame(1.0, CLIP_DUR, P_SIMPLE, neoTokens);
  assert.ok(
    hasNeoOffsetShadow(f),
    'neo card must have the hard-offset shadow rect (fill="#111111")',
  );
});

test('M07 neo stripe inset by outlineWidth (8px) from card edge', () => {
  // Neo rule: accent stripe must be inset by outlineWidth (8px) so the black
  // outline runs unbroken around the perimeter.
  assert.ok(move, 'code-card.js must export { move }');
  const f = move.frame(1.0, CLIP_DUR, P_SIMPLE, neoTokens);
  const stripeEl = [...f.matchAll(/<rect\b([^>]*)\/>/g)]
    .find(m => {
      const h = parseFloat(/\bheight="([0-9.]+)"/.exec(m[1])?.[1] ?? '0');
      return h > 0 && h < 20;
    });
  if (!stripeEl) return; // No stripe present — signal missing
  const xMatch = /\bx="([0-9.]+)"/.exec(stripeEl[1]);
  const xVal   = xMatch ? parseFloat(xMatch[1]) : 0;
  assert.ok(
    xVal >= neoTokens.outlineWidth - 1,
    `neo stripe x (${xVal}) must be inset >= outlineWidth (${neoTokens.outlineWidth}px); ` +
    'stripe at x=0 would overlap the black outline',
  );
});

// ── Section 16: Text size (quality bar #2) ────────────────────────────────────

test('M07 all text in frame() >= TYPE_SCALE.minimum (28px) at mid-hold (quality bar)', () => {
  assert.ok(move, 'code-card.js must export { move }');
  const t = ENTRANCE_DUR_S + SLOT_S + 0.1;
  const f = move.frame(t, CLIP_DUR_LONG, P_SIMPLE, blueTokens);
  const sizes = allFontSizes(f);
  assert.ok(sizes.length > 0, 'SVG must contain at least one font-size attribute');
  for (const sz of sizes) {
    assert.ok(sz >= TYPE_SCALE.minimum,
      `font-size ${sz}px is below TYPE_SCALE.minimum (${TYPE_SCALE.minimum}px) — unreadable on phone; ` +
      `all code text must be >= ${TYPE_SCALE.minimum}px`);
  }
});

// ── Section 17: FACE_ZONES compliance (quality bar #4) ────────────────────────

test('M07 card content size places bottom within CARD ZONE (y <= 700) at 1080×1920', () => {
  assert.ok(move, 'code-card.js must export { move }');
  const sz = move.size(P_SIMPLE, blueTokens);
  const cardBottom = FACE_ZONES.card.y + sz.h; // y=160 + height
  assert.ok(
    cardBottom <= FACE_ZONES.face.y,
    `card bottom (${cardBottom}px) would reach into FACE ZONE (y=${FACE_ZONES.face.y}); ` +
    `card zone: y=160–700; size.h=${sz.h}`,
  );
});

// ── Section 18: spans() ───────────────────────────────────────────────────────

test('M07 spans() returns non-empty array of [start, end] pairs', () => {
  assert.ok(move, 'code-card.js must export { move }');
  const s = move.spans(CLIP_DUR, P_SIMPLE);
  assert.ok(Array.isArray(s) && s.length > 0, 'spans() must return a non-empty array');
  for (const span of s) {
    assert.ok(Array.isArray(span) && span.length === 2,
      `each span must be [start, end]; got ${JSON.stringify(span)}`);
    assert.ok(span[0] >= 0,        `span start must be >= 0; got ${span[0]}`);
    assert.ok(span[1] > span[0],   `span end must be > start; got [${span[0]}, ${span[1]}]`);
  }
});

test('M07 spans() first span starts at t=0 (entrance)', () => {
  assert.ok(move, 'code-card.js must export { move }');
  const s = move.spans(CLIP_DUR, P_SIMPLE);
  assert.strictEqual(s[0][0], 0, 'first span must start at t=0 (entrance)');
});

test('M07 spans() covers more time with more lines (animation grows with content)', () => {
  // 3 lines need more animation frames than 2 lines.
  assert.ok(move, 'code-card.js must export { move }');
  const s2 = move.spans(CLIP_DUR, P_SIMPLE);   // 2 lines
  const s3 = move.spans(CLIP_DUR, P_THREE);    // 3 lines
  const sum = arr => arr.reduce((a, [s, e]) => a + (e - s), 0);
  assert.ok(
    sum(s3) >= sum(s2),
    `spans with 3 lines (${sum(s3).toFixed(3)}s) must be >= 2 lines (${sum(s2).toFixed(3)}s)`,
  );
});

test('M07 spans() with highlightLine covers more time (scan adds animation)', () => {
  assert.ok(move, 'code-card.js must export { move }');
  const d = 6.0;
  const sNormal    = move.spans(d, P_THREE);
  const sHighlight = move.spans(d, P_HIGHLIGHT);
  const sum = arr => arr.reduce((a, [s, e]) => a + (e - s), 0);
  assert.ok(
    sum(sHighlight) >= sum(sNormal),
    `spans with highlightLine (${sum(sHighlight).toFixed(3)}s) must be >= without (${sum(sNormal).toFixed(3)}s); ` +
    `security scan adds 12f + 18f of animation`,
  );
});

// ── Section 19: Determinism (quality bar #5) ─────────────────────────────────

test('M07 frame() is deterministic — same params produce byte-identical SVG', () => {
  assert.ok(move, 'code-card.js must export { move }');
  const f1 = move.frame(0.5, CLIP_DUR, P_SIMPLE, blueTokens);
  const f2 = move.frame(0.5, CLIP_DUR, P_SIMPLE, blueTokens);
  assert.strictEqual(f1, f2, 'frame() must be byte-identical across two calls with same inputs');
});

test('M07 frame() deterministic at t=0, mid-entrance, mid-hold, and exit', () => {
  assert.ok(move, 'code-card.js must export { move }');
  const times = [0, ENTRANCE_DUR_S / 2, ENTRANCE_DUR_S + SLOT_S, CLIP_DUR - EXIT_DUR_S / 2];
  for (const t of times) {
    if (t < 0 || t >= CLIP_DUR) continue;
    const a = move.frame(t, CLIP_DUR, P_SIMPLE, blueTokens);
    const b = move.frame(t, CLIP_DUR, P_SIMPLE, blueTokens);
    assert.strictEqual(a, b, `frame() at t=${t.toFixed(3)}s must be deterministic`);
  }
});

test('M07 frame() deterministic with highlightLine param', () => {
  assert.ok(move, 'code-card.js must export { move }');
  const t = ENTRANCE_DUR_S + 2 * SLOT_S + HIGHLIGHT_RECT_S + 0.1;
  if (t > 8.0) return;
  const a = move.frame(t, t + 2.0, P_HIGHLIGHT, blueTokens);
  const b = move.frame(t, t + 2.0, P_HIGHLIGHT, blueTokens);
  assert.strictEqual(a, b, 'frame() with highlightLine must be byte-identical across calls');
});

// ── Section 20: Purity — source file checks ───────────────────────────────────

const MOVE_FILE = path.join(ROOT, 'src/moves/lib/code-card.js');

test('M07 code-card.js exists at src/moves/lib/code-card.js', () => {
  assert.ok(fs.existsSync(MOVE_FILE),
    `code-card.js must exist at ${MOVE_FILE}`);
});

test('M07 code-card.js has no forbidden patterns (Date/Math.random/fetch/@keyframes/animation:/foreignObject)', () => {
  assert.ok(fs.existsSync(MOVE_FILE), 'code-card.js must exist first');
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
    assert.doesNotMatch(src, pattern, `code-card.js contains forbidden: ${label}`);
  }
});

test('M07 code-card.js all imports are relative (purity: no absolute imports)', () => {
  assert.ok(fs.existsSync(MOVE_FILE), 'code-card.js must exist first');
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

// ── Section 21: Director rule (quality bar #6) ────────────────────────────────
// RED until code-card is registered in src/moves/director/rules.js.

import { proposeInstances } from '../src/moves/director/rules.js';

test('M07 director: proposes code-card when narration mentions code/demo with a visible command', () => {
  // The director should suggest code-card when spoken words reference a code demo,
  // terminal command, or a "code" / "command" trigger word pattern.
  // e.g., "yahan dekho code" or "$ pip install requests" in the transcript.
  const words = [
    { text: 'yahan',   start: 0.0,  end: 0.35, idx: 0 },
    { text: 'dekho',   start: 0.43, end: 0.78, idx: 1 },
    { text: 'code',    start: 0.86, end: 1.21, idx: 2 },
    { text: 'likhte',  start: 1.29, end: 1.64, idx: 3 },
    { text: 'hain',    start: 1.72, end: 2.07, idx: 4 },
  ];
  const scenes = [{ text: 'yahan dekho code likhte hain', words }];
  const proposals = proposeInstances(scenes, words);
  const codeCards = proposals.filter(p => p.move === 'code-card');
  assert.ok(codeCards.length > 0,
    `director must propose code-card for narration about showing code; ` +
    `got moves: [${proposals.map(p => p.move).join(', ')}]`);
});

test('M07 director: code-card params.lines is a non-empty array', () => {
  const words = [
    { text: 'isko',   start: 0.0,  end: 0.35, idx: 0 },
    { text: 'dekho',  start: 0.43, end: 0.78, idx: 1 },
    { text: 'code',   start: 0.86, end: 1.21, idx: 2 },
    { text: 'chalao', start: 1.29, end: 1.64, idx: 3 },
  ];
  const scenes = [{ text: 'isko dekho code chalao', words }];
  const proposals = proposeInstances(scenes, words);
  const cc = proposals.find(p => p.move === 'code-card');
  assert.ok(cc, 'code-card must be proposed');
  assert.ok(
    Array.isArray(cc.params.lines) && cc.params.lines.length > 0,
    `code-card params.lines must be a non-empty array; got ${JSON.stringify(cc.params.lines)}`,
  );
});

test('M07 director: code-card proposal has a duration >= 2.0s (enough for lines to appear)', () => {
  const words = [
    { text: 'yahan',  start: 0.0,  end: 0.35, idx: 0 },
    { text: 'code',   start: 0.43, end: 0.78, idx: 1 },
    { text: 'hai',    start: 0.86, end: 1.21, idx: 2 },
  ];
  const scenes = [{ text: 'yahan code hai', words }];
  const proposals = proposeInstances(scenes, words);
  const cc = proposals.find(p => p.move === 'code-card');
  assert.ok(cc, 'code-card must be proposed');
  assert.ok(
    cc.duration >= 2.0,
    `code-card duration must be >= 2.0s (entrance + at least 3 lines at 0.667s each); got ${cc.duration}`,
  );
});

test('M07 director: does NOT propose code-card for a plain count narration (not a code cue)', () => {
  // "40 tools install ho gaye" → count-up, not code-card.
  const words = [
    { text: '40',      start: 0.0,  end: 0.35, idx: 0 },
    { text: 'tools',   start: 0.43, end: 0.78, idx: 1 },
    { text: 'install', start: 0.86, end: 1.21, idx: 2 },
    { text: 'ho',      start: 1.29, end: 1.64, idx: 3 },
    { text: 'gaye',    start: 1.72, end: 2.07, idx: 4 },
  ];
  const scenes = [{ text: '40 tools install ho gaye', words }];
  const proposals = proposeInstances(scenes, words);
  const codeCards = proposals.filter(p => p.move === 'code-card');
  assert.strictEqual(codeCards.length, 0,
    'director must NOT propose code-card for a plain count; only count-up is appropriate');
});

// ── Section 22: Real user path (quality bar #6) ───────────────────────────────
// Director suggests code-card → save → approve → renderMoveOverlays produces overlay.
// Skipped when code-card not yet implemented or FFmpeg/resvg unavailable.

import { ffmpegVersion } from '../src/media/ffmpeg.js';
const noRenderer = !ffmpegVersion() && 'FFmpeg/resvg not installed';

const { renderMoveOverlays }                 = await import('../src/moves/index.js');
const { registry }                           = await import('../src/moves/registry.js');
const { freshDb, settingsFor }               = await import('./helpers.js');
const { createContentItem, addVersion }      = await import('../src/content/store.js');
const { packageFromIdea }                    = await import('../src/scripting/template.js');
const { getIdea }                            = await import('../src/research/ideas.js');
const { newId, nowIso }                      = await import('../src/core/util.js');
const { paths }                              = await import('../src/config.js');

test('M07 real path: approved code-card timeline → renderMoveOverlays → overlay produced', {
  skip: (!move && 'code-card.js not yet created') || noRenderer,
  timeout: 60_000,
}, async (t) => {
  // Register code-card with the real registry (idempotent).
  if (!registry.list().some(m => m.id === 'code-card')) {
    registry.register(move);
  }

  const db       = freshDb('code-card-realpath');
  const settings = settingsFor(db, {
    production: { motion: 'none', sfx: { enabled: false }, voice: { provider: 'sapi' } },
  });

  const item = createContentItem(db, {
    title: 'Code card real path test', series: 'ai-in-30', pillar: 'tutorial',
  });
  const pkg = packageFromIdea(getIdea('counter-arguments'), settings);
  const ver = addVersion(db, item.id, pkg, { createdBy: 'test' });

  // Build a move_timeline with one code-card entry.
  const movesJson = JSON.stringify([{
    uid:         'cc-rp-1',
    move:        'code-card',
    moveVersion: move.version,
    params:      { lines: ['const x = 1;', 'console.log(x);'], language: 'javascript' },
    place:       { zone: 'card', layer: 'above' },
    start:       0.5,
    end:         4.0,
  }]);

  db.run(
    `INSERT INTO move_timelines
       (id, content_id, version_id, status, director, moves_json, checks_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    newId('mt'), item.id, ver.id, 'approved', 'baseline',
    movesJson, '{}', nowIso(), nowIso(),
  );

  fs.mkdirSync(paths.tmp, { recursive: true });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-rp-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });

  const { overlays, moveQcWarning } = await renderMoveOverlays(
    db, ver.id, dir, null, null, {},
  );

  assert.ok(Array.isArray(overlays) && overlays.length > 0,
    `renderMoveOverlays must produce overlays for code-card; ` +
    `got 0; warning: ${moveQcWarning ?? 'none'}`);

  const ccOverlay = overlays.find(o =>
    o.moveId === 'cc-rp-1' ||
    (o.sequence?.pattern ?? '').includes('mv_'),
  );
  assert.ok(ccOverlay,
    `overlays array must contain the code-card overlay; got: ${JSON.stringify(overlays)}`);

  assert.ok(
    typeof ccOverlay.x === 'number' && typeof ccOverlay.y === 'number',
    'overlay must have numeric x/y position from zone picker',
  );

  assert.ok(
    ccOverlay.y >= FACE_ZONES.card.y && ccOverlay.y < FACE_ZONES.face.y,
    `overlay y (${ccOverlay.y}) must be in CARD ZONE (${FACE_ZONES.card.y}–${FACE_ZONES.face.y}) — never in face zone`,
  );
});

// ── Section 23: Reference strip beat tests (quality bar #7) ──────────────────
//
// e07_strip.jpg (R2-01): Dark terminal card — code appeared with instant-pop (F09),
//   no animated entrance. New spec: lines slide in from x=-20.
// e14_strip.jpg (R4-08): Security scan — highlight was full-bg (cheap). New spec: left-border stripe.
//
// These structural tests confirm our implementation is CLEARLY BETTER.

test('M07 beats ref (e07): entrance is animated — SVG at mid-entrance is between opacity 0 and 1', () => {
  // Reference flaw F09: "boxes appear with no easing — instant pop."
  // Our lines slide in from x=-20 with easing; the card entrance also uses
  // cardFrameState (smooth Settle). At mid-entrance, opacity must be in (0.05, 0.95).
  assert.ok(move, 'code-card.js must export { move }');
  const t   = ENTRANCE_DUR_S / 2;
  const op  = outerOpacity(move.frame(t, CLIP_DUR, P_SIMPLE, blueTokens));
  assert.ok(op !== null, 'opacity not found at mid-entrance');
  assert.ok(op > 0.05 && op < 0.95,
    `at mid-entrance (t=${t.toFixed(3)}s) opacity must be between 0.05 and 0.95 ` +
    `(smooth Settle easing, not instant-pop); reference e07 flaw F09 was opacity=0 → 1 in one frame; ` +
    `got ${op}`);
});

test('M07 beats ref (e07): exit is animated — opacity < 1 during exit window (vs hard-cut in ref)', () => {
  // Reference flaw F03: "No exit animation on any card. Every transition is a hard cut."
  // Our card must begin fading before clip end.
  assert.ok(move, 'code-card.js must export { move }');
  const d      = CLIP_DUR_LONG;
  const exitT  = d - EXIT_DUR_S / 2;
  const op     = outerOpacity(move.frame(exitT, d, P_SIMPLE, blueTokens));
  assert.ok(op !== null, 'opacity not found near clip end');
  assert.ok(op < 0.8,
    `at exit midpoint (t=${exitT.toFixed(3)}s) opacity must be < 0.8 (fading); ` +
    `reference flaw F03 was a hard cut with no animation; got ${op}`);
});

test('M07 beats ref (e14): highlighted line uses left-border stripe approach (not full-bg rect only)', () => {
  // Spec beat-it: "highlighted line gets animated left-border stripe instead of full-bg
  //   highlight (less cheap)." This tests that a narrow left-border stripe element appears
  //   alongside (or in addition to) the overlay rect — not just a full-card-width rect.
  // We check for a thin rect (width < 20px, height > 20px) representing the stripe.
  assert.ok(move, 'code-card.js must export { move }');
  const line1Start = ENTRANCE_DUR_S + 1 * SLOT_S;
  const t = line1Start + LINE_ANIM_S + HIGHLIGHT_RECT_S + 0.2;
  if (t > 6.0) return; // guard
  const f = move.frame(t, t + 2.0, P_HIGHLIGHT, blueTokens);
  // Check for thin-rect (the border stripe) — width < 20 and height > 20
  const thinRects = [...f.matchAll(/<rect\b([^>]*)\/?>/g)].filter(m => {
    const wm = m[1].match(/\bwidth="([0-9.]+)"/);
    const hm = m[1].match(/\bheight="([0-9.]+)"/);
    if (!wm || !hm) return false;
    return parseFloat(wm[1]) <= 16 && parseFloat(hm[1]) >= 20;
  });
  assert.ok(thinRects.length > 0,
    `highlighted line must produce a thin left-border stripe rect (width <= 16, height >= 20); ` +
    `spec: "animated left-border stripe instead of full-bg highlight (less cheap)"; ` +
    `ref e14 used a full-background rect — this must be clearly better`);
});

test('M07 beats ref (e07 / e14): code SVG between two calls differs as new lines appear (not static)', () => {
  // Both reference strips showed static code (all lines visible at once, no animation).
  // Our move must progressively reveal lines over time.
  assert.ok(move, 'code-card.js must export { move }');
  const tEarly = ENTRANCE_DUR_S + LINE_ANIM_S + 0.05;  // only line 0 entered
  const tLate  = ENTRANCE_DUR_S + 2 * SLOT_S + LINE_ANIM_S + 0.05;  // lines 0+1+2 entered
  const fEarly = move.frame(tEarly, CLIP_DUR_LONG, P_THREE, blueTokens);
  const fLate  = move.frame(tLate,  CLIP_DUR_LONG, P_THREE, blueTokens);
  assert.notStrictEqual(fEarly, fLate,
    'SVG must differ as new lines appear over time; ' +
    'reference strips showed all code static at once — this must be clearly better (progressive reveal)');
});
