// Slice 3 (M2): on-canvas caption and card position/resize overlay for the full-screen editor.
// Tests the pure math helpers (clampSafeArea, snapToCenter) and Hinglish aria-label constants.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { clampSafeArea, snapToCenter, SAFE_MIN, SAFE_MAX, SNAP_DELTA, CAPTION_HANDLE_LABEL, CARD_HANDLE_LABEL } from '../public/js/views/editor-canvas-overlay.js';

test('SAFE_MIN and SAFE_MAX are inward of 0 and 1', () => {
  assert.ok(SAFE_MIN > 0 && SAFE_MIN < 0.1, `SAFE_MIN (${SAFE_MIN}) should be a small positive number`);
  assert.ok(SAFE_MAX < 1 && SAFE_MAX > 0.9, `SAFE_MAX (${SAFE_MAX}) should be just below 1`);
});

test('clampSafeArea: values inside safe area pass through unchanged', () => {
  const result = clampSafeArea(0.5, 0.5);
  assert.deepEqual(result, { x: 0.5, y: 0.5 });
});

test('clampSafeArea: 0,0 is clamped up to SAFE_MIN', () => {
  const result = clampSafeArea(0, 0);
  assert.deepEqual(result, { x: SAFE_MIN, y: SAFE_MIN });
});

test('clampSafeArea: 1,1 is clamped down to SAFE_MAX', () => {
  const result = clampSafeArea(1, 1);
  assert.deepEqual(result, { x: SAFE_MAX, y: SAFE_MAX });
});

test('clampSafeArea: out-of-bounds negatives and values > 1 are both clamped', () => {
  const lo = clampSafeArea(-5, -0.01);
  const hi = clampSafeArea(1.5, 2);
  assert.deepEqual(lo, { x: SAFE_MIN, y: SAFE_MIN });
  assert.deepEqual(hi, { x: SAFE_MAX, y: SAFE_MAX });
});

test('snapToCenter: value within SNAP_DELTA of 0.5 on x axis snaps to 0.5', () => {
  const result = snapToCenter(0.5 + SNAP_DELTA * 0.5, 0.3);
  assert.equal(result.x, 0.5);
  assert.equal(result.y, 0.3);
});

test('snapToCenter: value within SNAP_DELTA of 0.5 on y axis snaps to 0.5', () => {
  const result = snapToCenter(0.2, 0.5 - SNAP_DELTA * 0.5);
  assert.equal(result.x, 0.2);
  assert.equal(result.y, 0.5);
});

test('snapToCenter: value beyond SNAP_DELTA of 0.5 is not snapped', () => {
  const px = 0.5 + SNAP_DELTA + 0.01;
  const py = 0.2;
  const result = snapToCenter(px, py);
  assert.equal(result.x, px);
  assert.equal(result.y, py);
});

test('snapToCenter: 0.5 exactly snaps (at the boundary, |diff| = 0 <= SNAP_DELTA)', () => {
  const result = snapToCenter(0.5, 0.5);
  assert.deepEqual(result, { x: 0.5, y: 0.5 });
});

test('clampSafeArea then snapToCenter: SAFE_MIN is far from 0.5 and stays unsnapped', () => {
  const clamped = clampSafeArea(0, 0.51);
  const snapped = snapToCenter(clamped.x, clamped.y);
  assert.equal(snapped.x, SAFE_MIN, 'x = SAFE_MIN is far from 0.5 — must not snap');
  assert.equal(snapped.y, 0.5, 'y = 0.51 is within SNAP_DELTA of 0.5 — must snap');
});

test('caption.position command object has correct shape after clamp+snap', () => {
  // Verify the shape that pointer handlers should produce (spec: gesture → command only on pointerup)
  const raw = { x: 0.02, y: 0.51, scale: 1.0 };
  const { x, y } = snapToCenter(...Object.values(clampSafeArea(raw.x, raw.y)));
  const cmd = { type: 'caption.position', x, y, scale: raw.scale };
  assert.equal(cmd.type, 'caption.position');
  assert.ok(cmd.x >= SAFE_MIN && cmd.x <= SAFE_MAX, 'x must be in safe area');
  assert.ok(cmd.y >= SAFE_MIN && cmd.y <= SAFE_MAX, 'y must be in safe area');
  assert.equal(cmd.scale, 1.0);
});

test('motion.control command object has correct shape after clamp+snap', () => {
  const raw = { x: 0.99, y: 0.5, scale: 1.1, sceneId: 'sc_test1' };
  const { x, y } = snapToCenter(...Object.values(clampSafeArea(raw.x, raw.y)));
  const cmd = { type: 'motion.control', sceneId: raw.sceneId, x, y, scale: raw.scale };
  assert.equal(cmd.type, 'motion.control');
  assert.ok(cmd.x <= SAFE_MAX, 'x must not exceed SAFE_MAX');
  assert.equal(cmd.y, 0.5, 'y exactly 0.5 snaps');
  assert.equal(cmd.sceneId, 'sc_test1');
});

// ── Hinglish aria-label tests (Task 3) ────────────────────────────────────

test('CAPTION_HANDLE_LABEL is the Hinglish short label "Caption ki jagah"', () => {
  assert.equal(CAPTION_HANDLE_LABEL, 'Caption ki jagah',
    'Caption handle aria-label must match the Hinglish label used in the editor UI');
});

test('CARD_HANDLE_LABEL is the Hinglish short label "Card ki jagah"', () => {
  assert.equal(CARD_HANDLE_LABEL, 'Card ki jagah',
    'Card handle aria-label must match the Hinglish label used in the editor UI');
});
