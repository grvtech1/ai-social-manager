// Acceptance tests — M02 comment-cta (new SVG move).
//
// Spec source:
//   C:/Users/Gaurav/Documents/AI-PopUp-review/178-EFFECTS-CATALOGUE/CATALOGUE.md
//   ### M02 (Top-12 specs) + Master Effect List row M02
//
// Reference events in per-reel event tables (no dedicated frame strip extracted):
//   R2-12  "Comment CTA + follow CTA"  — "Comment 'SKILLS'" bold text overlay + follow/DM buttons
//   R3-16  "Comment CTA + GitHub CTA"  — "Comment to get the GitHub repo" call-to-action
//   R4-15  "Comment CTA overlay"       — "Comment 'stack'" bold text CTA
// (No strip column entry — all 3 appear as plain text in reference reels with no motion.)
//
// Every test here is RED until:
//   1. src/moves/lib/comment-cta.js  is implemented.
//   2. src/moves/director/rules.js   is extended with the comment-karo / comment-mein rule.
// Existing behaviour that already meets the spec may pass (baseline contract tests).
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

// ── shared move-system imports ────────────────────────────────────────────────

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

// ── comment-cta move import (graceful — RED until file exists) ────────────────

let move = null;
try {
  ({ move } = await import('../src/moves/lib/comment-cta.js'));
} catch { /* comment-cta.js not yet created — every test below that calls move.x() will fail */ }

// ── style token bundles ───────────────────────────────────────────────────────

const BLUE = styleTokens(cardStyle('blue'));
const PINK = styleTokens(cardStyle('pink'));
const NEO  = styleTokens(cardStyle('neo'));
const ALL_STYLES = [BLUE, PINK, NEO];
const STYLE_IDS  = ['blue', 'pink', 'neo'];

// ── constants from spec (all at 30 fps) ──────────────────────────────────────

const FPS              = 30;
const CARD_W           = 860;          // spec: 860×220
const CARD_H           = 220;
const NEO_PAD          = 18;           // panelPad for outline-offset style

const ENTRANCE_F       = 10;           // spec: "10f Pop" stamp entrance
const ENTRANCE_DUR     = ENTRANCE_F / FPS;   // 0.333 s

const STAMP_SCALE_IN   = 1.4;          // spec: starts at 1.4 (stamp over-scale)
const STAMP_SCALE_MID  = 0.92;         // spec: undershoots to 0.92
const STAMP_ROTATE_DEG = 6;            // spec: initial rotation +6°

const SECONDARY_DELAY  = STAGGER.section; // spec: secondary line appears STAGGER.section (~5f) after text lands
const SECONDARY_SETTLE = 12 / FPS;     // spec: secondary line slides up in 12f Settle

const SHIMMER_T        = 2.0;          // spec: shimmer sweep starts at 2 s hold

const EXIT_F           = 8;            // spec: 8f stamp-down exit
const EXIT_DUR         = EXIT_F / FPS; // 0.267 s

const KEYWORD_FONT     = 96;           // spec: keyword (inside quotes) at 96px
const BODY_FONT        = 88;           // spec: surrounding "Comment '" at 88px

// Y-position of the card's top edge in the 1080×1920 canvas.
// Spec: card top must sit at FACE_ZONES.lower.y (1500) so it never overlaps the face zone.
const CARD_Y_SPEC      = FACE_ZONES.lower.y;                      // 1500
const FACE_ZONE_BOTTOM = FACE_ZONES.face.y + FACE_ZONES.face.h;  // 1500

const CLIP_DUR_SHORT   = 3.5;          // standard test clip duration
const CLIP_DUR_LONG    = 5.0;          // long clip to reach shimmer window

// ── SVG parsing helpers (implementation-neutral) ──────────────────────────────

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
 * First rotate() value (degrees) in any transform attribute.
 * Returns null when no rotation is present.
 */
function outerRotation(svg) {
  const m = svg.match(/transform="[^"]*\brotate\(([^),]+)/);
  return m ? parseFloat(m[1]) : null;
}

/** All font-size values found across all <text> elements. */
function allFontSizes(svg) {
  return [...svg.matchAll(/font-size="([0-9.]+)"/g)].map((m) => parseFloat(m[1]));
}

/** Largest font-size present in the SVG. */
function maxFontSize(svg) {
  const sizes = allFontSizes(svg);
  return sizes.length ? Math.max(...sizes) : null;
}

/** Number of <text> (or <tspan>) elements in the SVG. */
function textElementCount(svg) {
  return (svg.match(/<text\b/g) || []).length;
}

/**
 * Whether the SVG contains a drop-shadow filter element.
 * Matches both feDropShadow and feGaussianBlur/feOffset composite shadows.
 */
function hasDropShadow(svg) {
  return /feDropShadow/.test(svg)
    || (/<feGaussianBlur/.test(svg) && /<feOffset/.test(svg));
}

/** Whether the SVG contains the given keyword text. */
function containsKeyword(svg, keyword) {
  return svg.includes(keyword);
}

/** Whether the SVG has an 8px black (#111111) stroke — Neo outline. */
function hasNeoBlackOutline(svg) {
  return /stroke="#111111"[^>]*stroke-width="8"/.test(svg)
    || /stroke-width="8"[^>]*stroke="#111111"/.test(svg);
}

/** Whether the SVG has the Neo hard-offset shadow rect (fill="#111111"). */
function hasNeoOffsetShadow(svg) {
  return /fill="#111111"/.test(svg) || /fill='#111111'/.test(svg);
}

// ── Section 1: move contract ──────────────────────────────────────────────────

test('M02 contract: exports move object with id = "comment-cta"', () => {
  assert.ok(move, 'comment-cta.js must export { move }');
  assert.strictEqual(move.id, 'comment-cta');
});

test('M02 contract: version is a positive integer', () => {
  assert.ok(move, 'comment-cta.js must export { move }');
  assert.ok(
    Number.isInteger(move.version) && move.version >= 1,
    `version must be a positive integer >= 1; got ${move?.version}`,
  );
});

test('M02 contract: exports defaults, paramsSchema, validate, size, frame, spans', () => {
  assert.ok(move, 'comment-cta.js must export { move }');
  for (const key of ['defaults', 'paramsSchema', 'validate', 'size', 'frame', 'spans']) {
    assert.ok(key in move, `move must export "${key}"`);
  }
  assert.strictEqual(typeof move.validate, 'function', 'validate must be a function');
  assert.strictEqual(typeof move.size,     'function', 'size must be a function');
  assert.strictEqual(typeof move.frame,    'function', 'frame must be a function');
  assert.strictEqual(typeof move.spans,    'function', 'spans must be a function');
});

// ── Section 2: validate ───────────────────────────────────────────────────────

test('M02 validate: accepts { keyword: "SKILLS" }', () => {
  assert.ok(move, 'comment-cta.js must export { move }');
  const r = move.validate({ keyword: 'SKILLS' });
  assert.ok(r.ok, `validate must accept a plain keyword; got: ${JSON.stringify(r)}`);
});

test('M02 validate: accepts { keyword: "stack", ctaLine: "DM karo ek baar" }', () => {
  assert.ok(move, 'comment-cta.js must export { move }');
  const r = move.validate({ keyword: 'stack', ctaLine: 'DM karo ek baar' });
  assert.ok(r.ok, `validate must accept keyword + optional ctaLine; got: ${JSON.stringify(r)}`);
});

test('M02 validate: rejects empty keyword', () => {
  assert.ok(move, 'comment-cta.js must export { move }');
  const r = move.validate({ keyword: '' });
  assert.ok(!r.ok, 'validate must reject an empty keyword string');
  assert.ok(typeof r.reason === 'string' && r.reason.length > 0, 'reason must be a non-empty string');
});

test('M02 validate: rejects missing keyword', () => {
  assert.ok(move, 'comment-cta.js must export { move }');
  const r = move.validate({});
  assert.ok(!r.ok, 'validate must reject params with no keyword');
});

test('M02 validate: rejects non-string keyword', () => {
  assert.ok(move, 'comment-cta.js must export { move }');
  const r = move.validate({ keyword: 42 });
  assert.ok(!r.ok, 'validate must reject a numeric keyword');
});

test('M02 validate: rejects keyword longer than 40 characters', () => {
  assert.ok(move, 'comment-cta.js must export { move }');
  const r = move.validate({ keyword: 'A'.repeat(41) });
  assert.ok(
    !r.ok,
    'validate must reject keyword > 40 chars (would overflow lower-third card at 96px)',
  );
});

// ── Section 3: card geometry ──────────────────────────────────────────────────

test('M02 spec — size: 860×220 for blue and pink [RED on missing file]', () => {
  assert.ok(move, 'comment-cta.js must export { move }');
  for (const [tok, id] of [[BLUE, 'blue'], [PINK, 'pink']]) {
    const s = move.size({ keyword: 'SKILLS' }, tok);
    assert.strictEqual(s.w, CARD_W, `${id}: width must be ${CARD_W}`);
    assert.strictEqual(s.h, CARD_H, `${id}: height must be ${CARD_H}`);
  }
});

test('M02 spec — size: neo adds panelPad (18 px) to both dimensions [RED on missing file]', () => {
  assert.ok(move, 'comment-cta.js must export { move }');
  const s = move.size({ keyword: 'SKILLS' }, NEO);
  assert.strictEqual(
    s.w, CARD_W + NEO_PAD,
    `neo width must be ${CARD_W + NEO_PAD} (card + panelPad); got ${s.w}`,
  );
  assert.strictEqual(
    s.h, CARD_H + NEO_PAD,
    `neo height must be ${CARD_H + NEO_PAD} (card + panelPad); got ${s.h}`,
  );
});

test('M02 quality-bar — size: card height fits in lower-third zone (≤ 240 px incl. neo pad)', () => {
  // Lower-third zone is 220 px tall (y=1500–1720). With 18 px neo pad the card is 238 px.
  // Verify both neo and non-neo stay within a safe upper bound.
  assert.ok(move, 'comment-cta.js must export { move }');
  for (let i = 0; i < ALL_STYLES.length; i++) {
    const s = move.size({ keyword: 'SKILLS' }, ALL_STYLES[i]);
    assert.ok(
      s.h <= CARD_H + NEO_PAD + 2,
      `${STYLE_IDS[i]}: height ${s.h} exceeds lower-third zone max (${CARD_H + NEO_PAD}); card must hug its content`,
    );
  }
});

// ── Section 4: entrance — stamp scale and opacity (quality bar #1) ────────────

test('M02 quality-bar — entrance: outer opacity < 0.15 at t=0 (all 3 styles)', () => {
  assert.ok(move, 'comment-cta.js must export { move }');
  for (let i = 0; i < ALL_STYLES.length; i++) {
    const svg = move.frame(0, CLIP_DUR_SHORT, { keyword: 'SKILLS' }, ALL_STYLES[i]);
    const op  = outerOpacity(svg);
    assert.ok(op !== null, `${STYLE_IDS[i]}: opacity attribute not found in outer group`);
    assert.ok(
      op < 0.15,
      `${STYLE_IDS[i]}: opacity at t=0 must be < 0.15 (uses shared entrance helper); got ${op}`,
    );
  }
});

test('M02 spec — entrance: outer scale at t=0 is ≥ 1.3 (stamp starts at 1.4) [RED on missing file]', () => {
  // Stamp entrance: scale 1.4 → 0.92 → 1.0. At t=0 the card arrives large (1.4),
  // NOT at 0.9 (the generic pop-in default). This must be RED on any current move.
  assert.ok(move, 'comment-cta.js must export { move }');
  const svg = move.frame(0, CLIP_DUR_SHORT, { keyword: 'SKILLS' }, BLUE);
  const sc  = outerScale(svg);
  assert.ok(sc !== null, 'scale transform not found in outer group at t=0');
  assert.ok(
    sc >= 1.3,
    `stamp entrance: outer scale at t=0 must be ≥ 1.3 (spec: 1.4); got ${sc}`,
  );
});

test('M02 spec — entrance: rotation at t=0 is non-zero (spec: +6°) [RED on missing file]', () => {
  assert.ok(move, 'comment-cta.js must export { move }');
  const svg = move.frame(0, CLIP_DUR_SHORT, { keyword: 'SKILLS' }, BLUE);
  const rot = outerRotation(svg);
  assert.ok(
    rot !== null && Math.abs(rot) >= 3,
    `stamp entrance: outer rotation at t=0 must be ≥ 3° (spec: +6°); got ${rot}`,
  );
});

test('M02 spec — entrance: scale settles to 1.0 ± 0.05 after ENTRANCE_DUR + 2f [RED on missing file]', () => {
  assert.ok(move, 'comment-cta.js must export { move }');
  const settledT = ENTRANCE_DUR + 2 / FPS;
  const svg = move.frame(settledT, CLIP_DUR_SHORT, { keyword: 'SKILLS' }, BLUE);
  const sc  = outerScale(svg);
  assert.ok(sc !== null, 'scale transform not found after entrance');
  assert.ok(
    sc >= 0.95 && sc <= 1.05,
    `after entrance, outer scale must be ≈1.0; got ${sc}`,
  );
});

test('M02 spec — entrance: opacity settles to ≥ 0.95 after ENTRANCE_DUR + 2f', () => {
  assert.ok(move, 'comment-cta.js must export { move }');
  const settledT = ENTRANCE_DUR + 2 / FPS;
  const svg = move.frame(settledT, CLIP_DUR_SHORT, { keyword: 'SKILLS' }, BLUE);
  const op  = outerOpacity(svg);
  assert.ok(op !== null, 'opacity not found after entrance');
  assert.ok(op >= 0.95, `opacity must settle to ≥ 0.95 after entrance; got ${op}`);
});

test('M02 spec — entrance: rotation settles to ≈ 0° after ENTRANCE_DUR + 2f [RED on missing file]', () => {
  assert.ok(move, 'comment-cta.js must export { move }');
  const settledT = ENTRANCE_DUR + 2 / FPS;
  const svg = move.frame(settledT, CLIP_DUR_SHORT, { keyword: 'SKILLS' }, BLUE);
  const rot = outerRotation(svg);
  // After entrance settles, rotation should be 0 (attribute absent or value ≈ 0).
  const isSettled = rot === null || Math.abs(rot) < 0.5;
  assert.ok(
    isSettled,
    `after entrance, rotation must be ≈ 0° (settled); got ${rot}`,
  );
});

// ── Section 5: keyword text content ──────────────────────────────────────────

test('M02 spec — text: SVG contains the keyword at hold time [RED on missing file]', () => {
  assert.ok(move, 'comment-cta.js must export { move }');
  const svg = move.frame(ENTRANCE_DUR + 0.1, CLIP_DUR_SHORT, { keyword: 'SKILLS' }, BLUE);
  assert.ok(
    containsKeyword(svg, 'SKILLS'),
    'SVG at hold time must contain the keyword text "SKILLS"',
  );
});

test('M02 spec — text: SVG contains the keyword for different keywords [RED on missing file]', () => {
  assert.ok(move, 'comment-cta.js must export { move }');
  for (const kw of ['stack', 'REEL', 'guide']) {
    const svg = move.frame(ENTRANCE_DUR + 0.1, CLIP_DUR_SHORT, { keyword: kw }, BLUE);
    assert.ok(
      containsKeyword(svg, kw),
      `SVG must contain the keyword "${kw}"; it was not found`,
    );
  }
});

test('M02 spec — text: max font-size ≥ KEYWORD_FONT (96 px) at hold time [RED on missing file]', () => {
  // Spec: keyword inside quotes is "slightly larger at 96px" vs body text 88px.
  assert.ok(move, 'comment-cta.js must export { move }');
  const svg = move.frame(ENTRANCE_DUR + 0.1, CLIP_DUR_SHORT, { keyword: 'SKILLS' }, BLUE);
  const mx  = maxFontSize(svg);
  assert.ok(mx !== null, 'no font-size attribute found in SVG');
  assert.ok(
    mx >= KEYWORD_FONT,
    `max font-size must be ≥ ${KEYWORD_FONT} px (spec: keyword at 96 px); got ${mx}`,
  );
});

test('M02 quality-bar — text: all font sizes ≥ TYPE_SCALE.minimum (28 px) [RED on missing file]', () => {
  assert.ok(move, 'comment-cta.js must export { move }');
  for (let i = 0; i < ALL_STYLES.length; i++) {
    const svg   = move.frame(ENTRANCE_DUR + 0.1, CLIP_DUR_SHORT, { keyword: 'SKILLS' }, ALL_STYLES[i]);
    const sizes = allFontSizes(svg);
    for (const sz of sizes) {
      assert.ok(
        sz >= TYPE_SCALE.minimum,
        `${STYLE_IDS[i]}: font-size ${sz} px is below TYPE_SCALE.minimum (${TYPE_SCALE.minimum} px)`,
      );
    }
  }
});

// ── Section 6: drop shadow ───────────────────────────────────────────────────

test('M02 spec — shadow: SVG contains a drop-shadow filter at hold time [RED on missing file]', () => {
  // Spec: "drop shadow 0 16px 40px rgba(0,0,0,0.4)"
  assert.ok(move, 'comment-cta.js must export { move }');
  const svg = move.frame(ENTRANCE_DUR + 0.1, CLIP_DUR_SHORT, { keyword: 'SKILLS' }, BLUE);
  assert.ok(
    hasDropShadow(svg),
    'SVG must contain a feDropShadow or feGaussianBlur+feOffset shadow filter (spec: 0 16px 40px rgba(0,0,0,0.4))',
  );
});

// ── Section 7: secondary CTA line timing ─────────────────────────────────────

test('M02 spec — secondary line: SVG has ≥ 2 text elements after secondary delay [RED on missing file]', () => {
  // Spec: secondary CTA line "DM karo ek baar" slides up 0.15s after text lands.
  // After ENTRANCE_DUR + SECONDARY_DELAY + SECONDARY_SETTLE, both main and secondary text must be visible.
  assert.ok(move, 'comment-cta.js must export { move }');
  const tAfterSecondary = ENTRANCE_DUR + SECONDARY_DELAY + SECONDARY_SETTLE + 0.05;
  const svg = move.frame(tAfterSecondary, CLIP_DUR_SHORT, { keyword: 'SKILLS' }, BLUE);
  const n   = textElementCount(svg);
  assert.ok(
    n >= 2,
    `after secondary delay, SVG must have ≥ 2 <text> elements (main + secondary CTA line); got ${n}`,
  );
});

test('M02 spec — secondary line: frame changes between pre- and post-secondary window [RED on missing file]', () => {
  // The secondary line appearing must produce a different SVG frame.
  // pre: just after entrance (before secondary delay), post: after secondary settles.
  assert.ok(move, 'comment-cta.js must export { move }');
  const tPreSecondary  = ENTRANCE_DUR + SECONDARY_DELAY / 3;  // well before 0.15 s delay
  const tPostSecondary = ENTRANCE_DUR + SECONDARY_DELAY + SECONDARY_SETTLE + 0.05;
  const svgPre  = move.frame(tPreSecondary,  CLIP_DUR_SHORT, { keyword: 'SKILLS' }, BLUE);
  const svgPost = move.frame(tPostSecondary, CLIP_DUR_SHORT, { keyword: 'SKILLS' }, BLUE);
  assert.notStrictEqual(
    svgPre, svgPost,
    'SVG at pre-secondary must differ from post-secondary (secondary CTA line must animate in)',
  );
});

test('M02 spec — secondary line: custom ctaLine appears in SVG [RED on missing file]', () => {
  assert.ok(move, 'comment-cta.js must export { move }');
  const tSettled = ENTRANCE_DUR + SECONDARY_DELAY + SECONDARY_SETTLE + 0.1;
  const svg = move.frame(tSettled, CLIP_DUR_SHORT, { keyword: 'SKILLS', ctaLine: 'link in bio' }, BLUE);
  assert.ok(
    svg.includes('link in bio'),
    'custom ctaLine must appear in the SVG at settled hold time',
  );
});

// ── Section 8: shimmer at 2 s hold ───────────────────────────────────────────

test('M02 spec — shimmer: SVG at 2.0 s differs from 1.5 s (shimmer is animating) [RED on missing file]', () => {
  // Spec: "At 2s hold, a subtle shimmer-sweep moves left→right over the accent word (1.2 s)."
  // Both frames are in the steady-hold window, so the only difference is the shimmer position.
  assert.ok(move, 'comment-cta.js must export { move }');
  const tBefore   = 1.5;
  const tShimmer  = SHIMMER_T;  // 2.0 s
  const svgBefore  = move.frame(tBefore,  CLIP_DUR_LONG, { keyword: 'SKILLS' }, BLUE);
  const svgShimmer = move.frame(tShimmer, CLIP_DUR_LONG, { keyword: 'SKILLS' }, BLUE);
  assert.notStrictEqual(
    svgBefore, svgShimmer,
    'SVG at t=2.0 s must differ from t=1.5 s (shimmer-sweep must be mid-motion at 2 s)',
  );
});

// ── Section 9: exit stamp-down ───────────────────────────────────────────────

test('M02 spec — exit: outer opacity near 1.0 just before exit window [RED on missing file]', () => {
  assert.ok(move, 'comment-cta.js must export { move }');
  const tBeforeExit = CLIP_DUR_SHORT - EXIT_DUR - 1 / FPS;
  const svg = move.frame(tBeforeExit, CLIP_DUR_SHORT, { keyword: 'SKILLS' }, BLUE);
  const op  = outerOpacity(svg);
  assert.ok(op !== null, 'opacity not found just before exit window');
  assert.ok(op >= 0.9, `opacity must be near 1.0 just before exit; got ${op}`);
});

test('M02 spec — exit: card has collapsed (scale → 0) near end of clip [RED on missing file]', () => {
  // Spec: "stamps DOWN (scale 1.0→1.1→0, 8f)". At 1 frame before the end the card
  // must be nearly invisible (scale close to 0 OR opacity close to 0).
  assert.ok(move, 'comment-cta.js must export { move }');
  const tNearEnd = CLIP_DUR_SHORT - 1 / FPS;
  const svg = move.frame(tNearEnd, CLIP_DUR_SHORT, { keyword: 'SKILLS' }, BLUE);
  const sc  = outerScale(svg);
  const op  = outerOpacity(svg);
  const cardGone = (sc !== null && sc < 0.15) || (op !== null && op < 0.15);
  assert.ok(
    cardGone,
    `at 1f before clip end the card must be near-invisible (scale < 0.15 or opacity < 0.15); ` +
    `scale=${sc}, opacity=${op}`,
  );
});

test('M02 spec — exit: is animated (SVG differs across exit window) [RED on missing file]', () => {
  // The stamp-down exit must produce different frames — NOT a hard cut at the SVG layer.
  assert.ok(move, 'comment-cta.js must export { move }');
  const tExitStart = CLIP_DUR_SHORT - EXIT_DUR;
  const tExitMid   = CLIP_DUR_SHORT - EXIT_DUR / 2;
  const svgStart = move.frame(tExitStart, CLIP_DUR_SHORT, { keyword: 'SKILLS' }, BLUE);
  const svgMid   = move.frame(tExitMid,   CLIP_DUR_SHORT, { keyword: 'SKILLS' }, BLUE);
  assert.notStrictEqual(
    svgStart, svgMid,
    'SVG must differ between exit-start and exit-midpoint (exit must be animated, not a hard cut)',
  );
});

// ── Section 10: Neo style fidelity (quality bar #3) ──────────────────────────

test('M02 quality-bar — neo: SVG contains 8 px black (#111111) stroke [RED on missing file]', () => {
  assert.ok(move, 'comment-cta.js must export { move }');
  const svg = move.frame(ENTRANCE_DUR + 0.1, CLIP_DUR_SHORT, { keyword: 'SKILLS' }, NEO);
  assert.ok(
    hasNeoBlackOutline(svg),
    'neo style must have stroke="#111111" stroke-width="8" (continuous 8 px black outline)',
  );
});

test('M02 quality-bar — neo: SVG contains hard-offset shadow rect (fill="#111111") [RED on missing file]', () => {
  assert.ok(move, 'comment-cta.js must export { move }');
  const svg = move.frame(ENTRANCE_DUR + 0.1, CLIP_DUR_SHORT, { keyword: 'SKILLS' }, NEO);
  assert.ok(
    hasNeoOffsetShadow(svg),
    'neo style must have the hard-offset shadow rect with fill="#111111"',
  );
});

// ── Section 11: all 3 card styles render (quality bar #3) ────────────────────

test('M02 quality-bar — renders: frame() returns an SVG string for all styles at 3 times [RED on missing file]', async () => {
  assert.ok(move, 'comment-cta.js must export { move }');
  const times = [0, ENTRANCE_DUR + 0.1, CLIP_DUR_SHORT - EXIT_DUR - 0.05];
  for (let i = 0; i < ALL_STYLES.length; i++) {
    for (const t of times) {
      const svg = move.frame(t, CLIP_DUR_SHORT, { keyword: 'SKILLS' }, ALL_STYLES[i]);
      assert.ok(
        typeof svg === 'string' && svg.startsWith('<svg'),
        `${STYLE_IDS[i]} t=${t.toFixed(3)}: frame() must return an SVG string starting with "<svg"`,
      );
      const png = await svgToPngAsync(svg);
      assert.ok(
        png.length > 200,
        `${STYLE_IDS[i]} t=${t.toFixed(3)}: svgToPngAsync must return a non-trivial PNG`,
      );
    }
  }
});

// ── Section 12: spans completeness ───────────────────────────────────────────

test('M02 contract: spans() returns a non-empty array starting at t=0', () => {
  assert.ok(move, 'comment-cta.js must export { move }');
  const s = move.spans(CLIP_DUR_SHORT, { keyword: 'SKILLS' });
  assert.ok(Array.isArray(s) && s.length > 0, 'spans() must return a non-empty array');
  assert.strictEqual(s[0][0], 0, `first span must start at t=0; got ${s[0][0]}`);
});

test('M02 spec — spans: covers entrance + secondary + exit windows [RED on missing file]', () => {
  // Minimum expected coverage:
  //   entrance: ENTRANCE_DUR = 0.333 s
  //   secondary line: SECONDARY_DELAY + SECONDARY_SETTLE = 0.15 + 0.4 = 0.55 s
  //   exit:     EXIT_DUR = 0.267 s
  //   shimmer:  ~1.2 s window at 2 s hold
  // Total minimum: entrance + secondary + exit = ~1.15 s
  assert.ok(move, 'comment-cta.js must export { move }');
  const s = move.spans(CLIP_DUR_LONG, { keyword: 'SKILLS' });
  const total = s.reduce((acc, [a, b]) => acc + (b - a), 0);
  const minExpected = ENTRANCE_DUR + SECONDARY_DELAY + SECONDARY_SETTLE + EXIT_DUR;
  assert.ok(
    total >= minExpected - 0.05,
    `spans() total coverage must be ≥ ${minExpected.toFixed(3)} s ` +
    `(entrance + secondary + exit); got ${total.toFixed(3)} s`,
  );
});

// ── Section 13: determinism (quality bar #5) ─────────────────────────────────

test('M02 quality-bar — determinism: same params → byte-identical SVG across two calls [RED on missing file]', () => {
  assert.ok(move, 'comment-cta.js must export { move }');
  const testTimes = [0, ENTRANCE_DUR + 0.1, ENTRANCE_DUR + SECONDARY_DELAY + SECONDARY_SETTLE, 2.5];
  for (let i = 0; i < ALL_STYLES.length; i++) {
    for (const t of testTimes) {
      const a = move.frame(t, CLIP_DUR_SHORT, { keyword: 'SKILLS' }, ALL_STYLES[i]);
      const b = move.frame(t, CLIP_DUR_SHORT, { keyword: 'SKILLS' }, ALL_STYLES[i]);
      assert.strictEqual(
        a, b,
        `${STYLE_IDS[i]} t=${t.toFixed(3)}: non-deterministic — same params produced different SVG`,
      );
    }
  }
});

// ── Section 14: lower-third zone placement (quality bar #4) ──────────────────

test('M02 spec — zone: CARD_Y_SPEC equals face zone bottom (1500) — card must not overlap face zone', () => {
  // Quality bar #4: "Stays inside its FACE_ZONES zone at 1080×1920; never covers the face zone."
  // Card top must be at FACE_ZONES.lower.y (1500) — fully inside lower-third, never inside face zone.
  assert.ok(
    CARD_Y_SPEC >= FACE_ZONE_BOTTOM,
    `CARD_Y_SPEC=${CARD_Y_SPEC} must be >= FACE_ZONE_BOTTOM (${FACE_ZONE_BOTTOM}); ` +
    'card top must be at or below where the face zone ends',
  );
  assert.ok(
    CARD_Y_SPEC + CARD_H <= FACE_ZONES.lower.y + FACE_ZONES.lower.h,
    `card bottom (${CARD_Y_SPEC + CARD_H}) must fit within lower-third zone bottom ` +
    `(${FACE_ZONES.lower.y + FACE_ZONES.lower.h})`,
  );
});

// ── Section 15: director rule — comment keyword detection ────────────────────
//   All director tests are RED: proposeInstances does not yet produce comment-cta.

test('M02 director: "comment karo SKILLS" triggers comment-cta with keyword="SKILLS" [RED on missing director rule]', () => {
  const words = [
    { text: 'Toh', start: 0.5, end: 0.7, idx: 0 },
    { text: 'comment', start: 0.8, end: 1.1, idx: 1 },
    { text: 'karo', start: 1.2, end: 1.4, idx: 2 },
    { text: 'SKILLS', start: 1.5, end: 1.8, idx: 3 },
    { text: 'aur', start: 1.9, end: 2.0, idx: 4 },
    { text: 'mujhe', start: 2.1, end: 2.3, idx: 5 },
    { text: 'batao', start: 2.4, end: 2.6, idx: 6 },
  ];
  const scenes = [{ id: 's1', words }];
  const proposals = proposeInstances(scenes, words);

  const ctaHit = proposals.find((p) => p.move === 'comment-cta');
  assert.ok(
    ctaHit,
    `director must propose comment-cta for "comment karo SKILLS"; got moves: [${proposals.map((p) => p.move).join(', ')}]`,
  );
  assert.strictEqual(
    ctaHit.params.keyword, 'SKILLS',
    `keyword must be "SKILLS" (taken from spoken word); got "${ctaHit.params.keyword}"`,
  );
});

test('M02 director: "comment mein SKILLS likho" triggers comment-cta with keyword="SKILLS" [RED on missing director rule]', () => {
  const words = [
    { text: 'Niche', start: 0.3, end: 0.5, idx: 0 },
    { text: 'comment', start: 0.6, end: 0.9, idx: 1 },
    { text: 'mein', start: 1.0, end: 1.2, idx: 2 },
    { text: 'SKILLS', start: 1.3, end: 1.6, idx: 3 },
    { text: 'likho', start: 1.7, end: 1.9, idx: 4 },
  ];
  const scenes = [{ id: 's1', words }];
  const proposals = proposeInstances(scenes, words);

  const ctaHit = proposals.find((p) => p.move === 'comment-cta');
  assert.ok(
    ctaHit,
    `director must propose comment-cta for "comment mein SKILLS likho"; got moves: [${proposals.map((p) => p.move).join(', ')}]`,
  );
  assert.strictEqual(
    ctaHit.params.keyword, 'SKILLS',
    `keyword must be "SKILLS" (taken from spoken words); got "${ctaHit.params.keyword}"`,
  );
});

test('M02 director: keyword is the NEXT word after "comment karo", never invented [RED on missing director rule]', () => {
  // Test with keyword "guide" (not "SKILLS") — must take from transcript
  const words = [
    { text: 'comment', start: 1.0, end: 1.2, idx: 0 },
    { text: 'karo', start: 1.3, end: 1.5, idx: 1 },
    { text: 'guide', start: 1.6, end: 1.9, idx: 2 },
  ];
  const scenes = [{ id: 's1', words }];
  const proposals = proposeInstances(scenes, words);

  const ctaHit = proposals.find((p) => p.move === 'comment-cta');
  assert.ok(ctaHit, 'director must propose comment-cta for "comment karo guide"');
  assert.strictEqual(
    ctaHit.params.keyword, 'guide',
    `keyword must be "guide" (next spoken word); got "${ctaHit.params.keyword}"`,
  );
  // Verify keyword is NOT some invented default like "SKILLS"
  assert.notStrictEqual(
    ctaHit.params.keyword, 'SKILLS',
    'director must take keyword from transcript, never use an invented default',
  );
});

test('M02 director: no comment-cta from unrelated narration', () => {
  // "Aaj hum batch processing ke baare mein baat karenge" — no comment keyword
  const words = [
    { text: 'Aaj',        start: 0.0, end: 0.2, idx: 0 },
    { text: 'hum',        start: 0.3, end: 0.4, idx: 1 },
    { text: 'batch',      start: 0.5, end: 0.7, idx: 2 },
    { text: 'processing', start: 0.8, end: 1.1, idx: 3 },
    { text: 'ke',         start: 1.2, end: 1.3, idx: 4 },
    { text: 'baare',      start: 1.4, end: 1.6, idx: 5 },
    { text: 'mein',       start: 1.7, end: 1.9, idx: 6 },
    { text: 'baat',       start: 2.0, end: 2.2, idx: 7 },
    { text: 'karenge',    start: 2.3, end: 2.5, idx: 8 },
  ];
  const scenes = [{ id: 's1', words }];
  const proposals = proposeInstances(scenes, words);

  const ctaHit = proposals.find((p) => p.move === 'comment-cta');
  assert.ok(
    !ctaHit,
    `director must NOT produce comment-cta for unrelated narration; got: ${JSON.stringify(ctaHit)}`,
  );
});

test('M02 director: "comment" alone (no "karo" / "mein … likho") does NOT trigger comment-cta', () => {
  // Bare "comment" without the explicit trigger phrase must not produce comment-cta.
  const words = [
    { text: 'comment', start: 0.5, end: 0.8, idx: 0 },
    { text: 'section', start: 0.9, end: 1.2, idx: 1 },
    { text: 'mein',    start: 1.3, end: 1.5, idx: 2 },
    { text: 'jaao',    start: 1.6, end: 1.8, idx: 3 },
  ];
  const scenes = [{ id: 's1', words }];
  const proposals = proposeInstances(scenes, words);

  const ctaHit = proposals.find((p) => p.move === 'comment-cta');
  assert.ok(
    !ctaHit,
    '"comment section mein jaao" must NOT trigger comment-cta; only "comment karo X" / "comment mein X likho" qualify',
  );
});

// ── Section 16: real user path (quality bar #6) ───────────────────────────────
//
// director suggest → save → approve → renderMoveOverlays produces a comment-cta overlay.
// RED: proposeInstances does not yet handle comment-cta; renderMoveOverlays has no comment-cta move.

function makeCommentCtaFixture(testName) {
  const db = freshDb(testName);
  settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const item = createContentItem(db, {
    title: 'M02 comment-cta real path',
    series: 'ai-in-30',
    pillar: 'tutorial',
  });
  const source = packageFromIdea(getIdea('token-basics'), settingsFor(db));

  // Three scenes; scene s2 contains the comment-karo phrase that triggers comment-cta.
  const scenes = [
    {
      ...source.scenes[0],
      id: 's1',
      role: 'hook',
      narration: 'Aaj ek powerful technique ke baare mein baat karenge.',
      claimIds: [],
      delivery: undefined,
    },
    {
      ...source.scenes[0],
      id: 's2',
      role: 'context',
      narration: 'Ye samajhna chahte ho toh comment karo GUIDE aur main link bhejta hoon.',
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

test('M02 quality-bar — real path: suggest→save→approve→render produces comment-cta overlay [RED on missing director rule + move]', async (t) => {
  const { db, item, version, words } = makeCommentCtaFixture('cta-real-path');
  const server = makeMovesServer(db);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => { server.closeAllConnections(); server.close(r); }));

  const id = encodeURIComponent(item.id);

  // Step 1: suggest — must include a comment-cta proposal
  const suggestRes = await serverReq(server, 'POST', `/api/content/${id}/moves/suggest`, {});
  assert.strictEqual(
    suggestRes.status, 200,
    `suggest must return 200; got ${suggestRes.status}: ${JSON.stringify(suggestRes.json)}`,
  );
  const suggestions = suggestRes.json?.data?.suggestions ?? [];
  const ctaSug = suggestions.find((s) => s.move === 'comment-cta');
  assert.ok(
    ctaSug,
    `director must suggest comment-cta for narration with "comment karo GUIDE"; ` +
    `got moves: [${suggestions.map((s) => s.move).join(', ')}]`,
  );
  assert.ok(
    ctaSug.params?.keyword,
    `comment-cta suggestion must have a non-empty keyword; got: ${JSON.stringify(ctaSug.params)}`,
  );

  // Step 2: save
  const saveRes = await serverReq(server, 'POST', `/api/content/${id}/moves/save`, {
    versionId: version.id,
    moves: suggestions,
  });
  assert.strictEqual(
    saveRes.status, 200,
    `save must return 200; got ${saveRes.status}: ${JSON.stringify(saveRes.json?.error)}`,
  );

  // Step 3: approve
  const approveRes = await serverReq(server, 'POST', `/api/content/${id}/moves/approve`, {
    versionId: version.id,
  });
  assert.strictEqual(
    approveRes.status, 200,
    `approve must return 200; got ${approveRes.status}: ${JSON.stringify(approveRes.json?.error)}`,
  );
  assert.strictEqual(approveRes.json?.data?.status, 'approved');

  // Step 4: renderMoveOverlays — must produce ≥ 1 comment-cta overlay on disk
  const spoken = { words: words.map((w, i) => ({ ...w, idx: i })) };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cta-rp-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });

  let result;
  try {
    result = await renderMoveOverlays(db, version.id, dir, null, spoken, {});
  } catch (err) {
    assert.fail(`renderMoveOverlays must not throw: ${err.message}`);
  }

  assert.ok(Array.isArray(result.overlays), 'result.overlays must be an array');
  assert.ok(
    result.overlays.length > 0,
    'renderMoveOverlays must produce ≥ 1 overlay from the comment-cta suggestion',
  );

  for (const ov of result.overlays) {
    const dur = ov.end - ov.start;
    assert.ok(
      dur >= 1.5,
      `comment-cta overlay (${ov.start.toFixed(2)}–${ov.end.toFixed(2)} s) = ${dur.toFixed(2)} s; must be ≥ 1.5 s`,
    );
  }

  for (const ov of result.overlays.filter((o) => o.file)) {
    assert.ok(fs.existsSync(ov.file), `overlay file must exist on disk: ${ov.file}`);
    assert.ok(
      fs.statSync(ov.file).size > 200,
      `overlay PNG at ${ov.file} must be a non-trivial file`,
    );
  }
});

// ── Section 17: reference strips — beats ref (quality bar #7) ────────────────
//
// Reference reels R2-12, R3-16, R4-15 all show a plain text CTA with:
//   • No entrance animation (hard-cut in)
//   • No secondary "DM karo" line
//   • No exit animation (hard-cut out)
// Our implementation must be CLEARLY BETTER on all three axes.

test('M02 quality-bar — beats ref: entrance is animated, not a hard-cut (ref had hard-cut in)', () => {
  // Reference flaw: hard-cut into the CTA card (no entry animation).
  // New spec: stamp entrance over 10f → frame at t=0 and t=ENTRANCE_DUR/2 must differ.
  assert.ok(move, 'comment-cta.js must export { move }');
  const svgT0   = move.frame(0,              CLIP_DUR_SHORT, { keyword: 'SKILLS' }, BLUE);
  const svgMid  = move.frame(ENTRANCE_DUR / 2, CLIP_DUR_SHORT, { keyword: 'SKILLS' }, BLUE);
  const svgFull = move.frame(ENTRANCE_DUR + 0.05, CLIP_DUR_SHORT, { keyword: 'SKILLS' }, BLUE);
  assert.notStrictEqual(svgT0, svgMid, 'frame at t=0 must differ from mid-entrance (entrance is animated)');
  assert.notStrictEqual(svgMid, svgFull, 'mid-entrance frame must differ from settled frame');
});

test('M02 quality-bar — beats ref: secondary line adds a second text pass (refs had single line only)', () => {
  // Reference reels only showed the main CTA line; no secondary DM/follow line.
  // Our spec adds "DM karo ek baar" as a second pass.
  assert.ok(move, 'comment-cta.js must export { move }');
  const tSettled = ENTRANCE_DUR + SECONDARY_DELAY + SECONDARY_SETTLE + 0.1;
  const svg = move.frame(tSettled, CLIP_DUR_SHORT, { keyword: 'SKILLS' }, BLUE);
  const n   = textElementCount(svg);
  assert.ok(
    n >= 2,
    `settled hold must have ≥ 2 text elements (main CTA + secondary DM line); ` +
    `refs only had 1 — got ${n}`,
  );
});

test('M02 quality-bar — beats ref: exit is animated (refs had hard-cut out)', () => {
  // Reference flaw: every CTA card in R2/R3/R4 ends with a hard cut, no exit animation.
  // New spec: stamp-down exit (scale 1.0→1.1→0, 8f) — opacity must be fading near clip end.
  assert.ok(move, 'comment-cta.js must export { move }');
  const tMidExit = CLIP_DUR_SHORT - EXIT_DUR / 2;
  const svg = move.frame(tMidExit, CLIP_DUR_SHORT, { keyword: 'SKILLS' }, BLUE);
  const op  = outerOpacity(svg);
  assert.ok(
    op !== null && op < 0.8,
    `outer opacity must be < 0.8 at exit midpoint (exit is animating); got ${op} — refs had hard-cuts`,
  );
});

// ── Section 18: shimmer spec fixes ───────────────────────────────────────────
// RED until: SHIMMER_START fixed to 2.0 s, SHIMMER_PERIOD to 1.2 s,
//            gradient uses gradientUnits="userSpaceOnUse" with frame-computed x1/x2.

/** True when the SVG contains a shimmer rect (fill="url(#cta-shim)"). */
function hasShimmerRect(svg) {
  return /<rect[^>]*fill="url\(#cta-shim\)"/.test(svg);
}

/**
 * Extract x1 of the shimmer gradient (linearGradient id="cta-shim").
 * Returns the raw attribute string or null if not found.
 */
function shimmerGradX1(svg) {
  const m = svg.match(/id="cta-shim"[^>]*\bx1="([^"]+)"/);
  if (m) return m[1];
  const m2 = svg.match(/\bx1="([^"]+)"[^>]*id="cta-shim"/);
  return m2 ? m2[1] : null;
}

test('M02 spec — shimmer: band absent before t=2.0 s (SHIMMER_START must be 2.0, not 1.8)', () => {
  // Spec: "At 2s hold, a subtle shimmer-sweep moves left→right."
  // At t=1.9 s the shimmer must not yet be visible.
  assert.ok(move, 'comment-cta.js must export { move }');
  const svgBefore = move.frame(1.9, CLIP_DUR_LONG, { keyword: 'SKILLS' }, BLUE);
  assert.ok(
    !hasShimmerRect(svgBefore),
    'shimmer rect must NOT appear at t=1.9 s (spec: shimmer starts at 2.0 s, not 1.8 s)',
  );
});

test('M02 spec — shimmer: band x1 position differs across t=2.2, 2.6, 3.0 s (gradient moves)', () => {
  // Spec: shimmer is a frame-computed SVG linearGradient band crossing the keyword left→right.
  // The gradient must use gradientUnits="userSpaceOnUse" with frame-computed x1/x2 so the
  // band's position actually changes across frames (objectBoundingBox locks it to the rect).
  assert.ok(move, 'comment-cta.js must export { move }');
  const x1a = shimmerGradX1(move.frame(2.2, CLIP_DUR_LONG, { keyword: 'SKILLS' }, BLUE));
  const x1b = shimmerGradX1(move.frame(2.6, CLIP_DUR_LONG, { keyword: 'SKILLS' }, BLUE));
  const x1c = shimmerGradX1(move.frame(3.0, CLIP_DUR_LONG, { keyword: 'SKILLS' }, BLUE));
  assert.ok(x1a !== null, 'shimmer gradient must have x1 at t=2.2 s');
  assert.ok(x1b !== null, 'shimmer gradient must have x1 at t=2.6 s');
  assert.ok(x1c !== null, 'shimmer gradient must have x1 at t=3.0 s');
  assert.notStrictEqual(x1a, x1b,
    `shimmer x1 must differ at t=2.2 vs t=2.6 (band moves left→right); got x1a=${x1a}, x1b=${x1b}`);
  assert.notStrictEqual(x1b, x1c,
    `shimmer x1 must differ at t=2.6 vs t=3.0 (band moves left→right); got x1b=${x1b}, x1c=${x1c}`);
});

// ── Section 19: lower-third placement export ─────────────────────────────────
// RED until: move exports placement.y = FACE_ZONES.lower.y.

test('M02 spec — placement: move.placement.y sits at FACE_ZONES.lower.y (1500), not inside face zone', () => {
  // Spec: "Place fully in the lower-third zone (top ≥ 1500) using FACE_ZONES."
  // The move must export a placement property so the compositor knows where to overlay it.
  assert.ok(move, 'comment-cta.js must export { move }');
  assert.ok(
    typeof move.placement === 'object' && move.placement !== null,
    'move must export a placement object with a y property',
  );
  assert.ok(
    move.placement.y >= FACE_ZONES.lower.y,
    `move.placement.y (${move.placement?.y}) must be >= FACE_ZONES.lower.y (${FACE_ZONES.lower.y}); ` +
    'card must sit fully in the lower-third zone, not inside the face zone',
  );
});

// ── Section 20: secondary delay uses STAGGER.section ─────────────────────────
// RED until: SECONDARY_DELAY in source changed from 0.15 to STAGGER.section (5/30 = 0.167 s).

test('M02 spec — secondary: spans() secondary window starts at ENTRANCE_DUR + STAGGER.section', () => {
  // Spec: secondary line starts ~5 frames (STAGGER.section = 5/30 ≈ 0.167 s) after text lands.
  // spans() must reflect this timing: the secondary span must start exactly at
  //   ENTRANCE_DUR + STAGGER.section = 0.333 + 0.167 = 0.500 s.
  // A hardcoded 0.15 s delay (4.5f) produces 0.483 s — that differs by ~0.017 s (0.5 frame).
  assert.ok(move, 'comment-cta.js must export { move }');
  const secStartSpec = ENTRANCE_DUR + STAGGER.section; // exactly 0.5 s (10/30 + 5/30 = 15/30)
  const s = move.spans(CLIP_DUR_SHORT, { keyword: 'SKILLS' });
  // Use sub-frame epsilon: 0.15 delay gives 0.4833… which is ~0.017 s off — detectable at 1e-9.
  const secSpan = s.find(([a]) => Math.abs(a - secStartSpec) < 1e-9);
  assert.ok(
    secSpan,
    `spans() must include a secondary span starting at ENTRANCE_DUR + STAGGER.section = ` +
    `${secStartSpec} s (exact); SECONDARY_DELAY must be STAGGER.section (5/30), not a magic 0.15; ` +
    `got spans: ${JSON.stringify(s.map(([a, b]) => `[${a.toFixed(4)}, ${b.toFixed(4)}]`).join(', '))}`,
  );
});
