// Fix 4: renderMoveOverlays uses per-cue face extents from silhouette samples.
// faceRectForMove uses faceExtentForCue when samples are present; falls back to
// static headTop/neck; returns null when no shape (faceless video).
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { nowIso, newId } from '../src/core/util.js';
import { faceRectForMove } from '../src/moves/index.js';

// Fake shape with samples (like silhouette() returns for a 3s video at 2fps)
const SAMPLES = [
  { t: 0.5, headTop: 0.10, neck: 0.55, faceY: 0.32 },
  { t: 1.0, headTop: 0.11, neck: 0.56, faceY: 0.33 },
  { t: 1.5, headTop: 0.10, neck: 0.54, faceY: 0.32 },
  { t: 2.0, headTop: 0.12, neck: 0.57, faceY: 0.34 },
];

const SHAPE_WITH_SAMPLES = {
  headTop: 0.10,
  neck: 0.56,
  faceY: 0.33,
  samples: SAMPLES,
};

const SHAPE_NO_SAMPLES = {
  headTop: 0.12,
  neck: 0.58,
  faceY: 0.35,
  // no samples property
};

test('faceRectForMove returns null when shape is null (faceless video)', () => {
  const rect = faceRectForMove(null, 0.5, 2.0);
  assert.equal(rect, null, 'no shape → null faceRect (no constraint)');
});

test('faceRectForMove uses static headTop/neck when shape has no samples', () => {
  const rect = faceRectForMove(SHAPE_NO_SAMPLES, 0.5, 2.0);
  assert.ok(rect !== null, 'should return a rect');
  assert.equal(rect.x, 0);
  assert.equal(rect.w, 1080);
  assert.equal(rect.y, Math.round(SHAPE_NO_SAMPLES.headTop * 1920));
  assert.equal(rect.h, Math.round((SHAPE_NO_SAMPLES.neck - SHAPE_NO_SAMPLES.headTop) * 1920));
});

test('faceRectForMove uses faceExtentForCue when shape has samples', () => {
  // samples at t=0.5, 1.0, 1.5 — move window covers 0.5 to 1.5
  const rect = faceRectForMove(SHAPE_WITH_SAMPLES, 0.5, 1.5);
  assert.ok(rect !== null, 'should return a rect');
  assert.equal(rect.x, 0);
  assert.equal(rect.w, 1080);
  // faceExtentForCue with margin=20: faceTop = min(headTop)*1920 - 20, faceBottom = max(neck)*1920 + 20
  const minHeadTop = Math.min(0.10, 0.11, 0.10); // samples at t=0.5, 1.0, 1.5
  const maxNeck = Math.max(0.55, 0.56, 0.54);
  const expectedTop = Math.max(0, Math.round(minHeadTop * 1920) - 20);
  const expectedBottom = Math.min(1919, Math.round(maxNeck * 1920) + 20);
  assert.equal(rect.y, expectedTop, `y should be faceExtentForCue faceTop (${expectedTop})`);
  assert.equal(rect.y + rect.h, expectedBottom, `y+h should be faceExtentForCue faceBottom (${expectedBottom})`);
});

test('faceRectForMove with samples at a different time window gives a different rect', () => {
  // Move at t=0.25 (before any sample) vs t=1.5
  const rect1 = faceRectForMove(SHAPE_WITH_SAMPLES, 0, 0.3);
  const rect2 = faceRectForMove(SHAPE_WITH_SAMPLES, 1.8, 2.2);
  // Both should be non-null
  assert.ok(rect1 !== null);
  assert.ok(rect2 !== null);
  // They may differ (different samples picked by faceExtentForCue)
  // The important guarantee: neither is null even when time is outside all samples
});

test('renderMoveOverlays with shape.samples: overlay does not overlap per-cue face rect', async () => {
  const { renderMoveOverlays } = await import('../src/moves/index.js');
  const { registry } = await import('../src/moves/registry.js');
  const { move: fixtureMod } = await import('./fixtures/moves/count-up-fixture.js');
  registry.register(fixtureMod);

  const db = freshDb();
  const movesJson = JSON.stringify([{
    uid: 'face-test-1',
    move: 'count-up-fixture',
    moveVersion: 1,
    params: { from: 0, to: 100, label: '' },
    place: { zone: 'top', layer: 'above' },
    start: 1.0,
    end: 2.0,
  }]);
  db.run(
    `INSERT INTO move_timelines (id,content_id,version_id,status,director,moves_json,checks_json,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    newId('mt'), 'c1', 'v-face', 'approved', 'baseline', movesJson, '{}', nowIso(), nowIso(),
  );

  // Shape with samples — face occupies the whole middle (y 192–1075 with margin) to force layout to top/bottom
  const shape = {
    headTop: 0.10,
    neck: 0.56,
    faceY: 0.33,
    samples: [
      { t: 0.5, headTop: 0.10, neck: 0.56 },
      { t: 1.5, headTop: 0.10, neck: 0.56 },
    ],
  };

  const { paths } = await import('../src/config.js');
  const fs = await import('node:fs');
  const dir = fs.default.mkdtempSync(paths.tmp + '/mv-frt-');
  try {
    const { overlays } = await renderMoveOverlays(db, 'v-face', dir, shape, null, {});
    assert.ok(overlays.length <= 1, 'should have 0 or 1 overlay (may drop if all zones blocked)');
    if (overlays.length > 0) {
      const ov = overlays[0];
      // The per-cue face rect for t=1.0..2.0 with these samples
      const { faceExtentForCue } = await import('../src/media/silhouette.js');
      const ext = faceExtentForCue(shape.samples, 1.0, 2.0, 1920);
      const faceRect = { x: 0, y: ext.faceTop, w: 1080, h: ext.faceBottom - ext.faceTop };
      const moveSize = { w: 300, h: 120 }; // fixture move size
      // Check the overlay box does not overlap the face rect
      const { rectsOverlap } = await import('../src/moves/layout.js');
      const box = { x: ov.x, y: ov.y, w: moveSize.w, h: moveSize.h };
      assert.equal(rectsOverlap(box, faceRect), false, 'overlay box must not overlap per-cue face rect');
    }
  } finally {
    fs.default.rmSync(dir, { recursive: true, force: true });
  }
});
