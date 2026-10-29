// Compose tests: overlay cap, correct shape, overlayChain for non-face layouts.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { composeMoveOverlays, overlayChain } from '../src/moves/compose.js';

function makeInstance(n) {
  return {
    uid: `uid-${n}`,
    move: 'count-up-fixture',
    version: 1,
    hash: `hash${n}`,
    params: { from: 0, to: n },
    start: n * 0.5,
    end: n * 0.5 + 1.0,
    box: { x: 40, y: 80, w: 300, h: 120 },
    layer: 'above',
    spans: [[0, 0.6]],
  };
}

test('composeMoveOverlays caps at 30 instances', () => {
  const instances = Array.from({ length: 35 }, (_, i) => makeInstance(i));
  const overlays = composeMoveOverlays(instances);
  assert.equal(overlays.length, 30, 'Must cap at 30 overlays (ffmpeg input limit)');
});

test('composeMoveOverlays produces correct composeFace overlay shape', () => {
  const inst = makeInstance(1);
  const [o] = composeMoveOverlays([inst]);
  assert.ok(o.sequence?.pattern, 'Must have sequence.pattern');
  assert.ok(o.sequence.pattern.includes(inst.hash), 'Pattern must contain the hash');
  assert.ok(o.sequence.pattern.endsWith('%04d.png'), 'Pattern must end with %04d.png');
  assert.equal(o.x, inst.box.x, 'x must match box.x');
  assert.equal(o.y, inst.box.y, 'y must match box.y');
  assert.equal(o.start, inst.start, 'start must match');
  assert.equal(o.end, inst.end, 'end must match');
  assert.equal(o.layer, inst.layer, 'layer must match');
  assert.equal(o.fadeIn, false, 'fadeIn must be false');
  assert.ok(o.moveId, 'moveId must be present (for render.js filtering)');
});

test('composeMoveOverlays returns empty array for no instances', () => {
  assert.deepEqual(composeMoveOverlays([]), []);
});

test('overlayChain produces same shape as composeMoveOverlays (for non-face layouts)', () => {
  const instances = [makeInstance(0), makeInstance(1)];
  const face = composeMoveOverlays(instances);
  const chain = overlayChain(instances);
  assert.equal(face.length, chain.length);
  for (let i = 0; i < face.length; i++) {
    assert.equal(face[i].sequence.pattern, chain[i].sequence.pattern);
    assert.equal(face[i].x, chain[i].x);
    assert.equal(face[i].start, chain[i].start);
  }
});

test('overlay cap holds at exactly 30 instances (not 29, not 31)', () => {
  const at30 = Array.from({ length: 30 }, (_, i) => makeInstance(i));
  const at31 = Array.from({ length: 31 }, (_, i) => makeInstance(i));
  assert.equal(composeMoveOverlays(at30).length, 30);
  assert.equal(composeMoveOverlays(at31).length, 30);
});
