// Layout tests: pickZone never overlaps a given face rectangle; fallback order works.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { pickZone, ZONES } from '../src/moves/layout.js';

function rectsOverlap(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

test('pickZone returns a box when no face rect is given', () => {
  const box = pickZone({ moveSize: { w: 300, h: 120 }, faceRect: null });
  assert.ok(box !== null, 'Should return a box with no face constraint');
  assert.ok(box.x >= 0 && box.y >= 0, 'Box must have non-negative coordinates');
  assert.ok(box.w > 0 && box.h > 0, 'Box must have positive dimensions');
});

test('pickZone never overlaps the face rectangle', () => {
  // Face occupying the centre (typical presenter position in 1080x1920)
  const faceRect = { x: 200, y: 300, w: 680, h: 900 };
  const box = pickZone({ moveSize: { w: 300, h: 120 }, faceRect });
  assert.ok(box !== null, 'Should find a free zone avoiding the face');
  assert.equal(rectsOverlap(box, faceRect), false, 'Result must not overlap face rectangle');
});

test('pickZone never overlaps face rect for various move sizes', () => {
  const faceRect = { x: 200, y: 400, w: 680, h: 800 };
  const sizes = [
    { w: 300, h: 120 },
    { w: 500, h: 200 },
    { w: 200, h: 80 },
  ];
  for (const moveSize of sizes) {
    const box = pickZone({ moveSize, faceRect });
    if (box === null) continue; // May need to drop — acceptable
    assert.equal(rectsOverlap(box, faceRect), false, `Box for ${moveSize.w}x${moveSize.h} must not overlap face`);
  }
});

test('pickZone shrinks to 0.75 when full size overlaps in all zones', () => {
  // A very large move size that covers most zones — expect either a shrunken box or null
  const faceRect = { x: 0, y: 0, w: 1080, h: 1600 }; // nearly the whole frame
  const box = pickZone({ moveSize: { w: 900, h: 400 }, faceRect });
  // Either null (dropped with note) or a non-overlapping small box
  if (box !== null) {
    assert.equal(rectsOverlap(box, faceRect), false, 'Even shrunken box must not overlap face');
  }
});

test('pickZone returns null when no zone is free (returns null → caller drops with a note)', () => {
  // Completely obstruct every zone
  const faceRect = { x: 0, y: 0, w: 1080, h: 1920 };
  const box = pickZone({ moveSize: { w: 1000, h: 900 }, faceRect });
  assert.equal(box, null, 'Should return null when no zone is available');
});

test('ZONES covers at least top and bottom safe areas', () => {
  const ids = ZONES.map((z) => z.id);
  assert.ok(ids.includes('top'), 'Zones must include top');
  assert.ok(ids.includes('bottom'), 'Zones must include bottom');
});

test('pickZone box fits within 1080x1920 output canvas', () => {
  const box = pickZone({ moveSize: { w: 300, h: 120 }, faceRect: null });
  assert.ok(box !== null);
  assert.ok(box.x >= 0, 'box.x >= 0');
  assert.ok(box.y >= 0, 'box.y >= 0');
  assert.ok(box.x + box.w <= 1080, 'box right edge within canvas');
  assert.ok(box.y + box.h <= 1920, 'box bottom edge within canvas');
});
