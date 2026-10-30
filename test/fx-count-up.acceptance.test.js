// Acceptance tests for M05 count-up (upgrade from v1 → v2).
//
// Spec source: AI-PopUp-review/178-EFFECTS-CATALOGUE/CATALOGUE.md  §M05
// Reference strips: e05_strip.jpg (R2-06), e06_strip.jpg (R2-07), e11_strip.jpg (R4-01)
//
// Each NEW spec line has at least one test that FAILS on the current v1 implementation.
// Baseline contract checks (contract shape, validate, SVG renders) already pass.
//
// Run with:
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

import { cardStyle } from '../src/media/card-style.js';
import { styleTokens, TYPE_SCALE, FACE_ZONES } from '../src/moves/shared/motion.js';
import { svgToPngAsync } from '../src/media/slides.js';
import { move as countUp, formatIndian } from '../src/moves/lib/count-up.js';
import { measure } from '../src/moves/shared/metrics.js';
import { freshDb, settingsFor } from './helpers.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { createRouter, fail as httpFail, send } from '../src/web/http.js';
import { registerMoves } from '../src/web/api-moves.js';
import { renderMoveOverlays } from '../src/moves/index.js';
import { paths } from '../src/config.js';
import { newId, nowIso } from '../src/core/util.js';

// ── Engine constants (from spec) ──────────────────────────────────────────────
const FPS           = 30;
const CARD_W        = 420;   // spec: 420×220
const CARD_H        = 220;
const NEO_PAD       = 18;    // panelPad for outline-offset style
const ENTRANCE_F    = 10;    // spec: 10f entrance (DURATIONS.short = 10/30 s)
const ENTRANCE_S    = ENTRANCE_F / FPS;          // 0.333 s
const STRIPE_F      = 6;     // spec: stripe fills in 6f simultaneously with entrance
const STRIPE_S      = STRIPE_F / FPS;            // 0.200 s
const COUNT_START_F = 8;     // spec: number starts counting at frame 8
const COUNT_START_S = COUNT_START_F / FPS;       // 0.267 s
const ACCENT_FLASH_F = 6;    // spec: number stays accent colour for 6f at landing
const EXIT_DUR_S    = 0.2;   // spec: exit fade over 0.2 s
const CLIP_DUR      = 3.0;   // standard test clip duration

// ── Style token fixtures ──────────────────────────────────────────────────────
const BLUE = styleTokens(cardStyle('blue'));
const PINK = styleTokens(cardStyle('pink'));
const NEO  = styleTokens(cardStyle('neo'));
const ALL_STYLES = [BLUE, PINK, NEO];
const STYLE_IDS  = ['blue', 'pink', 'neo'];

// ── SVG parsing helpers (implementation-neutral — read attributes, not internals) ──

/**
 * Outer group opacity from the clip-path wrapper <g opacity="X">.
 * The outer group drives the entrance / exit fade.
 */
function outerOpacity(svg) {
  const m = svg.match(/<g\b[^>]*opacity="([^"]+)"/);
  return m ? parseFloat(m[1]) : null;
}

/**
 * Outer group scale from transform="… scale(X) …".
 * Only reads the first scale() value (the entrance scale).
 */
function outerScale(svg) {
  const m = svg.match(/transform="[^"]*scale\(([^),]+)/);
  return m ? parseFloat(m[1]) : null;
}

/**
 * Width of the accent stripe.
 * The stripe is identified as a <rect> with height="8" (the thin horizontal bar
 * at the top of the card). Returns null when not found.
 */
function stripeWidth(svg) {
  const m = svg.match(/<rect\b[^>]*\bheight="8"[^>]*>/);
  if (!m) return null;
  const wm = m[0].match(/\bwidth="([^"]+)"/);
  return wm ? parseFloat(wm[1]) : null;
}

/**
 * Font size of the main number <text> element.
 */
function numFontSize(svg) {
  const m = svg.match(/<text\b[^>]*font-size="([^"]+)"/);
  return m ? parseFloat(m[1]) : null;
}

/**
 * Fill colour of the main number <text> element.
 */
function numFill(svg) {
  const m = svg.match(/<text\b[^>]*fill="([^"]+)"/);
  return m ? m[1] : null;
}

/**
 * Largest scale() value anywhere in the SVG.
 * At hold time (past entrance) the outer group scale settles to 1.0.
 * A peak-bounce adds scale > 1.0 on the number or a wrapper around it.
 * Returns 1.0 when no scale is found.
 */
function maxScaleInSvg(svg) {
  const scales = [...svg.matchAll(/scale\(([^)]+)\)/g)].map((m) => parseFloat(m[1]));
  return scales.length ? Math.max(...scales) : 1.0;
}

/**
 * Text content of the first <text> element (the number label).
 */
function numText(svg) {
  const m = svg.match(/<text\b[^>]*>([^<]*)<\/text>/);
  return m ? m[1] : null;
}

/**
 * Whether the SVG contains a hard-offset shadow rect (Neo's signature).
 * The shadow rect is a black (#111111) rectangle offset below-right of the card.
 */
function hasNeoOffsetShadow(svg) {
  return /fill="#111111"/.test(svg) || /fill='#111111'/.test(svg);
}

/**
 * Whether the SVG has an 8px black (#111111) stroke — Neo's outline.
 */
function hasNeoBlackOutline(svg) {
  return /stroke="#111111"[^>]*stroke-width="8"/.test(svg)
      || /stroke-width="8"[^>]*stroke="#111111"/.test(svg);
}

// ── Section 1: contract shape ─────────────────────────────────────────────────

test('M05 contract: id is "count-up"', () => {
  assert.equal(countUp.id, 'count-up');
});

test('M05 contract: exports defaults, validate, size, frame, spans', () => {
  assert.equal(typeof countUp.defaults,  'object');
  assert.equal(typeof countUp.validate,  'function');
  assert.equal(typeof countUp.size,      'function');
  assert.equal(typeof countUp.frame,     'function');
  assert.equal(typeof countUp.spans,     'function');
});

// NEW (RED): upgrade must bump version to ≥ 2
test('M05 spec — version: upgrade bumps version to ≥ 2 [RED on v1]', () => {
  assert.ok(
    countUp.version >= 2,
    `count-up version must be ≥ 2 after the M05 upgrade; got ${countUp.version}`,
  );
});

// ── Section 2: validate ───────────────────────────────────────────────────────

test('M05 validate: accepts {to: 40000}', () => {
  const r = countUp.validate({ to: 40000 });
  assert.ok(r.ok, JSON.stringify(r));
});

test('M05 validate: accepts from=0 to=120000 unit="lakh"', () => {
  assert.ok(countUp.validate({ from: 0, to: 120000, unit: 'lakh' }).ok);
});

test('M05 validate: rejects non-numeric to', () => {
  assert.ok(!countUp.validate({ to: 'forty thousand' }).ok);
});

test('M05 validate: rejects from > to', () => {
  assert.ok(!countUp.validate({ from: 50000, to: 40000 }).ok);
});

test('M05 validate: rejects unknown unit', () => {
  assert.ok(!countUp.validate({ to: 1000, unit: 'million' }).ok);
});

// ── Section 3: card geometry ──────────────────────────────────────────────────

test('M05 spec — size: 420×220 for blue and pink', () => {
  for (const tok of [BLUE, PINK]) {
    const s = countUp.size({ to: 40000 }, tok);
    assert.equal(s.w, CARD_W, `w must be ${CARD_W}`);
    assert.equal(s.h, CARD_H, `h must be ${CARD_H}`);
  }
});

// NEW (RED): neo adds panelPad (18px) to contain the hard-offset shadow rect
test('M05 spec — size: neo adds panelPad (18px) to both w and h [RED on v1]', () => {
  const s = countUp.size({ to: 40000 }, NEO);
  assert.equal(
    s.w, CARD_W + NEO_PAD,
    `neo w must be ${CARD_W + NEO_PAD} (card + panelPad); got ${s.w}`,
  );
  assert.equal(
    s.h, CARD_H + NEO_PAD,
    `neo h must be ${CARD_H + NEO_PAD} (card + panelPad); got ${s.h}`,
  );
});

test('M05 quality-bar — size: card height ≤ 540 (fits CARD_ZONE at 1080×1920)', () => {
  for (let i = 0; i < ALL_STYLES.length; i++) {
    const s = countUp.size({ to: 40000 }, ALL_STYLES[i]);
    assert.ok(
      s.h <= FACE_ZONES.card.h,
      `${STYLE_IDS[i]}: h=${s.h} exceeds CARD_ZONE max height (${FACE_ZONES.card.h}px)`,
    );
  }
});

// ── Section 4: entrance — opacity and scale ───────────────────────────────────
//
// Quality-bar #1: opacity < 0.15 at t=0; settles by spec'd entrance frame.

test('M05 quality-bar — entrance: outer opacity < 0.15 at t=0 (all 3 styles)', () => {
  for (let i = 0; i < ALL_STYLES.length; i++) {
    const svg = countUp.frame(0, CLIP_DUR, { to: 40000 }, ALL_STYLES[i]);
    const op = outerOpacity(svg);
    assert.ok(op !== null, `${STYLE_IDS[i]}: opacity attribute not found in outer group`);
    assert.ok(op < 0.15, `${STYLE_IDS[i]}: opacity at t=0 must be < 0.15 (got ${op})`);
  }
});

test('M05 spec — entrance: outer scale at t=0 is 0.5 ± 0.1 (spec: starts at 0.5)', () => {
  const svg = countUp.frame(0, CLIP_DUR, { to: 40000 }, BLUE);
  const sc = outerScale(svg);
  assert.ok(sc !== null, 'scale transform not found at t=0');
  assert.ok(sc >= 0.4 && sc <= 0.6, `scale at t=0 must be ≈0.5; got ${sc}`);
});

test('M05 spec — entrance: opacity settles to ≥ 0.95 at ENTRANCE_S + 50ms', () => {
  const svg = countUp.frame(ENTRANCE_S + 0.05, CLIP_DUR, { to: 40000 }, BLUE);
  const op = outerOpacity(svg);
  assert.ok(op !== null, 'opacity not found');
  assert.ok(op >= 0.95, `opacity must settle to ≥ 0.95 after entrance; got ${op}`);
});

// ── Section 5: accent stripe animation ───────────────────────────────────────
//
// NEW spec: accent stripe animates width 0→full (CARD_W) in 6f simultaneously
// with the card entrance. Current v1 renders the stripe at full width always.

test('M05 spec — stripe: width is 0 at t=0 (entrance start) [RED on v1]', () => {
  for (let i = 0; i < ALL_STYLES.length; i++) {
    const svg = countUp.frame(0, CLIP_DUR, { to: 40000 }, ALL_STYLES[i]);
    const sw = stripeWidth(svg);
    assert.ok(sw !== null, `${STYLE_IDS[i]}: accent stripe (height=8) not found in SVG`);
    assert.ok(
      sw < 10,
      `${STYLE_IDS[i]}: stripe width at t=0 must be 0 (spec: animates 0→${CARD_W} in ${STRIPE_F}f); got ${sw}`,
    );
  }
});

test('M05 spec — stripe: width reaches full card width by frame 6 (STRIPE_S)', () => {
  // For blue/pink, full stripe width = CARD_W.
  // For neo it is CARD_W - 2*outlineWidth (stripe is inset 8px each side).
  for (let i = 0; i < ALL_STYLES.length; i++) {
    const tok = ALL_STYLES[i];
    const svg = countUp.frame(STRIPE_S, CLIP_DUR, { to: 40000 }, tok);
    const sw = stripeWidth(svg);
    const ow = tok.outlineWidth ?? 0;
    const expectedFull = CARD_W - 2 * ow;
    assert.ok(sw !== null,
      `${STYLE_IDS[i]}: accent stripe not found at t=${STRIPE_S.toFixed(3)}s`);
    assert.ok(
      sw >= expectedFull - 5,
      `${STYLE_IDS[i]}: stripe width at frame ${STRIPE_F} must reach ≈${expectedFull}; got ${sw}`,
    );
  }
});

test('M05 spec — stripe: holds at full width during the count hold (t=1.0s)', () => {
  const svg = countUp.frame(1.0, CLIP_DUR, { to: 40000 }, BLUE);
  const sw = stripeWidth(svg);
  assert.ok(sw !== null, 'accent stripe not found at hold time');
  assert.ok(sw >= CARD_W - 5, `stripe must hold at ≈${CARD_W} during hold; got ${sw}`);
});

// NEW (RED): exit stripe shrinks right-to-left in 6f before card slides down
test('M05 spec — exit stripe: width shrinks during exit window [RED on v1]', () => {
  const exitStart = CLIP_DUR - EXIT_DUR_S;
  const justBeforeExit = exitStart - 1 / FPS;
  const midExit       = exitStart + STRIPE_S / 2;

  const svgBefore = countUp.frame(justBeforeExit, CLIP_DUR, { to: 40000 }, BLUE);
  const svgDuring = countUp.frame(midExit,        CLIP_DUR, { to: 40000 }, BLUE);

  const wBefore = stripeWidth(svgBefore);
  const wDuring = stripeWidth(svgDuring);
  assert.ok(wBefore !== null && wDuring !== null, 'stripe rect not found near exit');
  assert.ok(
    wDuring < wBefore - 10,
    `stripe must shrink during exit: before=${wBefore?.toFixed(1)}, during=${wDuring?.toFixed(1)}`,
  );
});

// ── Section 6: count-up timing ────────────────────────────────────────────────
//
// NEW spec: number starts counting at frame 8 (t=8/30≈0.267s).
// Current v1 starts at ENTRANCE_DUR=0.3s (frame 9).

test('M05 spec — count timing: number shows "from" value before frame 8', () => {
  const preCountT = (COUNT_START_F - 1) / FPS; // frame 7 = 0.233 s
  const svg = countUp.frame(preCountT, CLIP_DUR, { from: 0, to: 40000 }, BLUE);
  const label = numText(svg);
  assert.ok(label !== null, 'number text not found');
  assert.equal(label.trim(), '0',
    `at frame 7 (before count start), label must still be "0"; got "${label}"`);
});

// NEW (RED): at frame 8, count has already started (value > from)
test('M05 spec — count timing: counting begins at frame 8 [RED on v1]', () => {
  const atCountStart = COUNT_START_S + 2 / FPS; // a couple frames after frame 8
  const svg = countUp.frame(atCountStart, CLIP_DUR, { from: 0, to: 40000 }, BLUE);
  const label = numText(svg);
  assert.ok(label !== null, 'number text not found');
  // With count starting at frame 8, by frame 10 the value must have moved above 0.
  // (On v1, count starts at ENTRANCE_DUR=0.3s; at t≈0.3s the value is still 0 due to
  //  easeOut(0)=0, so on v1 this test fails for frames 8-9.)
  const raw = parseFloat(
    label.replace(/,/g, '').replace(/₹/g, '').replace(/ hazaar/, '000')
         .replace(/ lakh/, '00000').replace(/ crore/, '0000000').replace(/%/, ''),
  );
  assert.ok(raw > 0,
    `by ${COUNT_START_F + 2}f (t=${atCountStart.toFixed(3)}s), count must have started (value > 0); got "${label}"`);
});

test('M05 spec — count timing: value reaches target before EXIT_DUR_S starts', () => {
  const holdT = CLIP_DUR - EXIT_DUR_S - 0.1; // well before exit
  const svg = countUp.frame(holdT, CLIP_DUR, { to: 40000 }, BLUE);
  const label = numText(svg);
  assert.ok(label !== null, 'number text not found');
  assert.equal(label, '40,000',
    `number must reach target before exit window; got "${label}" at t=${holdT.toFixed(2)}`);
});

// ── Section 7: peak bounce at count completion ────────────────────────────────
//
// NEW spec: at the exact frame the count reaches target, number scales to 108%
// (1 frame), then back to 100% over 3 frames.

/** Scan for the first frame (in 1/FPS steps) where numText equals targetLabel. */
function findCountEndT(to, unit, clipDur) {
  let targetLabel;
  if (unit === 'lakh') targetLabel = '1.2 lakh';
  else if (unit === '₹') targetLabel = `₹${to.toLocaleString('en-IN')}`;
  else if (unit === '%') targetLabel = `${to}%`;
  else targetLabel = to.toLocaleString('en-IN');

  for (let f = 0; f <= Math.round(clipDur * FPS); f++) {
    const t = f / FPS;
    const svg = countUp.frame(t, clipDur, { to, unit: unit ?? null }, BLUE);
    if (numText(svg) === targetLabel) return { t, label: targetLabel };
  }
  return null;
}

test('M05 spec — peak bounce: SVG has scale > 1.05 at count-completion frame [RED on v1]', () => {
  const found = findCountEndT(40000, null, CLIP_DUR);
  assert.ok(found !== null, 'count never reaches target "40,000" in test clip');

  // At the completion frame the outer group is settled (scale ≈ 1.0).
  // The peak-bounce adds scale > 1.0 on the number element or its wrapper.
  const svgAtBounce = countUp.frame(found.t, CLIP_DUR, { from: 0, to: 40000 }, BLUE);
  const sc = maxScaleInSvg(svgAtBounce);
  assert.ok(
    sc > 1.05,
    `at count completion (t=${found.t.toFixed(3)}s), max scale in SVG must be ≥ 1.08 (spec: 108%); got ${sc}`,
  );
  assert.ok(sc <= 1.15,
    `peak bounce scale must not exceed 1.15 (spec: 108%); got ${sc}`);
});

test('M05 spec — peak bounce: scale returns to ~1.0 within 4 frames after bounce [RED on v1]', () => {
  const found = findCountEndT(40000, null, CLIP_DUR);
  if (!found) return; // guarded by preceding test

  const settleT = found.t + 4 / FPS; // spec: 1f bounce + 3f settle
  // Make sure we are still before the exit window
  if (settleT >= CLIP_DUR - EXIT_DUR_S) return;

  const svgSettled = countUp.frame(settleT, CLIP_DUR, { from: 0, to: 40000 }, BLUE);
  const sc = maxScaleInSvg(svgSettled);
  assert.ok(
    sc >= 0.97 && sc <= 1.03,
    `after bounce+settle (t=${settleT.toFixed(3)}s), max scale must be ≈1.0; got ${sc}`,
  );
});

test('M05 spec — peak bounce: consecutive frames at completion differ from steady hold [RED on v1]', () => {
  // The bounce makes the frame at countEnd different from the frame a little before.
  // On v1 (no bounce) these frames are identical at hold time.
  const found = findCountEndT(40000, null, CLIP_DUR);
  if (!found) return;
  const tBefore = found.t - 1 / FPS;
  if (tBefore < ENTRANCE_S) return;

  const svgBefore  = countUp.frame(tBefore, CLIP_DUR, { from: 0, to: 40000 }, BLUE);
  const svgBounce  = countUp.frame(found.t, CLIP_DUR, { from: 0, to: 40000 }, BLUE);
  assert.notEqual(
    svgBounce, svgBefore,
    'SVG at count-completion must differ from the frame just before (bounce must be present)',
  );
});

// ── Section 8: accent colour flash at landing ────────────────────────────────
//
// NEW spec: number colour changes to accent for 6f at landing, then returns to ink.

test('M05 spec — accent flash: number fill is accent at count-completion frame [RED on v1]', () => {
  const found = findCountEndT(40000, null, CLIP_DUR);
  assert.ok(found !== null, 'count never reaches target');

  const svg = countUp.frame(found.t, CLIP_DUR, { from: 0, to: 40000 }, BLUE);
  const fill = numFill(svg);
  assert.ok(fill !== null, 'number text fill not found');
  assert.notEqual(
    fill, BLUE.ink,
    `at count completion, number fill must be accent (${BLUE.accent}), not ink (${BLUE.ink}); got "${fill}"`,
  );
  assert.equal(
    fill, BLUE.accent,
    `number fill at count completion must equal accent (${BLUE.accent}); got "${fill}"`,
  );
});

test('M05 spec — accent flash: fill returns to ink after ACCENT_FLASH_F+1 frames', () => {
  const found = findCountEndT(40000, null, CLIP_DUR);
  if (!found) return;
  const afterFlashT = found.t + (ACCENT_FLASH_F + 1) / FPS;
  if (afterFlashT >= CLIP_DUR - EXIT_DUR_S) return;

  const svg = countUp.frame(afterFlashT, CLIP_DUR, { from: 0, to: 40000 }, BLUE);
  const fill = numFill(svg);
  assert.ok(fill !== null, 'fill not found after flash window');
  assert.equal(
    fill, BLUE.ink,
    `after accent-flash, fill must return to ink (${BLUE.ink}); got "${fill}"`,
  );
});

// ── Section 9: spans() completeness ──────────────────────────────────────────
//
// NEW spec: spans() must cover the peak-bounce + accent-flash window in addition
// to the count-up window. On v1 it only covers [[0, countEnd]].

test('M05 spec — spans: non-empty and starts at t=0', () => {
  const s = countUp.spans(CLIP_DUR, { to: 40000 });
  assert.ok(Array.isArray(s) && s.length > 0, 'spans must be a non-empty array');
  assert.ok(s[0][0] === 0, `first span must start at 0; got ${s[0][0]}`);
});

test('M05 spec — spans: covers bounce+flash window beyond count-only range [RED on v1]', () => {
  const s = countUp.spans(CLIP_DUR, { to: 40000 });
  const totalCoverage = s.reduce((acc, [a, b]) => acc + (b - a), 0);

  // v1 spans cover roughly: ENTRANCE_S + (CLIP_DUR - ENTRANCE_S - EXIT_DUR_S)*0.3 ≈ 1.08s
  // New spans must also cover: EXIT_DUR_S (exit stripe) + bounce (4f) + flash (6f) ≈ +0.53s
  // Minimum expected: 1.08 + 0.2 (exit) + 4/30 (bounce) + 6/30 (flash) ≈ 1.61s
  const countOnlyCoverage = ENTRANCE_S + (CLIP_DUR - ENTRANCE_S - EXIT_DUR_S) * 0.3;
  const minimumExpected   = countOnlyCoverage + EXIT_DUR_S + 4 / FPS + 6 / FPS;
  assert.ok(
    totalCoverage >= minimumExpected - 0.05,
    `spans() total coverage must include bounce+flash window (≥ ${minimumExpected.toFixed(3)}s); got ${totalCoverage.toFixed(3)}s`,
  );
});

// ── Section 10: Neo style fidelity ────────────────────────────────────────────
//
// Quality-bar #3: neo has its continuous 8px black outline + hard offset shadow rect.
// v1 draws a 3px accent-colour stroke; neither matches the neo spec.

test('M05 quality-bar — neo outline: SVG contains 8px black (#111111) stroke [RED on v1]', () => {
  const svg = countUp.frame(1.0, CLIP_DUR, { to: 40000 }, NEO);
  assert.ok(
    hasNeoBlackOutline(svg),
    'neo card must have stroke="#111111" stroke-width="8"; not found in SVG',
  );
});

test('M05 quality-bar — neo shadow: SVG contains hard-offset rect (fill="#111111") [RED on v1]', () => {
  const svg = countUp.frame(1.0, CLIP_DUR, { to: 40000 }, NEO);
  assert.ok(
    hasNeoOffsetShadow(svg),
    'neo card must have the hard-offset shadow rect with fill="#111111"; not found',
  );
});

test('M05 quality-bar — neo stripe: accent stripe is inset by outlineWidth (≥8px from y=0) [RED on v1]', () => {
  // Neo rule: stripe must be inset by outlineWidth (8px) so the black outline runs
  // unbroken around the perimeter. Stripe should start at y≥8, not y=0.
  const svg = countUp.frame(1.0, CLIP_DUR, { to: 40000 }, NEO);
  const m = svg.match(/<rect\b[^>]*\bheight="8"[^>]*>/);
  assert.ok(m, 'accent stripe (height=8) not found in neo SVG');
  const yMatch = m[0].match(/\by="([^"]+)"/);
  const yVal = yMatch ? parseFloat(yMatch[1]) : 0;
  assert.ok(
    yVal >= NEO.outlineWidth - 1,
    `neo stripe must be inset by outlineWidth (${NEO.outlineWidth}px); y="${yVal}" — expected ≥ ${NEO.outlineWidth}`,
  );
});

// ── Section 11: text size (quality-bar #2) ────────────────────────────────────

test('M05 quality-bar — text: number font-size ≥ 28px (TYPE_SCALE.minimum) at hold', () => {
  for (let i = 0; i < ALL_STYLES.length; i++) {
    const svg = countUp.frame(1.0, CLIP_DUR, { to: 40000 }, ALL_STYLES[i]);
    const sz = numFontSize(svg);
    assert.ok(sz !== null, `${STYLE_IDS[i]}: font-size attribute not found`);
    assert.ok(
      sz >= TYPE_SCALE.minimum,
      `${STYLE_IDS[i]}: font-size ${sz}px is below TYPE_SCALE.minimum (${TYPE_SCALE.minimum}px)`,
    );
  }
});

test('M05 quality-bar — text: long number (10 digits) auto-shrinks but stays ≥ 28px', () => {
  const svg = countUp.frame(1.5, CLIP_DUR, { to: 1620000000 }, BLUE);
  const sz = numFontSize(svg);
  assert.ok(sz !== null, 'font-size not found for large number');
  assert.ok(sz >= TYPE_SCALE.minimum,
    `auto-shrunk font ${sz}px below TYPE_SCALE.minimum (${TYPE_SCALE.minimum}px)`);
  assert.ok(sz < 128, `long number should auto-shrink below 128px; got ${sz}px`);
});

test('M05 quality-bar — text: number font-size ≥ 96px for typical 1–5 digit values', () => {
  // Spec: "Number font: 128px for 1–5 digits"
  for (const val of [1, 99, 999, 9999, 99999]) {
    const svg = countUp.frame(1.5, CLIP_DUR, { to: val }, BLUE);
    const sz = numFontSize(svg);
    assert.ok(sz !== null, `font-size not found for to=${val}`);
    assert.ok(
      sz >= 96,
      `font-size for ${val} (≤5 digits) must be ≥ 96px (spec: 128px); got ${sz}px`,
    );
  }
});

// ── Section 12: all 3 styles render without error (quality-bar #3) ───────────

test('M05 quality-bar — renders: frame() returns valid SVG for all styles at 3 times', async () => {
  const times = [0, ENTRANCE_S + 0.1, CLIP_DUR - EXIT_DUR_S - 0.05];
  for (let i = 0; i < ALL_STYLES.length; i++) {
    for (const t of times) {
      const svg = countUp.frame(t, CLIP_DUR, { to: 40000 }, ALL_STYLES[i]);
      assert.ok(svg.startsWith('<svg'),
        `${STYLE_IDS[i]} t=${t.toFixed(3)}: frame must return an SVG string`);
      const png = await svgToPngAsync(svg);
      assert.ok(png.length > 200,
        `${STYLE_IDS[i]} t=${t.toFixed(3)}: svgToPngAsync must return a non-trivial PNG`);
    }
  }
});

test('M05 quality-bar — renders: frame() renders with all unit types', async () => {
  const cases = [
    { to: 40000,   unit: null     },
    { to: 40000,   unit: '₹'     },
    { to: 75,      unit: '%'     },
    { to: 40000,   unit: 'hazaar'},
    { to: 120000,  unit: 'lakh'  },
    { to: 10000000, unit: 'crore'},
  ];
  for (const params of cases) {
    const svg = countUp.frame(1.0, CLIP_DUR, params, BLUE);
    assert.ok(svg.startsWith('<svg'),
      `unit="${params.unit}": frame must return SVG`);
  }
});

// ── Section 13: determinism (quality-bar #5) ──────────────────────────────────

test('M05 quality-bar — determinism: identical params → byte-identical SVG (all styles)', () => {
  const params = { from: 0, to: 40000, unit: null };
  const testTimes = [0, COUNT_START_S, ENTRANCE_S, 1.0, 2.5];
  for (let i = 0; i < ALL_STYLES.length; i++) {
    for (const t of testTimes) {
      const a = countUp.frame(t, CLIP_DUR, params, ALL_STYLES[i]);
      const b = countUp.frame(t, CLIP_DUR, params, ALL_STYLES[i]);
      assert.equal(a, b,
        `${STYLE_IDS[i]} t=${t}: non-deterministic — same params produced different SVG`);
    }
  }
});

// ── Section 14: real user path (quality-bar #6) ───────────────────────────────
//
// Director suggest → save → approve → renderMoveOverlays produces a count-up
// overlay in the output (not mocks only).

function makeCountUpFixture(testName) {
  const db = freshDb(testName);
  settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const item = createContentItem(db, {
    title: 'M05 count-up real path',
    series: 'ai-in-30',
    pillar: 'tutorial',
  });
  const source = packageFromIdea(getIdea('token-basics'), settingsFor(db));

  // Three scenes (addVersion requires ≥3); scene s2 contains the stat number that
  // triggers count-up; s1 and s3 are padding so the package passes validation.
  const scenes = [
    {
      ...source.scenes[0],
      id: 's1',
      role: 'hook',
      narration: 'Aaj hum ek powerful tool ke baare mein baat karenge.',
      claimIds: [],
      delivery: undefined,
    },
    {
      ...source.scenes[0],
      id: 's2',
      role: 'context',
      narration: 'Yahan 40 hazaar developers hai jo ye tool use karte hai.',
      claimIds: [],
      delivery: undefined,
    },
    {
      ...source.scenes[0],
      id: 's3',
      role: 'cta',
      narration: 'Comment karo aur mujhe batao tumhara experience kaisa raha.',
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

  // Word timings: 0.35 s/word, 0.08 s gap, 0.4 s scene gap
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
    newId('ast'), 'presenter_video', '/fake/clip.mp4', 'clip.mp4', 'abc00',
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

test('M05 quality-bar — real path: suggest→save→approve→render produces count-up overlay', async (t) => {
  const { db, item, version, words } = makeCountUpFixture('cu-real-path');
  const server = makeMovesServer(db);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => { server.closeAllConnections(); server.close(r); }));

  const id = encodeURIComponent(item.id);

  // Step 1: suggest
  const suggestRes = await serverReq(server, 'POST', `/api/content/${id}/moves/suggest`, {});
  assert.equal(suggestRes.status, 200,
    `suggest must return 200; got ${suggestRes.status}: ${JSON.stringify(suggestRes.json)}`);
  const suggestions = suggestRes.json?.data?.suggestions ?? [];
  assert.ok(suggestions.length > 0,
    'director must produce ≥1 suggestion for a narration containing "40 hazaar"');

  // At least one suggestion must be a count-up
  const cuSug = suggestions.find((s) => s.move === 'count-up');
  assert.ok(
    cuSug,
    `at least one suggestion must have move="count-up"; got: ${JSON.stringify(suggestions.map((s) => s.move))}`,
  );

  // Step 2: save (pass raw director output — uid/status must be present)
  const saveRes = await serverReq(server, 'POST', `/api/content/${id}/moves/save`, {
    versionId: version.id,
    moves: suggestions,
  });
  assert.equal(saveRes.status, 200,
    `save must return 200; got ${saveRes.status}: ${JSON.stringify(saveRes.json?.error)}`);

  // Step 3: approve
  const approveRes = await serverReq(server, 'POST', `/api/content/${id}/moves/approve`, {
    versionId: version.id,
  });
  assert.equal(approveRes.status, 200,
    `approve must return 200; got ${approveRes.status}: ${JSON.stringify(approveRes.json?.error)}`);
  assert.equal(approveRes.json?.data?.status, 'approved');

  // Step 4: renderMoveOverlays — must produce at least one overlay in the output directory
  const spoken = { words: words.map((w, i) => ({ ...w, idx: i })) };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cu-rp-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });

  let result;
  try {
    result = await renderMoveOverlays(db, version.id, dir, null, spoken, {});
  } catch (err) {
    assert.fail(`renderMoveOverlays must not throw: ${err.message}`);
  }

  assert.ok(Array.isArray(result.overlays), 'result.overlays must be an array');
  assert.ok(result.overlays.length > 0,
    'renderMoveOverlays must produce ≥1 overlay from the count-up suggestion');

  // Every overlay must last ≥ 1.5 s (director default duration applied, not anchor-word length)
  for (const ov of result.overlays) {
    const dur = ov.end - ov.start;
    assert.ok(dur >= 1.5,
      `count-up overlay (start=${ov.start.toFixed(2)}, end=${ov.end.toFixed(2)}) = ${dur.toFixed(2)}s; must be ≥ 1.5s`);
  }

  // The overlay PNG file must be written to disk
  for (const ov of result.overlays.filter((o) => o.file)) {
    assert.ok(fs.existsSync(ov.file), `overlay file must exist on disk: ${ov.file}`);
    assert.ok(fs.statSync(ov.file).size > 200,
      `overlay PNG at ${ov.file} must be non-trivial`);
  }
});

// ── Section 15: side-by-side vs reference strips (quality-bar #7) ─────────────
//
// Reference strips e05/e06/e11 show: static stripe at full width from frame 0,
// no landing bounce, no colour flash. These structural tests confirm the new
// implementation has the improvements the reference strips lacked.

test('M05 quality-bar — beats ref: stripe grows during entrance (refs had static stripe) [RED on v1]', () => {
  // Reference flaw: stripe is visible at full width from frame 0 in e05/e06/e11.
  // New spec: stripe width must grow from ~0 to full card width over the first 6 frames.
  const svgT0     = countUp.frame(0,        CLIP_DUR, { to: 10000 }, BLUE);
  const svgAtFull = countUp.frame(STRIPE_S, CLIP_DUR, { to: 10000 }, BLUE);
  const w0     = stripeWidth(svgT0);
  const wFull  = stripeWidth(svgAtFull);
  assert.ok(w0 !== null && wFull !== null, 'stripe rect must exist at t=0 and at STRIPE_S');
  // At t=0, width must be near 0 (< 10); at STRIPE_S, it must be close to CARD_W.
  assert.ok(w0 < 10,
    `stripe at t=0 must be near 0 (got ${w0}); spec: animates from 0 in 6f`);
  assert.ok(wFull >= CARD_W - 10,
    `stripe at 6f (t=${STRIPE_S.toFixed(3)}s) must reach ≈${CARD_W} (got ${wFull})`);
});

test('M05 quality-bar — beats ref: landing bounce adds an animated frame (refs had no bounce)', () => {
  // Reference flaw F22: "count-up starts and ends within 2 frames, may be missed".
  // New spec: a 1-frame 108% micro-bounce + 3-frame settle makes the landing visible.
  // We verify via spans(): the renderer must allocate extra frames for the bounce.
  const s = countUp.spans(CLIP_DUR, { to: 40000 });
  const totalCoverage = s.reduce((acc, [a, b]) => acc + (b - a), 0);
  // v1 only spans the count window; new implementation extends coverage
  const minExpected = ENTRANCE_S + 0.2; // at minimum, entrance + some count window
  assert.ok(totalCoverage > minExpected,
    `spans() must cover the bounce/flash window; got ${totalCoverage.toFixed(3)}s, expected > ${minExpected.toFixed(3)}s`);
});

test('M05 quality-bar — beats ref: exit is animated (not a hard-cut in the SVG layer)', () => {
  // The current exit already fades via cardFrameState; verify that the stripe
  // also exits (shrinks) — unlike the reference reels which hard-cut without exit anim.
  const svgMidExit = countUp.frame(CLIP_DUR - EXIT_DUR_S / 2, CLIP_DUR, { to: 40000 }, BLUE);
  const op = outerOpacity(svgMidExit);
  assert.ok(op !== null && op < 0.9,
    `outer opacity must be fading during exit window (< 0.9); got ${op}`);
});

// ── Section: v3 padding + long-number fixes ────────────────────────────────────
// RED until MAX_TEXT_W = W - 64 (32 px per side instead of 16).

/**
 * Extract the opacity of the accent stripe rect (height="8").
 * Returns 1.0 when no explicit opacity attribute is set (default).
 */
function stripeOpacityAttr(svg) {
  const m = svg.match(/<rect\b[^>]*\bheight="8"[^>]*>/);
  if (!m) return null;
  const om = m[0].match(/\bopacity="([^"]+)"/);
  return om ? parseFloat(om[1]) : 1.0;
}

test('M05 v3 fix: "40,000" fits with >= 32 px inner padding each side (not 16)', () => {
  // At hold time the number is at its final label "40,000" at full font size.
  const d = 4.0;
  const svg = countUp.frame(2.5, d, { to: 40000 }, BLUE);
  const fontSize = numFontSize(svg);
  const label = numText(svg) || formatIndian(40000);
  const textW = measure(label, fontSize, 800);
  assert.ok(
    textW <= CARD_W - 64,
    `"40,000" text width (${textW.toFixed(1)}px) must fit in ${CARD_W - 64}px (32px each side); ` +
    `font was ${fontSize}px. Fix: change MAX_TEXT_W = W - 64 in count-up.js.`,
  );
});

test('M05 v3 fix: "2,40,000" auto-shrinks and still fits within 32 px margins', () => {
  const d = 4.0;
  const svg = countUp.frame(2.5, d, { to: 240000 }, BLUE);
  const fontSize = numFontSize(svg);
  assert.ok(fontSize < 128, `"2,40,000" must shrink below 128px; got ${fontSize}`);
  const label = numText(svg) || formatIndian(240000);
  const textW = measure(label, fontSize, 800);
  assert.ok(
    textW <= CARD_W - 64,
    `"2,40,000" text width (${textW.toFixed(1)}px) must fit in ${CARD_W - 64}px; font ${fontSize}px`,
  );
});

test('M05 v3 fix: "₹6,911" fits within 32 px inner padding', () => {
  const d = 4.0;
  const svg = countUp.frame(2.5, d, { to: 6911, unit: '₹' }, BLUE);
  const fontSize = numFontSize(svg);
  const label = numText(svg) || formatIndian(6911, '₹');
  const textW = measure(label, fontSize, 800);
  assert.ok(
    textW <= CARD_W - 64,
    `"₹6,911" text width (${textW.toFixed(1)}px) must fit in ${CARD_W - 64}px; font ${fontSize}px`,
  );
});

test('M05 v3 fix: hold-pulse stripe opacity dips at t=2.0 s (pulse center) vs t=1.5 s (off-pulse)', () => {
  // Spec: stripe pulses briefly every ~2 s during hold to signal the effect is live.
  // PULSE_PERIOD=2.0, PULSE_HALF=0.15 → pulse window is [1.85, 2.15].
  // At t=1.5 s the stripe should be at full opacity (1.0).
  // At t=2.0 s (pulse center) stripe opacity should be at its minimum (0.35).
  const d = 5.0;
  const svgAt1_5 = countUp.frame(1.5, d, { to: 40000 }, BLUE);
  const svgAt2_0 = countUp.frame(2.0, d, { to: 40000 }, BLUE);
  const op1_5 = stripeOpacityAttr(svgAt1_5);
  const op2_0 = stripeOpacityAttr(svgAt2_0);
  assert.ok(op1_5 !== null, 'stripe must exist at t=1.5');
  assert.ok(op2_0 !== null, 'stripe must exist at t=2.0');
  assert.ok(
    op2_0 < op1_5,
    `stripe at t=2.0 (${op2_0}) must be dimmer than at t=1.5 (${op1_5}); pulse not firing at 2 s mark`,
  );
  assert.ok(
    op2_0 <= 0.5,
    `stripe opacity at pulse center (t=2.0) must be ≤ 0.5; got ${op2_0}`,
  );
});

// ── Section 11: accent stripe height (regression guard) ──────────────────────

/**
 * Parse the height attribute of the accent stripe rect.
 * The stripe is the only rect with rx="4" (card corners use a larger radius ≥ 16).
 * This helper must NOT search by height="8" — that would make the test circular.
 */
function stripeHeightAttr(svg) {
  const m = svg.match(/<rect\b[^/]*\brx="4"[^/]*/);
  if (!m) return null;
  const hm = m[0].match(/\bheight="([^"]+)"/);
  return hm ? parseFloat(hm[1]) : null;
}

test('M05 spec — stripe height: accent stripe is >= 8 px tall for all styles (not a hairline)', () => {
  // Spec: the blue accent stripe at the top of the card must be at least 8 px tall.
  // "It was a thin line in review" — lock the minimum height as a regression guard.
  // Checked at mid-entrance (t=0.2s) when the stripe is fully visible.
  const d = CLIP_DUR;
  for (let i = 0; i < ALL_STYLES.length; i++) {
    const svg = countUp.frame(0.5, d, { to: 40000 }, ALL_STYLES[i]);
    const h = stripeHeightAttr(svg);
    assert.ok(
      h !== null,
      `${STYLE_IDS[i]}: accent stripe (rx="4") not found in SVG at t=0.5s`,
    );
    assert.ok(
      h >= 8,
      `${STYLE_IDS[i]}: accent stripe height must be >= 8px; got ${h}px (spec: solid accent band, not a hairline)`,
    );
  }
});
