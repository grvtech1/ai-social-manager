// 29 Oct 2026: two fixes on feat/caption-face-guard.
// Fix 1 (MEDIUM): overlap QC re-called captionPlacement() without the headerHeight buildAss
//   actually used, producing wrong geometry when the header fallback is active.
//   Solution: buildAss/buildKineticAss return per-cue placements; render.js reads those.
// Fix 2 (LOW): silhouette.js derives the per-sample time step from one SAMPLE_FPS constant.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAss } from '../src/media/captions.js';
import { buildKineticAss } from '../src/moves/captions-kinetic.js';
import { defaultSettings } from '../src/core/settings.js';
import * as Sil from '../src/media/silhouette.js';

// ── shared fixtures ───────────────────────────────────────────────────────────
// FRAME matches review157-caption-fallback.test.js so the font-measurement cache
// is already warm and the expected geometry is consistent across tests.
const FRAME = { w: 858, captionBottom: 1450 };

const baseSettings = () => {
  const s = defaultSettings();
  s.production.captions.fontSize = 60;
  s.production.captions.popScale = false;
  // Colours: identical to review157 so font metrics are stable.
  s.production.captions.colors = { ...s.production.captions.colors, text: '#FFFFFF', active: '#FFFFFF' };
  return s;
};

const kineticSettings = () => {
  const s = baseSettings();
  s.production.captions.style = 'kinetic';
  s.production.captions.kinetic = { ...s.production.captions.kinetic, variant: 'word', previewNext: false };
  return s;
};

const CUE = { start: 0, end: 2, text: 'Clear words' };

// ── Fix 1: buildAss returns placements ───────────────────────────────────────

test('buildAss: placements array contains one entry per cue with bottom and height', () => {
  const result = buildAss([CUE], { settings: baseSettings(), frame: FRAME });
  assert.ok(Array.isArray(result.placements), 'placements must be an array in buildAss return');
  assert.equal(result.placements.length, 1, 'one placement per cue');
  const p = result.placements[0];
  assert.ok(Number.isFinite(p.bottom) && p.bottom > 0, `placement.bottom must be finite+positive: ${p.bottom}`);
  assert.ok(Number.isFinite(p.height) && p.height > 0, `placement.height must be finite+positive: ${p.height}`);
});

test('buildAss: placements carry faceTop and faceBottom from the cue for QC overlap check', () => {
  const cue = { ...CUE, faceTop: 300, faceBottom: 900 };
  const result = buildAss([cue], { settings: baseSettings(), frame: FRAME });
  const p = result.placements[0];
  assert.strictEqual(p.faceTop, 300, 'faceTop must match the cue');
  assert.strictEqual(p.faceBottom, 900, 'faceBottom must match the cue');
});

test('buildKineticAss: placements array contains at least one entry per cue', () => {
  const result = buildKineticAss([CUE], { settings: kineticSettings(), frame: FRAME, accent: '#22D3EE' });
  assert.ok(Array.isArray(result.placements), 'placements must be an array in buildKineticAss return');
  assert.ok(result.placements.length >= 1, 'at least one placement');
  const p = result.placements[0];
  assert.ok(Number.isFinite(p.bottom) && p.bottom > 0, `kinetic placement.bottom: ${p.bottom}`);
  assert.ok(Number.isFinite(p.height) && p.height > 0, `kinetic placement.height: ${p.height}`);
});

// ── Fix 1: header-fallback geometry ─────────────────────────────────────────
//
// (a) header band is clear of faceTop → no overlap in placements.
// upperBandOccupied=true skips the above-head band and forces the header fallback even
// when faceTop=500 would otherwise have space above it. Header band ends at ~340 px,
// which is below faceTop=500 → no overlap.  Old code that re-called captionPlacement
// without the rendered headerHeight could land in a different band and give a wrong answer.
test('header fallback clear of face (faceTop=500, upperBandOccupied): no overlap in placements', () => {
  const s = baseSettings();
  const cue = { ...CUE, faceTop: 500, faceBottom: 1800, upperBandOccupied: true };
  const result = buildAss([cue], { settings: s, frame: FRAME });
  assert.ok(result.headerHeight > 0, 'header fallback must be triggered');
  const p = result.placements[0];
  const captionTop = p.bottom - p.height;
  // Header band bottom (~340) < faceTop (500) → no overlap
  assert.equal(
    captionTop < p.faceBottom && p.bottom > p.faceTop,
    false,
    `header must be clear of face: captionTop=${captionTop}, captionBottom=${p.bottom}, faceTop=${p.faceTop}`
  );
});

// (b) header band crosses faceTop → overlap reported.
// faceTop=100 is above safeArea.top(220), so the above-head band has no room → header
// fallback. Header band (captionTop≈245, bottom≈340) overlaps face zone (faceTop=100).
// Old code re-called captionPlacement with wrong headerHeight, risking a miss.
test('header fallback crosses faceTop=100: overlap correctly detected in placements', () => {
  const s = baseSettings();
  // faceTop=100 (above safeArea.top=220): above-head band has no room → forces header
  const cue = { ...CUE, faceTop: 100, faceBottom: 1800 };
  const result = buildAss([cue], { settings: s, frame: FRAME });
  assert.ok(result.headerHeight > 0, 'header fallback must be triggered');
  const p = result.placements[0];
  const captionTop = p.bottom - p.height;
  // header captionBottom (~340) > faceTop (100) → overlap
  assert.equal(
    captionTop < p.faceBottom && p.bottom > p.faceTop,
    true,
    `header must overlap face: captionTop=${captionTop}, captionBottom=${p.bottom}, faceTop=${p.faceTop}`
  );
});

// ── Fix 2: SAMPLE_FPS constant in silhouette.js ───────────────────────────────
// The fps= filter value and the per-frame timestamp step must both come from one
// constant so they can never drift apart.

test('SAMPLE_FPS is exported from silhouette.js and equals 2', () => {
  assert.strictEqual(typeof Sil.SAMPLE_FPS, 'number', 'SAMPLE_FPS must be exported from silhouette.js');
  assert.strictEqual(Sil.SAMPLE_FPS, 2, 'SAMPLE_FPS must equal 2 (matches the fps= ffmpeg filter)');
});
