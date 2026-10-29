// M2 Slice 2: snap dead-zone utility — pure-function Node tests.
// Spec: "Snap fires within 0.1 s of boundary; dead-zone >= 80 ms prevents accidental snaps."
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/editor-word-snap.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { nearestBoundary, shouldRelease } from '../public/js/editor/word-trim.js';

// ── nearestBoundary ──────────────────────────────────────────────────────────

test('nearestBoundary snaps when strictly within 100 ms of a boundary', () => {
  const boundaries = [0, 500, 1000, 2000];
  // 10 ms away → snaps
  assert.equal(nearestBoundary(490, boundaries), 500, 'snaps to 500 (10 ms away)');
  // 99 ms away → snaps (strictly inside threshold)
  assert.equal(nearestBoundary(401, boundaries), 500, 'snaps to 500 (99 ms away)');
  // 99 ms away from 0 → snaps
  assert.equal(nearestBoundary(99, boundaries), 0, 'snaps to 0 (99 ms away)');
});

test('nearestBoundary returns null when at or outside the 100 ms threshold', () => {
  const boundaries = [0, 500, 1000];
  // exactly 100 ms away — threshold is exclusive (< not <=), so no snap
  assert.equal(nearestBoundary(400, boundaries), null, 'exactly 100 ms away — no snap');
  // 101 ms away — no snap
  assert.equal(nearestBoundary(399, boundaries), null, '101 ms from 500, 399 ms from 0 — no snap');
  // far away — no snap
  assert.equal(nearestBoundary(1200, boundaries), null, '200 ms from nearest — no snap');
});

test('nearestBoundary picks the closest when two boundaries are within threshold', () => {
  // 450 ms: 50 ms from 400, 50 ms from 500 — first encountered wins at equal distance
  const result = nearestBoundary(450, [100, 400, 500, 900]);
  assert.ok(result === 400 || result === 500, 'one of the two equidistant neighbours is chosen');
  // 480 ms: 20 ms from 500, 80 ms from 400 — 500 is closer
  assert.equal(nearestBoundary(480, [400, 500]), 500, '500 is closer (20 ms vs 80 ms)');
});

test('nearestBoundary respects a custom threshold', () => {
  const boundaries = [1000];
  // 40 ms < 50 ms custom threshold → snaps
  assert.equal(nearestBoundary(960, boundaries, 50), 1000, '40 ms < 50 ms threshold → snaps');
  // 60 ms > 50 ms custom threshold → no snap
  assert.equal(nearestBoundary(940, boundaries, 50), null, '60 ms > 50 ms threshold → no snap');
  // exactly 50 ms — threshold is exclusive, so no snap
  assert.equal(nearestBoundary(950, boundaries, 50), null, 'exactly 50 ms — not < threshold → no snap');
});

// ── shouldRelease ────────────────────────────────────────────────────────────

test('shouldRelease returns false when movement is within the 80 ms dead-zone', () => {
  assert.equal(shouldRelease(500, 570), false, '70 ms away — still in dead-zone');
  // exactly 80 ms is NOT > 80, so still snapped
  assert.equal(shouldRelease(500, 420), false, '80 ms away — at the edge, still snapped (not > 80)');
  assert.equal(shouldRelease(1000, 1079), false, '79 ms away — still snapped');
});

test('shouldRelease returns true when movement exceeds the 80 ms dead-zone', () => {
  assert.equal(shouldRelease(500, 581), true,  '81 ms positive direction — releases');
  assert.equal(shouldRelease(500, 419), true,  '81 ms negative direction — releases');
  assert.equal(shouldRelease(1000, 1081), true, '81 ms away from 1000 — releases');
});

test('shouldRelease respects a custom dead-zone parameter', () => {
  assert.equal(shouldRelease(500, 549, 50), false, '49 ms < 50 ms dead-zone — stays snapped');
  // exactly 50 ms is NOT > 50, stays snapped
  assert.equal(shouldRelease(500, 550, 50), false, 'exactly 50 ms — not > dead-zone → stays snapped');
  assert.equal(shouldRelease(500, 551, 50), true,  '51 ms > 50 ms dead-zone — releases');
});
