// 29 Oct 2026: caption face-guard – per-cue face extents, overlap QC, faceTrack setting.
// Tests for: silhouette.faceExtentForCue, silhouette samples return, captionClearanceCheck
// overlap detection, production.captions.faceTrack setting, render fingerprint safety.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// import * so tests can assert the export exists (named import would throw before the test runs)
import * as Sil from '../src/media/silhouette.js';
import * as Render from '../src/media/render.js';
import { captionClearanceCheck } from '../src/qc/caption-clearance.js';
import { defaultSettings } from '../src/core/settings.js';
import { ffmpegVersion, ffmpeg } from '../src/media/ffmpeg.js';

// ── faceExtentForCue pure-function tests ──────────────────────────────────────
//
// Synthetic sample set: 5 samples spanning 0-2s; at t=1.5 the face is lower
// (headTop smaller = higher in frame, neck larger = lower in frame).
const SAMPLES = [
  { t: 0.0, headTop: 0.10, neck: 0.35, faceY: 0.23 },
  { t: 0.5, headTop: 0.12, neck: 0.37, faceY: 0.25 },
  { t: 1.0, headTop: 0.11, neck: 0.36, faceY: 0.24 },
  { t: 1.5, headTop: 0.08, neck: 0.40, faceY: 0.22 }, // face drops lowest here
  { t: 2.0, headTop: 0.10, neck: 0.35, faceY: 0.23 },
];
const H = 1920;

test('faceExtentForCue picks min headTop and max neck across cue window', () => {
  const { faceExtentForCue } = Sil;
  assert.strictEqual(typeof faceExtentForCue, 'function', 'faceExtentForCue must be exported from silhouette.js');
  // cue [1.0, 2.0): samples at t=1.0 and t=1.5 qualify (t >= 1.0 && t < 2.0)
  // min headTop = 0.08 (t=1.5), max neck = 0.40 (t=1.5)
  const ext = faceExtentForCue(SAMPLES, 1.0, 2.0, H);
  assert.ok(ext !== null, 'should return an extent');
  assert.ok(ext.faceTop <= Math.round(0.08 * H), `faceTop ${ext.faceTop} should be ≤ ${Math.round(0.08 * H)} (min headTop minus margin)`);
  assert.ok(ext.faceBottom >= Math.round(0.40 * H), `faceBottom ${ext.faceBottom} should be ≥ ${Math.round(0.40 * H)} (max neck plus margin)`);
});

test('faceExtentForCue applies a margin around the measured extent', () => {
  const { faceExtentForCue } = Sil;
  assert.strictEqual(typeof faceExtentForCue, 'function', 'faceExtentForCue must be exported');
  const margin = 20;
  const only = [{ t: 0.5, headTop: 0.10, neck: 0.35, faceY: 0.23 }];
  const ext = faceExtentForCue(only, 0.0, 1.0, H, margin);
  assert.ok(ext !== null);
  const rawTop = Math.round(0.10 * H);     // 192
  const rawBottom = Math.round(0.35 * H);  // 672
  assert.ok(ext.faceTop <= rawTop - margin + 1, `faceTop ${ext.faceTop} should be rawTop(${rawTop})-margin(${margin})`);
  assert.ok(ext.faceBottom >= rawBottom + margin - 1, `faceBottom ${ext.faceBottom} should be rawBottom(${rawBottom})+margin(${margin})`);
});

test('faceExtentForCue falls back to nearest sample when cue window contains no samples', () => {
  const { faceExtentForCue } = Sil;
  assert.strictEqual(typeof faceExtentForCue, 'function', 'faceExtentForCue must be exported');
  // cue [10.0, 11.0]: no samples there; nearest is t=2.0
  const ext = faceExtentForCue(SAMPLES, 10.0, 11.0, H);
  assert.ok(ext !== null, 'should fall back to nearest sample');
  assert.ok(Number.isFinite(ext.faceTop) && ext.faceTop >= 0);
  assert.ok(Number.isFinite(ext.faceBottom) && ext.faceBottom > ext.faceTop);
});

test('faceExtentForCue returns null for empty, null or undefined samples', () => {
  const { faceExtentForCue } = Sil;
  assert.strictEqual(typeof faceExtentForCue, 'function', 'faceExtentForCue must be exported');
  assert.strictEqual(faceExtentForCue([], 0, 1, H), null);
  assert.strictEqual(faceExtentForCue(null, 0, 1, H), null);
  assert.strictEqual(faceExtentForCue(undefined, 0, 1, H), null);
});

// ── silhouette() per-sample return ───────────────────────────────────────────
//
// Synthetic video: 96×64, 5 s, 2 fps. Each frame has white boxes that produce
// the head→neck→shoulders row pattern frameShape expects:
//   rows 5-19  (h=15): 30px wide  → 30/96 ≈ 0.31 (head)
//   rows 20-27 (h=8):  12px wide  → 12/96 = 0.125 (neck, narrows < 0.31×0.9)
//   rows 28-63 (h=36): 40px wide  → 40/96 ≈ 0.42 (shoulders, > 0.125×1.25)
test('silhouette() returns a samples array alongside existing headTop/neck/faceY/frames',
  { skip: !ffmpegVersion() && 'FFmpeg not installed', timeout: 30_000 },
  async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-sil-samples-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const matteFile = path.join(dir, 'matte.mp4');
    await ffmpeg([
      '-f', 'lavfi', '-i', 'color=c=black:s=96x64:r=2:d=5',
      '-vf', [
        'drawbox=x=33:y=5:w=30:h=15:color=white:t=fill',
        'drawbox=x=42:y=20:w=12:h=8:color=white:t=fill',
        'drawbox=x=28:y=28:w=40:h=36:color=white:t=fill',
      ].join(','),
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', matteFile,
    ], { timeoutMs: 15_000 });

    const result = await Sil.silhouette(matteFile, { dir, seconds: 5 });
    assert.ok(result !== null, 'should detect the synthetic person shape');

    // Existing fields must be unchanged
    assert.ok(Number.isFinite(result.headTop), 'headTop present');
    assert.ok(Number.isFinite(result.neck), 'neck present');
    assert.ok(Number.isFinite(result.faceY), 'faceY present');
    assert.ok(Number.isInteger(result.frames) && result.frames >= 2, 'frames count present');

    // NEW: per-sample array
    assert.ok(Array.isArray(result.samples), 'silhouette must return samples array');
    assert.ok(result.samples.length >= 2, 'at least 2 samples in the array');
    for (const s of result.samples) {
      assert.ok(Number.isFinite(s.t) && s.t >= 0, `sample t finite+non-negative: ${JSON.stringify(s)}`);
      assert.ok(Number.isFinite(s.headTop), `sample headTop: ${JSON.stringify(s)}`);
      assert.ok(Number.isFinite(s.neck), `sample neck: ${JSON.stringify(s)}`);
      assert.ok(Number.isFinite(s.faceY), `sample faceY: ${JSON.stringify(s)}`);
    }
    // Samples ordered by time
    for (let i = 1; i < result.samples.length; i++) {
      assert.ok(result.samples[i].t >= result.samples[i - 1].t, 'samples must be in time order');
    }
  }
);

// ── captionClearanceCheck overlap detection ───────────────────────────────────

test('captionClearanceCheck fails when per-cue placements overlap the face band', () => {
  // 29 Oct 2026: status must be fail (not manual) when overlap array has entries
  const check = captionClearanceCheck({
    captionClearance: {
      status: 'measured',
      faceTop: 200,
      faceBottom: 900,
      overlapping: [
        { start: 2.0, end: 2.5, captionTop: 820, captionBottom: 1450, faceTop: 200, faceBottom: 900 },
      ],
    },
  });
  assert.ok(check !== null, 'must return a check object when captions overlap the face band');
  assert.strictEqual(check.id, 'captions.face_clearance');
  assert.strictEqual(check.status, 'fail', `expected fail but got ${check?.status}`);
  assert.ok(typeof check.detail === 'string' && check.detail.length > 0);
});

test('captionClearanceCheck passes silently when measured-clear (no overlapping entries)', () => {
  // Pre-existing behaviour: returns null when measured, no fallbacks, no overlapping
  assert.strictEqual(
    captionClearanceCheck({ captionClearance: { status: 'measured', faceBottom: 900 } }),
    null,
    'no issue = null (pass)'
  );
  assert.strictEqual(
    captionClearanceCheck({ captionClearance: { status: 'measured', faceBottom: 900, overlapping: [] } }),
    null,
    'empty overlapping array = still passes'
  );
});

// ── production.captions.faceTrack setting ────────────────────────────────────

test('production.captions.faceTrack defaults to false in defaultSettings()', () => {
  const s = defaultSettings();
  assert.strictEqual(
    s.production.captions.faceTrack,
    false,
    'faceTrack must be in settings schema with default false'
  );
});

// ── render fingerprint safety ─────────────────────────────────────────────────
// renderSettings is exported for this test; the key contract:
//   • faceTrack=false → no captionFaceTrack key in fingerprint, faceTrack not in captions object
//   • faceTrack=true  → captionFaceTrack: true added, faceTrack still not in captions object

test('renderSettings: faceTrack=false keeps fingerprint byte-identical to pre-feature renders', () => {
  const { renderSettings } = Render;
  assert.strictEqual(typeof renderSettings, 'function', 'renderSettings must be exported from render.js');
  const s = defaultSettings();
  assert.strictEqual(s.production.captions.faceTrack, false, 'prerequisite: default is false');
  const fp = renderSettings(s, null);
  assert.ok(!('captionFaceTrack' in fp), 'captionFaceTrack must be absent when faceTrack=false');
  assert.ok(!('faceTrack' in fp.captions), 'faceTrack must not appear in the captions fingerprint key');
});

test('renderSettings: faceTrack=true adds captionFaceTrack to fingerprint', () => {
  const { renderSettings } = Render;
  assert.strictEqual(typeof renderSettings, 'function', 'renderSettings must be exported from render.js');
  const s = defaultSettings();
  s.production.captions.faceTrack = true;
  const fp = renderSettings(s, null);
  assert.strictEqual(fp.captionFaceTrack, true, 'captionFaceTrack must be true when faceTrack=true');
  assert.ok(!('faceTrack' in fp.captions), 'faceTrack still stripped from captions object in fingerprint');
});
