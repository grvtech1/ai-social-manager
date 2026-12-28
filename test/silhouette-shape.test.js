import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { frameShape, headSpan } from '../src/media/silhouette.js';
import { captionClearanceCheck } from '../src/qc/caption-clearance.js';

test('a measured silhouette needs a head narrowing to a neck and then widening at shoulders', () => {
  const rows = Array.from({ length: 100 }, (_, i) => i < 10 ? 0 : i < 30 ? 0.30 : i < 40 ? 0.14 : 0.50);
  const shape = frameShape(rows);
  assert.equal(shape.headTop, 0.1);
  assert.equal(shape.neck, 0.3);
  assert.ok(Math.abs(shape.faceY - 0.216) < 1e-10);
});

test('empty rows and cropped constant-width foreground never become a measured neck', () => {
  assert.equal(frameShape(Array.from({ length: 100 }, (_, i) => i >= 25 && i < 75 ? 0.5 : 0)), null);
  assert.equal(frameShape(Array.from({ length: 100 }, (_, i) => i < 10 ? 0 : 0.5)), null);
  assert.equal(frameShape(Array.from({ length: 100 }, (_, i) => i < 10 ? 0 : i < 30 ? 0.3 : 0.14)), null);
  assert.equal(frameShape(Array(100).fill(0)), null);
});

test('unmeasured face clearance remains an exact-render creator check', () => {
  const check = captionClearanceCheck({ captionClearance: { status: 'unknown' } });
  assert.equal(check.status, 'manual');
  assert.equal(check.id, 'captions.face_clearance');
  assert.equal(captionClearanceCheck({ captionClearance: { status: 'measured', faceBottom: 900 } }), null);
  assert.equal(captionClearanceCheck({}), null);
});

test('measured captions above the head still need exact-render creator review; under a reserved header, where all of them stand, they do not', () => {
  for (const fields of [{ fallbacks: ['above-head'] }, { fallbacks: ['header', 'above-head'], headerHeight: 320 }]) {
    const check = captionClearanceCheck({ captionClearance: { status: 'measured', ...fields } });
    assert.equal(check.status, 'manual');
    assert.equal(check.id, 'captions.face_clearance');
    assert.match(check.detail, /above the head/);
  }
  for (const fields of [{ fallbacks: ['header'], headerHeight: 320 }, { headerHeight: 320 }]) {
    assert.equal(captionClearanceCheck({ captionClearance: { status: 'measured', ...fields } }).status, 'pass');
  }
  const unknown = captionClearanceCheck({ captionClearance: { status: 'unknown', fallbacks: ['header'], headerHeight: 320 } });
  assert.match(unknown.detail, /unmeasured/);
  assert.match(unknown.detail, /contained beneath/);
});

test('the width of a head: the outermost solid columns of its rows', () => {
  const w = 10;
  const matte = Buffer.alloc(w * 6); // one made-up frame: a head in columns 3..5, shoulders below
  for (const [row, from, to] of [[1, 4, 5], [2, 3, 6], [3, 4, 5], [4, 0, 10]]) matte.fill(255, row * w + from, row * w + to);
  assert.deepEqual(headSpan(matte, 0, w, 1, 4), { left: 0.3, right: 0.6 });
  assert.equal(headSpan(matte, 0, w, 0, 1), null);
});
