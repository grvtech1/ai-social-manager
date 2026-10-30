// Phase A.2: card-style signature fidelity — TDD (RED before GREEN).
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/moves-panel.test.js
//
// This file tests FIVE things:
//   1. styleTokens() in motion.js is extended to a fully-serializable token set
//      (panelKind, papers, outlineWidth, offsetSize, badges, highlight).
//   2. src/moves/shared/panel.js exposes panelPad, panelFilterDef, panelElements.
//   3. Every move draws its card through the panel helper so each style has a
//      recognisable signature in every frame.
//   4. size() accepts optional tokens and grows 18 px in each dimension for neo.
//   5. preview.js uses the full token set (not a bare accent colour).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');

// ── imports ───────────────────────────────────────────────────────────────────

const { styleTokens, DEPTH, DURATIONS, STAGGER, cardFrameState } = await import('../src/moves/shared/motion.js');
const { cardStyle }          = await import('../src/media/card-style.js');

// Imports for RC1/H1/H3 behavior tests.
const { freshDb, settingsFor } = await import('./helpers.js');
const { renderMoveOverlays }   = await import('../src/moves/index.js');
const { moveHash, moveCacheDir } = await import('../src/moves/cache.js');
const { MOVES_FPS }            = await import('../src/moves/engine-svg.js');
const { registry }             = await import('../src/moves/registry.js');
const { newId, nowIso }        = await import('../src/core/util.js');
const { paths, ensureDataDirs } = await import('../src/config.js');
const { renderMoveFrames }     = await import('../src/moves/engine-svg.js');
const { cacheHit, storeFrames } = await import('../src/moves/cache.js');

let noResvg = false;
try { await import('@resvg/resvg-js'); } catch { noResvg = true; }

// Panel helper — not yet written; these imports will throw until panel.js exists.
let panelPad, panelFilterDef, panelElements;
try {
  ({ panelPad, panelFilterDef, panelElements } = await import('../src/moves/shared/panel.js'));
} catch { /* panel.js not yet created — tests below will fail */ }

// Move modules
const { move: progressChip } = await import('../src/moves/lib/progress-chip.js');
const { move: countUp }      = await import('../src/moves/lib/count-up.js');
const { move: checklist }    = await import('../src/moves/lib/checklist.js');
const { move: stepCard }     = await import('../src/moves/lib/step-card.js');
const { move: workflowCard } = await import('../src/moves/lib/workflow-card.js');
const { measure: meas }      = await import('../src/moves/shared/metrics.js');

// Build token sets for all three styles.
const blueTokens = styleTokens(cardStyle('blue'));
const pinkTokens = styleTokens(cardStyle('pink'));
const neoTokens  = styleTokens(cardStyle('neo'));

// ── Section 1: styleTokens() extended fields ──────────────────────────────────

test('styleTokens blue — panelKind is "soft"', () => {
  assert.strictEqual(blueTokens.panelKind, 'soft');
});

test('styleTokens pink — panelKind is "gradient"', () => {
  assert.strictEqual(pinkTokens.panelKind, 'gradient');
});

test('styleTokens neo — panelKind is "outline-offset"', () => {
  assert.strictEqual(neoTokens.panelKind, 'outline-offset');
});

test('styleTokens neo — papers is the 4-colour array', () => {
  assert.deepStrictEqual(neoTokens.papers, ['#FFE14D', '#B8F5D2', '#FFC9E1', '#C7DBFF']);
});

test('styleTokens blue — papers is a 1-element array with the panel colour', () => {
  assert.ok(Array.isArray(blueTokens.papers), 'papers must be an array');
  assert.strictEqual(blueTokens.papers.length, 1);
});

test('styleTokens pink — papers is a 1-element array with the panel colour', () => {
  assert.ok(Array.isArray(pinkTokens.papers), 'papers must be an array');
  assert.strictEqual(pinkTokens.papers.length, 1);
});

test('styleTokens neo — outlineWidth is 8', () => {
  assert.strictEqual(neoTokens.outlineWidth, 8);
});

test('styleTokens neo — offsetSize is 18', () => {
  assert.strictEqual(neoTokens.offsetSize, 18);
});

test('styleTokens blue — outlineWidth is 0', () => {
  assert.strictEqual(blueTokens.outlineWidth, 0);
});

test('styleTokens blue — offsetSize is 0', () => {
  assert.strictEqual(blueTokens.offsetSize, 0);
});

test('styleTokens pink — outlineWidth is 0 and offsetSize is 0', () => {
  assert.strictEqual(pinkTokens.outlineWidth, 0);
  assert.strictEqual(pinkTokens.offsetSize, 0);
});

test('styleTokens — highlight is #FFD23F for all three styles', () => {
  assert.strictEqual(blueTokens.highlight, '#FFD23F');
  assert.strictEqual(pinkTokens.highlight, '#FFD23F');
  assert.strictEqual(neoTokens.highlight,  '#FFD23F');
});

test('styleTokens — badges is a non-empty array for all three styles', () => {
  assert.ok(Array.isArray(blueTokens.badges) && blueTokens.badges.length > 0);
  assert.ok(Array.isArray(pinkTokens.badges) && pinkTokens.badges.length > 0);
  assert.ok(Array.isArray(neoTokens.badges)  && neoTokens.badges.length  > 0);
});

test('styleTokens neo — badges[0].fill is #FFE14D (yellow)', () => {
  assert.strictEqual(neoTokens.badges[0].fill, '#FFE14D');
});

test('styleTokens — result is frozen and contains no functions', () => {
  assert.ok(Object.isFrozen(blueTokens), 'blue token set must be frozen');
  assert.ok(Object.isFrozen(pinkTokens), 'pink token set must be frozen');
  assert.ok(Object.isFrozen(neoTokens),  'neo token set must be frozen');
  for (const tokens of [blueTokens, pinkTokens, neoTokens]) {
    for (const v of Object.values(tokens)) {
      assert.notStrictEqual(typeof v, 'function', 'token values must not be functions');
    }
  }
});

// ── Section 2: panel.js helper module ────────────────────────────────────────

test('panel.js — panelPad() returns 0 for null', () => {
  assert.ok(panelPad, 'panel.js must export panelPad');
  assert.strictEqual(panelPad(null), 0);
});

test('panel.js — panelPad() returns 0 for soft/gradient', () => {
  assert.strictEqual(panelPad(blueTokens), 0);
  assert.strictEqual(panelPad(pinkTokens), 0);
});

test('panel.js — panelPad() returns 18 for outline-offset (neo)', () => {
  assert.strictEqual(panelPad(neoTokens), 18);
});

test('panel.js — panelFilterDef() returns empty string for neo', () => {
  assert.ok(panelFilterDef, 'panel.js must export panelFilterDef');
  assert.strictEqual(panelFilterDef(neoTokens, 'x-sh'), '');
});

test('panel.js — panelFilterDef() returns a filter with correct blue shadow colour', () => {
  const def = panelFilterDef(blueTokens, 'cu-sh');
  assert.ok(def.includes('<filter id="cu-sh"'), 'must produce a filter element with the given id');
  assert.ok(def.includes('feDropShadow'), 'must use feDropShadow');
  assert.ok(def.includes('#1C36D6'), 'blue filter must embed blue shadow colour');
});

test('panel.js — panelFilterDef() returns a filter with pink shadow colour', () => {
  const def = panelFilterDef(pinkTokens, 'pc-sh');
  assert.ok(def.includes('#5A0F45'), 'pink filter must embed pink shadow colour');
});

test('panel.js — panelElements() neo: beforeClip is the black offset shadow rect', () => {
  assert.ok(panelElements, 'panel.js must export panelElements');
  const { beforeClip } = panelElements(neoTokens, { x: 0, y: 0, w: 420, h: 220, r: 36, seed: 0 });
  assert.ok(beforeClip.length > 0, 'neo beforeClip must be non-empty');
  assert.ok(beforeClip.includes('fill="#111111"'), 'neo beforeClip must be black (#111111)');
  assert.ok(beforeClip.includes('x="18"'), 'neo offset rect must be at x=18');
  assert.ok(beforeClip.includes('y="18"'), 'neo offset rect must be at y=18');
});

test('panel.js — panelElements() neo seed 0 uses yellow paper #FFE14D', () => {
  const { background } = panelElements(neoTokens, { x: 0, y: 0, w: 420, h: 220, r: 36, seed: 0 });
  assert.ok(background.includes('#FFE14D'), 'seed-0 panel must use yellow paper');
  assert.ok(background.includes('stroke="#111111"'), 'neo panel must have black outline');
  assert.ok(background.includes('stroke-width="8"'), 'neo panel must have 8px outline');
});

test('panel.js — panelElements() neo seed 1 uses mint paper #B8F5D2', () => {
  const { background } = panelElements(neoTokens, { x: 0, y: 0, w: 420, h: 220, r: 36, seed: 1 });
  assert.ok(background.includes('#B8F5D2'), 'seed-1 panel must use mint paper');
});

test('panel.js — panelElements() blue beforeClip is empty', () => {
  const { beforeClip } = panelElements(blueTokens, { x: 0, y: 0, w: 420, h: 220, r: 36, filterId: 't-sh' });
  assert.strictEqual(beforeClip, '');
});

test('panel.js — panelElements() blue background uses filter and white fill', () => {
  const { background } = panelElements(blueTokens, { x: 0, y: 0, w: 420, h: 220, r: 36, filterId: 't-sh' });
  assert.ok(background.includes('filter="url(#t-sh)"'), 'blue background must reference shadow filter');
  assert.ok(background.includes('fill="#FFFFFF"'), 'blue background must use white fill');
});

// ── Section 3: move frame signatures per style ────────────────────────────────
//
// After the refactor, each move draws its panel through panel.js.
//
//   neo   — frame must contain: black offset shadow rect + seeded paper fill + stroke-width="8"
//   pink  — frame must contain: pink flood-color (#5A0F45 in feDropShadow)
//   blue  — frame must contain: blue flood-color (#1C36D6 in feDropShadow)

function settled(moveObj, tokens, extraParams = {}) {
  return moveObj.frame(0.5, 2.0, { ...moveObj.defaults, ...extraParams }, tokens);
}

// ── 3a: count-up ─────────────────────────────────────────────────────────────

test('count-up neo — frame contains black offset shadow rect', () => {
  const f = settled(countUp, neoTokens, { from: 0, to: 100 });
  assert.ok(f.includes('fill="#111111"'), 'neo count-up must have black offset shadow rect');
});

test('count-up neo — frame uses seeded paper (not white) as primary panel rect', () => {
  const f = settled(countUp, neoTokens, { from: 0, to: 100 });
  // After refactor: primary panel has a bright paper colour (one of the 4 neo papers).
  // Old code: <rect ... fill="#FFFFFF" rx="36"> was the only panel rect.
  // New code: primary panel is seeded paper; white must NOT appear as panel bg.
  const hasNeoPaper = neoTokens.papers.some((p) => f.includes(`fill="${p}"`));
  assert.ok(hasNeoPaper, 'neo count-up must use a seeded paper colour for the panel');
});

test('count-up neo — frame has stroke-width="8" for black outline', () => {
  const f = settled(countUp, neoTokens, { from: 0, to: 100 });
  assert.ok(f.includes('stroke-width="8"'), 'neo count-up must have 8px black outline');
});

test('count-up pink — frame contains pink shadow flood-color #5A0F45', () => {
  const f = settled(countUp, pinkTokens, { from: 0, to: 100 });
  assert.ok(f.includes('#5A0F45'), 'pink count-up must embed pink shadow colour');
});

test('count-up blue — frame contains blue shadow flood-color #1C36D6', () => {
  const f = settled(countUp, blueTokens, { from: 0, to: 100 });
  assert.ok(f.includes('#1C36D6'), 'blue count-up must embed blue shadow colour');
});

// ── 3b: progress-chip ─────────────────────────────────────────────────────────
// progress-chip is accent-coloured (pill shape); neo still gets the hard offset rect.

test('progress-chip neo — frame contains black offset shadow rect', () => {
  const f = settled(progressChip, neoTokens, { current: 2, total: 5 });
  assert.ok(f.includes('fill="#111111"'), 'neo progress-chip must have black offset element');
});

test('progress-chip neo — frame has stroke-width="8"', () => {
  const f = settled(progressChip, neoTokens, { current: 2, total: 5 });
  assert.ok(f.includes('stroke-width="8"'), 'neo progress-chip must have 8px outline');
});

test('progress-chip pink — frame contains pink shadow colour #5A0F45', () => {
  const f = settled(progressChip, pinkTokens, { current: 2, total: 5 });
  assert.ok(f.includes('#5A0F45'), 'pink progress-chip must reference pink shadow colour');
});

test('progress-chip blue — frame contains blue shadow colour #1C36D6', () => {
  const f = settled(progressChip, blueTokens, { current: 2, total: 5 });
  assert.ok(f.includes('#1C36D6'), 'blue progress-chip must reference blue shadow colour');
});

// M06 regression: neo shadow rect must be INSIDE the outer opacity group (review M06 MEDIUM fix).
// Before the fix the hard-offset shadow rect was a sibling outside the outer <g opacity>,
// so it remained visible (~25-40% apparent opacity) at t=0 even when the main group was near-zero.
test('progress-chip neo — outer group opacity < 0.15 at t=0 (quality bar)', () => {
  const svg = progressChip.frame(0, 3.0, { current: 2, total: 5, label: 'Step' }, neoTokens);
  const m = svg.match(/<g\s[^>]*opacity="([0-9.]+)"/);
  assert.ok(m !== null, 'outer <g> must carry an opacity attribute at t=0');
  const op = parseFloat(m[1]);
  assert.ok(op < 0.15,
    `neo outer-group opacity at t=0 must be < 0.15 (got ${op}); chip must fade from near-zero on entrance`);
});

test('progress-chip neo — hard-offset shadow rect is inside the outer opacity group (M06 regression)', () => {
  // Structural check: the shadow rect (fill="#111111") must appear AFTER the outer <g opacity=
  // in the SVG string, meaning it is a child of the opacity-controlled group.
  // If it were a sibling before that group it would remain fully visible at t=0.
  const svg = progressChip.frame(0, 3.0, { current: 2, total: 5, label: 'Step' }, neoTokens);
  const outerGIdx    = svg.indexOf('<g opacity=');
  const shadowRectIdx = svg.indexOf('fill="#111111"');
  assert.ok(outerGIdx !== -1, 'SVG must contain an outer <g opacity=...> element');
  assert.ok(shadowRectIdx !== -1, 'neo SVG must contain the black shadow rect (fill="#111111")');
  assert.ok(shadowRectIdx > outerGIdx,
    'neo shadow rect must appear AFTER the outer <g opacity= tag — it must be inside the opacity group, not a sibling outside it');
});

// ── 3c: checklist ─────────────────────────────────────────────────────────────

test('checklist neo — frame contains black offset shadow rect', () => {
  const f = settled(checklist, neoTokens, { items: ['Step 1', 'Step 2'], done: 1 });
  assert.ok(f.includes('fill="#111111"'), 'neo checklist must have black offset shadow rect');
});

test('checklist neo — frame has stroke-width="8"', () => {
  const f = settled(checklist, neoTokens, { items: ['Step 1', 'Step 2'], done: 1 });
  assert.ok(f.includes('stroke-width="8"'), 'neo checklist must have 8px outline');
});

test('checklist pink — frame contains pink shadow colour #5A0F45', () => {
  const f = settled(checklist, pinkTokens, { items: ['Step 1', 'Step 2'], done: 1 });
  assert.ok(f.includes('#5A0F45'), 'pink checklist must reference pink shadow colour');
});

test('checklist blue — frame contains blue shadow colour #1C36D6', () => {
  const f = settled(checklist, blueTokens, { items: ['Step 1', 'Step 2'], done: 1 });
  assert.ok(f.includes('#1C36D6'), 'blue checklist must reference blue shadow colour');
});

// ── 3d: step-card ─────────────────────────────────────────────────────────────

test('step-card neo — frame contains black offset shadow rect', () => {
  const f = settled(stepCard, neoTokens, { step: 1, total: 3, title: 'Open app', body: 'Tap it' });
  assert.ok(f.includes('fill="#111111"'), 'neo step-card must have black offset shadow rect');
});

test('step-card neo — frame has stroke-width="8"', () => {
  const f = settled(stepCard, neoTokens, { step: 1, total: 3, title: 'Open app', body: 'Tap it' });
  assert.ok(f.includes('stroke-width="8"'), 'neo step-card must have 8px outline');
});

test('step-card pink — frame contains pink shadow colour #5A0F45', () => {
  const f = settled(stepCard, pinkTokens, { step: 1, total: 3, title: 'Open app', body: 'Tap it' });
  assert.ok(f.includes('#5A0F45'), 'pink step-card must reference pink shadow colour');
});

test('step-card blue — frame contains blue shadow colour #1C36D6', () => {
  const f = settled(stepCard, blueTokens, { step: 1, total: 3, title: 'Open app', body: 'Tap it' });
  assert.ok(f.includes('#1C36D6'), 'blue step-card must reference blue shadow colour');
});

// ── 3e: workflow-card ─────────────────────────────────────────────────────────

test('workflow-card neo — frame contains black offset shadow rect', () => {
  const f = settled(workflowCard, neoTokens, { steps: ['Input', 'Process', 'Output'] });
  assert.ok(f.includes('fill="#111111"'), 'neo workflow-card must have black offset shadow rect');
});

test('workflow-card neo — frame has stroke-width="8"', () => {
  const f = settled(workflowCard, neoTokens, { steps: ['Input', 'Process', 'Output'] });
  assert.ok(f.includes('stroke-width="8"'), 'neo workflow-card must have 8px outline');
});

test('workflow-card pink — frame contains pink shadow colour #5A0F45', () => {
  const f = settled(workflowCard, pinkTokens, { steps: ['Input', 'Process', 'Output'] });
  assert.ok(f.includes('#5A0F45'), 'pink workflow-card must reference pink shadow colour');
});

test('workflow-card blue — frame contains blue shadow colour #1C36D6', () => {
  const f = settled(workflowCard, blueTokens, { steps: ['Input', 'Process', 'Output'] });
  assert.ok(f.includes('#1C36D6'), 'blue workflow-card must reference blue shadow colour');
});

// ── Section 4: size() accounts for neo offset shadow ─────────────────────────

function assertNeoSizeBigger(moveObj, extraParams = {}) {
  const blueSize = moveObj.size({ ...moveObj.defaults, ...extraParams }, blueTokens);
  const neoSize  = moveObj.size({ ...moveObj.defaults, ...extraParams }, neoTokens);
  assert.strictEqual(neoSize.w, blueSize.w + 18, `${moveObj.id} neo width = blue + 18`);
  assert.strictEqual(neoSize.h, blueSize.h + 18, `${moveObj.id} neo height = blue + 18`);
}

test('progress-chip size() — neo is 18px wider and taller than blue', () => {
  assertNeoSizeBigger(progressChip, { current: 1, total: 5 });
});

test('count-up size() — neo is 18px wider and taller than blue', () => {
  assertNeoSizeBigger(countUp, { from: 0, to: 100 });
});

test('checklist size() — neo is 18px wider and taller than blue', () => {
  assertNeoSizeBigger(checklist, { items: ['A', 'B'] });
});

test('step-card size() — neo is 18px wider and taller than blue', () => {
  assertNeoSizeBigger(stepCard, { step: 1, total: 3, title: 'T', body: 'B' });
});

test('workflow-card size() — neo is 18px wider and taller than blue', () => {
  assertNeoSizeBigger(workflowCard, { steps: ['A', 'B'] });
});

test('size() — null tokens returns base dimensions (backwards compat)', () => {
  const base     = countUp.size({ from: 0, to: 100 });
  const withNull = countUp.size({ from: 0, to: 100 }, null);
  assert.strictEqual(withNull.w, base.w);
  assert.strictEqual(withNull.h, base.h);
});

// ── Section 5: neo SVG canvas dimensions match size() ─────────────────────────

test('count-up neo — SVG width attribute equals size() neo width', () => {
  const { w } = countUp.size({ from: 0, to: 100 }, neoTokens);
  const f = settled(countUp, neoTokens, { from: 0, to: 100 });
  const match = f.match(/<svg[^>]+width="(\d+)"/);
  assert.ok(match, 'SVG must have a width attribute');
  assert.strictEqual(Number(match[1]), w, `SVG width must be ${w} for neo`);
});

test('count-up blue — SVG width attribute equals size() blue width', () => {
  const { w } = countUp.size({ from: 0, to: 100 }, blueTokens);
  const f = settled(countUp, blueTokens, { from: 0, to: 100 });
  const match = f.match(/<svg[^>]+width="(\d+)"/);
  assert.ok(match, 'SVG must have a width attribute');
  assert.strictEqual(Number(match[1]), w, `SVG width must be ${w} for blue`);
});

// ── Section 6: backwards compat — raw cardStyle object still works ─────────────

test('count-up — frame does not throw with a raw cardStyle object', () => {
  const rawStyle = cardStyle('blue');
  let f;
  assert.doesNotThrow(() => {
    f = countUp.frame(0.5, 2.0, { from: 0, to: 100 }, rawStyle);
  });
  assert.ok(f && f.startsWith('<svg'), 'frame must return an SVG string');
});

test('count-up — size() still works with 1-arg legacy call', () => {
  const sz = countUp.size({ from: 0, to: 100 });
  assert.ok(sz.w > 0 && sz.h > 0);
});

// ── Section 7: preview.js source — uses token set, not hard-coded accent ──────

test('preview.js — does not use the old hard-coded #1C36D6 accent fallback', () => {
  const src = fs.readFileSync(path.join(ROOT, 'public/js/moves/preview.js'), 'utf8');
  const oldPattern = /mod\.frame\([^)]*accent[^)]*#?1C36D6/;
  assert.ok(!oldPattern.test(src), 'preview.js must not use the hard-coded #1C36D6 accent fallback');
});

test('preview.js — passes a token set (styleTokens / tokens) to mod.frame()', () => {
  const src = fs.readFileSync(path.join(ROOT, 'public/js/moves/preview.js'), 'utf8');
  assert.ok(
    src.includes('styleTokens') || src.includes('tokens'),
    'preview.js must reference styleTokens or tokens when calling mod.frame()',
  );
});

// ── Section 8: Issue 2 — neo outline must not be covered by accent stripe ──────
// The accent stripe must be inset by outlineWidth (8px) so the black outline
// runs unbroken around the full perimeter of the neo card.

test('count-up neo — accent stripe is inset; does not start at y=0', () => {
  // At mid-frame, count-up neo should NOT have a rect at y="0" with height="8" in accent colour.
  // Instead the stripe should be inset so the 8px black outline is unbroken.
  const f = settled(countUp, neoTokens, { from: 0, to: 100 });
  // Find any rect with y="0" and height="8" — that would cover the top outline.
  const coveringTop = /<rect[^>]+y="0"[^>]+height="8"[^>]*\/?>/g;
  const coveringTop2 = /<rect[^>]+height="8"[^>]+y="0"[^>]*\/?>/g;
  const hasTopCovering = coveringTop.test(f) || coveringTop2.test(f);
  assert.ok(!hasTopCovering,
    'count-up neo: accent stripe must NOT start at y="0" — it covers the black outline');
});

test('count-up neo — accent stripe is present and inset by outlineWidth', () => {
  const f = settled(countUp, neoTokens, { from: 0, to: 100 });
  // The inset stripe should have y="8" (outlineWidth) and x="8"
  const insetStripe = /<rect[^>]+y="8"[^>]+height="8"[^>]*\/?>/g;
  const insetStripe2 = /<rect[^>]+height="8"[^>]+y="8"[^>]*\/?>/g;
  const hasInset = insetStripe.test(f) || insetStripe2.test(f);
  assert.ok(hasInset,
    'count-up neo: accent stripe must be inset to y="8" so the black outline is visible at the top');
});

test('checklist neo — accent stripe is inset; does not start at y=0', () => {
  const f = settled(checklist, neoTokens, { items: ['A', 'B'], done: 1 });
  const coveringTop = /<rect[^>]+y="0"[^>]+height="8"[^>]*\/?>/g;
  const coveringTop2 = /<rect[^>]+height="8"[^>]+y="0"[^>]*\/?>/g;
  const hasTopCovering = coveringTop.test(f) || coveringTop2.test(f);
  assert.ok(!hasTopCovering,
    'checklist neo: accent stripe must NOT start at y="0" — it covers the black outline');
});

// ── Section 9: Issue 1 — card entrance animation ───────────────────────────────
// The card panel must animate IN (not appear instantly):
//   - At t=0, the outer group is near-transparent (opacity ~0)
//   - Scale starts at 0.9 (not 0.5), pops via Pop easing to 1.0
//   - By t = DURATIONS.short + 2f the card is fully opaque
//   - Exit: the outer group has a non-zero translateY (6px slide-down)

// Helper: extract a numeric scale value from an SVG transform string.
function extractScale(svg) {
  // Matches scale(N) or scale(N, N)
  const m = svg.match(/scale\(([0-9.]+)/);
  return m ? parseFloat(m[1]) : null;
}
// Helper: extract opacity attribute of the outermost <g>.
function extractOpacity(svg) {
  // Matches the first <g opacity="N">
  const m = svg.match(/<g\s[^>]*opacity="([0-9.]+)"/);
  return m ? parseFloat(m[1]) : null;
}
// Helper: extract translateY from transform string.
function extractTranslateY(svg) {
  // The composite transform: translate(cx,cy) scale(S) translate(-cx,-cy) translateY(N)
  // For exit slide: we look for a translateY amount embedded in the outer group transform.
  // The exit adds a delta-Y to the translate. Extract the first translate(X,Y) argument.
  const m = svg.match(/translate\([0-9.-]+,([0-9.-]+)\)/);
  return m ? parseFloat(m[1]) : null;
}

test('count-up — at t=0 card is near-transparent (opacity ~0)', () => {
  const f = countUp.frame(0, 2.0, { from: 0, to: 100 }, blueTokens);
  const opacity = extractOpacity(f);
  assert.ok(opacity !== null, 'outer <g> must have an opacity attribute');
  assert.ok(opacity < 0.05,
    `opacity at t=0 must be near 0; got ${opacity}`);
});

// M05 v2: entrance scale starts at 0.5 — this is an INTENTIONAL override of the
// shared card-panel standard (0.85–0.92) documented in the add-a-move checklist.
// Rationale: count-up uses a dramatic "zoom-in from half-size" entrance so the hero
// number feels like it pops into existence; the standard gentle-pop (0.9) is too
// subtle for a full-screen metric reveal.  The override is canonical for M05 only;
// all other moves must still satisfy the 0.85–0.92 standard.
// Acceptance test 'M05 spec — entrance: outer scale at t=0 is 0.5 ± 0.1' is the authoritative check.
test('count-up — at t=0 card scale starts at 0.5 (v2 spec)', () => {
  const f = countUp.frame(0, 2.0, { from: 0, to: 100 }, blueTokens);
  const sc = extractScale(f);
  assert.ok(sc !== null, 'outer <g> must have a scale transform');
  assert.ok(sc >= 0.4 && sc <= 0.6,
    `scale at t=0 must be ≈0.5 (between 0.4 and 0.6); got ${sc}`);
});

test('count-up — fully opaque by t = DURATIONS.short + 2 frames', () => {
  const arrivalT = DURATIONS.short + 2 / 30;
  const f = countUp.frame(arrivalT, 2.0, { from: 0, to: 100 }, blueTokens);
  const opacity = extractOpacity(f);
  assert.ok(opacity !== null, 'outer <g> must have an opacity attribute');
  assert.ok(opacity > 0.95,
    `opacity at t=${arrivalT.toFixed(3)} must be ≥ 0.95; got ${opacity}`);
});

test('count-up exit — outer group Y translate is larger during exit than during hold', () => {
  // During hold (mid-card): the outer group translate-Y equals the card centre (H/2 = 110).
  // During exit: a slide-down adds delta-Y, so translate-Y grows beyond 110.
  // We compare hold vs last 0.05 s of clip.
  const d = 2.0;
  const holdT = d * 0.5; // mid-hold
  const exitT = d - 0.05;
  const fHold = countUp.frame(holdT, d, { from: 0, to: 100 }, blueTokens);
  const fExit = countUp.frame(exitT, d, { from: 0, to: 100 }, blueTokens);
  const yHold = fHold.match(/<g\s[^>]*transform="translate\([0-9.-]+,([0-9.-]+)\)/)?.[1];
  const yExit = fExit.match(/<g\s[^>]*transform="translate\([0-9.-]+,([0-9.-]+)\)/)?.[1];
  assert.ok(yHold != null && yExit != null, 'outer <g> must have a translate transform in both frames');
  assert.ok(parseFloat(yExit) > parseFloat(yHold) + 3,
    `exit translateY (${yExit}) must be > holdY (${yHold}) + 3 for the 6px slide-down`);
});

// ── Section 10: Phase A.4 — panel entrance on all moves ───────────────────────

// Issue 1: checklist and step-card must have popIn panel entrance (opacity 0 at t=0, scale ~0.9)

test('checklist — at t=0 outer group is near-transparent (opacity < 0.05)', () => {
  const f = checklist.frame(0, 2.0, { items: ['A'] }, blueTokens);
  const op = extractOpacity(f);
  assert.ok(op !== null, 'outer <g> must have an opacity attribute');
  assert.ok(op < 0.05, `checklist opacity at t=0 must be < 0.05; got ${op}`);
});

test('step-card — at t=0 outer group is near-transparent (opacity < 0.05)', () => {
  const f = stepCard.frame(0, 2.0, { step: 1, label: 'Test' }, blueTokens);
  const op = extractOpacity(f);
  assert.ok(op !== null, 'outer <g> must have an opacity attribute');
  assert.ok(op < 0.05, `step-card opacity at t=0 must be < 0.05; got ${op}`);
});

test('checklist — at t=0 outer group has scale ~0.9 (popIn entrance)', () => {
  const f = checklist.frame(0, 2.0, { items: ['A'] }, blueTokens);
  const sc = extractScale(f);
  assert.ok(sc !== null, 'outer <g> must have a scale transform');
  assert.ok(sc >= 0.85 && sc <= 0.92,
    `checklist scale at t=0 must be ~0.9 (0.85–0.92); got ${sc}`);
});

test('step-card — at t=0 outer group has scale ~0.9 (popIn entrance)', () => {
  const f = stepCard.frame(0, 2.0, { step: 1, label: 'Test' }, blueTokens);
  const sc = extractScale(f);
  assert.ok(sc !== null, 'outer <g> must have a scale transform');
  assert.ok(sc >= 0.85 && sc <= 0.92,
    `step-card scale at t=0 must be ~0.9 (0.85–0.92); got ${sc}`);
});

test('workflow-card exit — outer group Y translate is larger during exit than during hold', () => {
  const d = 2.0;
  const holdT = d * 0.5;
  const exitT = d - 0.05;
  const params = { steps: ['A', 'B', 'C'] };
  const fHold = workflowCard.frame(holdT, d, params, blueTokens);
  const fExit = workflowCard.frame(exitT, d, params, blueTokens);
  const yHold = fHold.match(/<g\s[^>]*opacity="[^"]*"\s+transform="translate\([0-9.-]+,([0-9.-]+)\)/)?.[1];
  const yExit = fExit.match(/<g\s[^>]*opacity="[^"]*"\s+transform="translate\([0-9.-]+,([0-9.-]+)\)/)?.[1];
  assert.ok(yHold != null && yExit != null,
    `outer <g> must have transform in both frames; hold=${yHold} exit=${yExit}`);
  assert.ok(parseFloat(yExit) > parseFloat(yHold) + 3,
    `workflow-card exit translateY (${yExit}) must be > hold (${yHold}) + 3 for slide-down`);
});

// Issue 2: card size must hug content

test('checklist — text font-size in SVG is ≥ 42px (legible, not tiny)', () => {
  const f = checklist.frame(0.5, 2.0, { items: ['Login mat karo', 'Card details mat dena'] }, blueTokens);
  // Find the item text font-size (not the header or disc)
  const fontSizes = [...f.matchAll(/font-size="(\d+)"/g)].map(m => parseInt(m[1]));
  const maxSize = Math.max(...fontSizes);
  assert.ok(maxSize >= 42,
    `checklist text font-size must be ≥ 42; found sizes: ${fontSizes.join(', ')}`);
});

test('step-card — size().w for short label is ≤ 600 (tight, not fixed 860)', () => {
  const sz = stepCard.size({ step: 2, total: 5, label: 'Prompt likho' }, blueTokens);
  assert.ok(sz.w <= 600,
    `step-card width for short label should be ≤ 600; got ${sz.w} (fixed 860 detected)`);
});

test('step-card — label text fills ≥ 55% of card inner width', () => {
  const params = { step: 2, total: 5, label: 'Prompt likho' };
  const sz = stepCard.size(params, blueTokens);
  // BADGE_W=168, gap=24, right-pad=16
  const innerW = sz.w - 168 - 24 - 16;
  // measure label at the font that the move would auto-fit to (start 56, shrink)
  let labelSize = 56;
  while (labelSize > 28 && meas('Prompt likho', labelSize, 400) > innerW) {
    labelSize -= 2;
  }
  const labelW = meas('Prompt likho', labelSize, 400);
  const ratio = labelW / innerW;
  assert.ok(ratio >= 0.55,
    `label text (${labelW}px) must fill ≥ 55% of inner width (${innerW}px); ratio=${ratio.toFixed(2)}`);
});

// ── Section: Phase A.5 bug fixes (RED→GREEN TDD) ─────────────────────────────

// ── C1: version checks (updated for batch-1 bumps) ───────────────────────────

test('C1: progress-chip.version is 2', () => {
  assert.strictEqual(progressChip.version, 2);
});

test('C1: count-up.version is 3', () => {
  assert.strictEqual(countUp.version, 3);
});

test('C1: checklist.version is 2', () => {
  assert.strictEqual(checklist.version, 2);
});

test('C1: step-card.version is 2', () => {
  assert.strictEqual(stepCard.version, 2);
});

test('C1: workflow-card.version is 2', () => {
  assert.strictEqual(workflowCard.version, 2);
});

// ── H1: renderMoveOverlays with neo style must use tokens (not raw cardStyle) ─

test('H1: renderMoveOverlays with neo style uses styleTokens — overlay hash matches token-based hash', async (t) => {
  // This is the real-function behavior test replacing the source-grep test.
  // Pre-seed the cache so renderMoveFrames (resvg) is bypassed.
  ensureDataDirs();
  const db = freshDb('h1-neo-hash');
  db.exec(`CREATE TABLE IF NOT EXISTS move_timelines (
    id TEXT PRIMARY KEY, content_id TEXT NOT NULL, version_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft', director TEXT,
    moves_json TEXT NOT NULL DEFAULT '[]', checks_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`);
  // renderMoveOverlays merges mod.defaults into params; replicate that here.
  const savedParams = { from: 0, to: 100 };
  const dur = 2.5;
  const neoTok = styleTokens(cardStyle('neo'));
  const mergedParams = { ...countUp.defaults, ...savedParams };
  const expectedSize = countUp.size(mergedParams, neoTok);
  const expectedHash = moveHash(countUp.id, countUp.version, mergedParams, expectedSize, MOVES_FPS, neoTok, dur);
  // Pre-seed cache so renderMoveFrames is skipped (cache hit path).
  const cacheDir = moveCacheDir(expectedHash);
  fs.mkdirSync(cacheDir, { recursive: true });
  const dummyPng = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0, 144, 119, 83, 222, 0, 0, 0, 12, 73, 68, 65, 84, 8, 215, 99, 248, 207, 192, 0, 0, 0, 2, 0, 1, 228, 33, 188, 51, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]);
  fs.writeFileSync(path.join(cacheDir, `mv_${expectedHash}_0000.png`), dummyPng);
  fs.writeFileSync(path.join(cacheDir, 'meta.json'), JSON.stringify({ stored: nowIso() }));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-h1-'));
  t.after(() => { try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {} });
  // Insert approved timeline
  const spoken = { words: [{ idx: 0, text: 'Test', start: 0, end: 0.4 }] };
  db.run(`INSERT INTO move_timelines VALUES (?,?,?,?,?,?,?,?,?)`,
    newId('mt'), 'c1', 'v1', 'approved', 'baseline',
    JSON.stringify([{
      uid: 'mv1', move: 'count-up', moveVersion: 2,
      anchor: { wordIdx: 0, phrase: 'Test' }, params: savedParams, place: { zone: 'top', layer: 0 },
      status: 'keep', duration: dur, rules: [],
      start: 0, end: dur,
    }]), '[]', nowIso(), nowIso(),
  );
  // Call with raw neo cardStyle — H1 fix converts it to tokens internally
  const { overlays } = await renderMoveOverlays(db, 'v1', tmpDir, null, spoken, cardStyle('neo'));
  assert.ok(overlays.length > 0, 'overlay must be produced (move not dropped)');
  assert.ok(
    overlays[0].sequence.pattern.includes(expectedHash),
    `overlay hash must match token-based computation; pattern=${overlays[0].sequence.pattern}, expected hash=${expectedHash}`,
  );
});

test('H1: frame() with raw neo cardStyle lacks stroke-width="8"; tokens produce it', () => {
  const rawNeo = cardStyle('neo');
  assert.strictEqual(rawNeo.panelKind, undefined, 'raw cardStyle must not have panelKind');
  const svgRaw = countUp.frame(0.4, 2.0, { from: 0, to: 100, label: '' }, rawNeo);
  assert.ok(!svgRaw.includes('stroke-width="8"'),
    'raw neo style must NOT produce stroke-width="8"');
  const svgTok = countUp.frame(0.4, 2.0, { from: 0, to: 100, label: '' }, neoTokens);
  assert.ok(svgTok.includes('stroke-width="8"'), 'neo tokens must produce stroke-width="8"');
});

// ── H2: checklist.size() must not throw for null/empty params ────────────────

test('H2: checklist.size(null) does not throw (was ReferenceError: ROW_H_1L)', () => {
  assert.doesNotThrow(() => checklist.size(null));
});

test('H2: checklist.size({}) does not throw', () => {
  assert.doesNotThrow(() => checklist.size({}));
});

test('H2: checklist.size({items:[]}) does not throw', () => {
  assert.doesNotThrow(() => checklist.size({ items: [] }));
});

// ── H3: timeline.styleTokens kept separate — localMoves stays clean ──────────

test('H3: localMoves must equal timeline.moves exactly — dirty=false at load', () => {
  // RC2 fix: styleTokens must NOT be injected into localMoves (would cause dirty=true at load
  // and pollute save payloads). Instead, timelineTokens is a separate variable.
  const timeline = {
    moves: [{ uid: 'a', move: 'count-up', params: { from: 0, to: 100 }, status: 'keep' }],
    styleTokens: neoTokens,
  };
  // Simulate the fixed loadTimeline logic:
  const timelineTokens = timeline.styleTokens ?? null;
  const localMoves = JSON.parse(JSON.stringify(timeline.moves ?? []));
  // Tokens are available separately
  assert.strictEqual(timelineTokens?.panelKind, 'outline-offset', 'timelineTokens must carry panelKind');
  // localMoves must be a clean clone with no extra fields
  assert.ok(!('styleTokens' in localMoves[0]),
    'localMoves entries must NOT carry styleTokens (dirty-check and save-payload safety)');
  const dirty = JSON.stringify(localMoves) !== JSON.stringify(timeline.moves ?? []);
  assert.equal(dirty, false, 'dirty must be false at load when styleTokens is kept separate');
});

// ── M1: cardFrameState must not return NaN when entranceDur=0 ────────────────

test('M1: cardFrameState(0, 2, 0, 0.2) returns finite values when entranceDur=0', () => {
  const state = cardFrameState(0, 2, 0, 0.2);
  assert.ok(Number.isFinite(state.opacity),    `opacity must be finite; got ${state.opacity}`);
  assert.ok(Number.isFinite(state.scale),      `scale must be finite; got ${state.scale}`);
  assert.ok(Number.isFinite(state.exitDeltaY), `exitDeltaY must be finite; got ${state.exitDeltaY}`);
});

test('M1: cardFrameState(0.5, 2, 0, 0.2) with entranceDur=0 returns opacity=1, scale=1', () => {
  const state = cardFrameState(0.5, 2, 0, 0.2);
  assert.strictEqual(state.opacity, 1, 'entranceDur=0 means card is fully visible at all times');
  assert.strictEqual(state.scale, 1,   'entranceDur=0 means card is at full scale at all times');
});

// ── L1: panelFilterDef must reject filterId containing injection characters ───

test('L1: panelFilterDef throws for filterId containing "<" (prevents SVG id injection)', () => {
  assert.throws(
    () => panelFilterDef(blueTokens, '<evil>'),
    (err) => err instanceof Error,
    'filterId with < must throw to prevent SVG injection (L1 fix)',
  );
});

test('L1: panelFilterDef accepts a valid filterId matching [A-Za-z0-9_-]+', () => {
  assert.doesNotThrow(
    () => panelFilterDef(blueTokens, 'shadow-1'),
    'valid alphanumeric/dash filterId must not throw',
  );
});

// ── RC1: version-fallback for backward-compatible timeline rendering ──────────

// Helper for RC1 tests
function makeRcDb(name) {
  const db = freshDb(name);
  db.exec(`CREATE TABLE IF NOT EXISTS move_timelines (
    id TEXT PRIMARY KEY, content_id TEXT NOT NULL, version_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft', director TEXT,
    moves_json TEXT NOT NULL DEFAULT '[]', checks_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`);
  return db;
}

async function runRcOverlays(db, versionId, movesJson, style) {
  ensureDataDirs();
  db.run(`INSERT INTO move_timelines VALUES (?,?,?,?,?,?,?,?,?)`,
    newId('mt'), 'c1', versionId, 'approved', 'baseline', movesJson, '[]', nowIso(), nowIso(),
  );
  const spoken = { words: [{ idx: 0, text: 'Test', start: 0, end: 0.4 }] };
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-rc-'));
  try {
    return await renderMoveOverlays(db, versionId, tmpDir, null, spoken, style ?? {});
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

test('RC1(a): item with moveVersion=1 renders with the current v2 module (no "not registered" error)', { skip: noResvg }, async () => {
  const db = makeRcDb('rc1a');
  const moves = JSON.stringify([{
    uid: 'mv1', move: 'count-up', moveVersion: 1,
    anchor: { wordIdx: 0, phrase: 'Test' }, params: { from: 0, to: 10, label: '' },
    place: { zone: 'top', layer: 0 }, status: 'keep', duration: 2.5, rules: [],
    start: 0, end: 2.5,
  }]);
  const { overlays, moveQcWarning } = await runRcOverlays(db, 'v1', moves, {});
  assert.ok(overlays.length > 0,
    `moveVersion=1 must render with v2 module (not be dropped); warning=${moveQcWarning}`);
});

test('RC1(b): item without moveVersion renders using the latest registered module', { skip: noResvg }, async () => {
  const db = makeRcDb('rc1b');
  const moves = JSON.stringify([{
    uid: 'mv2', move: 'count-up', // no moveVersion field
    anchor: { wordIdx: 0, phrase: 'Test' }, params: { from: 0, to: 50, label: '' },
    place: { zone: 'top', layer: 0 }, status: 'keep', duration: 2.5, rules: [],
    start: 0, end: 2.5,
  }]);
  const { overlays, moveQcWarning } = await runRcOverlays(db, 'v2', moves, {});
  assert.ok(overlays.length > 0,
    `item without moveVersion must render using getLatest fallback; warning=${moveQcWarning}`);
});

test('RC1(c): registry.getLatest returns the highest registered version for all 5 moves', () => {
  // count-up and progress-chip are version 3 after batch-1; others remain version 2.
  const expectedVersions = {
    'count-up':      3,
    'progress-chip': 2,  // will become 3 after fx/progress-chip merge
    'checklist':     2,
    'step-card':     2,
    'workflow-card':  2,
  };
  for (const [id, expected] of Object.entries(expectedVersions)) {
    const mod = registry.getLatest(id);
    assert.ok(mod, `getLatest('${id}') must return a module`);
    assert.strictEqual(mod.version, expected, `getLatest('${id}').version must be ${expected}`);
  }
});

test('RC1(d): unknown move id → dropped with Hinglish warning, no throw', async () => {
  const db = makeRcDb('rc1d');
  const moves = JSON.stringify([{
    uid: 'bad1', move: 'does-not-exist', moveVersion: 99,
    anchor: { wordIdx: 0, phrase: 'Test' }, params: {},
    place: { zone: 'top', layer: 0 }, status: 'keep', duration: 2.5, rules: [],
    start: 0, end: 2.5,
  }]);
  const { overlays, moveQcWarning } = await runRcOverlays(db, 'v3', moves, {});
  assert.equal(overlays.length, 0, 'unknown move id must produce no overlay');
  assert.ok(typeof moveQcWarning === 'string' && moveQcWarning.length > 0,
    'unknown move must produce a moveQcWarning drop reason');
});

test('RC1(e): approved v1 timeline in migrated DB renders after version bump (no re-approval needed)', { skip: noResvg }, async () => {
  // Simulate a pre-existing approved timeline with moveVersion=1 (saved before bump).
  const db = makeRcDb('rc1e');
  const moves = JSON.stringify([{
    uid: 'old1', move: 'step-card', moveVersion: 1,
    anchor: { wordIdx: 0, phrase: 'Test' }, params: { step: 1, total: 3, label: 'Step 1' },
    place: { zone: 'top', layer: 0 }, status: 'keep', duration: 2.5, rules: [],
    start: 0, end: 2.5,
  }]);
  // approved status — would need re-approval if render broke on version mismatch
  const { overlays, moveQcWarning } = await runRcOverlays(db, 'v5', moves, {});
  assert.ok(overlays.length > 0,
    `approved v1 timeline must render after bump (no re-approval needed); warning=${moveQcWarning}`);
});


// ── M-b: renderMoveOverlays uses tokens (not raw style) for the resvg call ───
//
// The H1 behavior test pre-seeds the cache so renderMoveFrames is never called.
// This test uses an EMPTY cache so resvg actually runs and we can verify the
// SVG it receives has stroke-width="8" (the neo hard outline).
// It will FAIL if index.js passes raw `style` instead of `tokens` to renderMoveFrames
// because raw style has no panelKind and panel.js will produce no neo outline.

test('M-b: renderMoveOverlays with empty cache and neo style writes PNGs with stroke-width="8" in SVG',
  { skip: noResvg },
  async (t) => {
    ensureDataDirs();

    // Spy: replace countUp.frame temporarily to capture every SVG handed to resvg.
    // Must be restored in finally to avoid polluting subsequent tests.
    const capturedSvgs = [];
    const origFrame = countUp.frame;
    countUp.frame = function (...args) {
      const svg = origFrame.apply(this, args);
      capturedSvgs.push(svg);
      return svg;
    };

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-mb2-'));
    t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

    try {
      // Build the approved timeline row: count-up with neo card style.
      const dbMb = freshDb('mb');
      dbMb.exec(`CREATE TABLE IF NOT EXISTS move_timelines (
        id TEXT PRIMARY KEY, content_id TEXT NOT NULL, version_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft', director TEXT,
        moves_json TEXT NOT NULL DEFAULT '[]', checks_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      )`);
      const params = { from: 0, to: 77, label: '' };
      const mergedParams = { ...countUp.defaults, ...params };
      const dur = 2.5;
      const mbMoves = JSON.stringify([{
        uid: 'mb2', move: 'count-up', moveVersion: countUp.version,
        anchor: { wordIdx: 0, phrase: 'Test' }, params,
        place: { zone: 'top', layer: 0 }, status: 'keep', duration: dur, rules: [],
        start: 0, end: dur,
      }]);
      dbMb.run(`INSERT INTO move_timelines VALUES (?,?,?,?,?,?,?,?,?)`,
        newId('mt'), 'c-mb', 'v-mb', 'approved', 'baseline', mbMoves, '[]', nowIso(), nowIso(),
      );

      // Delete cache entry for this hash so renderMoveFrames actually runs resvg.
      const mbSize = countUp.size(mergedParams, neoTokens);
      const mbHash = moveHash(countUp.id, countUp.version, mergedParams, mbSize, MOVES_FPS, neoTokens, dur);
      const cacheDir = moveCacheDir(mbHash);
      if (fs.existsSync(cacheDir)) fs.rmSync(cacheDir, { recursive: true, force: true });

      const spoken = { words: [{ idx: 0, text: 'Test', start: 0, end: 0.4 }] };

      // Pass the full neo card-style object (same as render.js passes from cardStyleObj).
      // index.js must convert it to tokens via styleTokens().
      // If it passes raw style to renderMoveFrames, panelKind is absent → no stroke-width='8'.
      const { cardStyle: cardStyleFn } = await import('../src/media/card-style.js');
      const neoRawStyle = cardStyleFn('neo');
      const result = await renderMoveOverlays(dbMb, 'v-mb', tmpDir, null, spoken, neoRawStyle);

      assert.ok(result.overlays.length > 0,
        `renderMoveOverlays must produce overlays; moveQcWarning=${result.moveQcWarning}`);
      assert.ok(capturedSvgs.length > 0,
        'frame() must be called when cache is empty (resvg path exercised)');
      // Core M-b assertion: SVG must contain neo hard-outline stroke-width="8".
      // Fails if renderMoveFrames received raw style instead of styleTokens(style).
      assert.ok(
        capturedSvgs.some((svg) => svg.includes('stroke-width="8"')),
        `SVG handed to resvg must contain stroke-width="8" (neo outline). ` +
        `Got SVG start: ${capturedSvgs[0]?.slice(0, 300)}`,
      );
    } finally {
      countUp.frame = origFrame;
    }
  },
);
