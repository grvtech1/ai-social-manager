// smoothness kit (page/util.js): pure, bounded, reaches its target; and the chip `at` field is in the page spec untouched.
import test from 'node:test';
import assert from 'node:assert/strict';
import { easeInOut, settle, springDamped, dampedSine, followVoice, softPunch } from '../../src/reels/engine/page/util.js';

test('easeInOut: 0 -> 1, monotonic, slow at both ends, clamped', () => {
  assert.equal(easeInOut(-1), 0); assert.equal(easeInOut(2), 1); assert.equal(easeInOut(0.5), 0.5);
  let prev = -1; for (let i = 0; i <= 20; i++) { const v = easeInOut(i / 20); assert.ok(v >= prev); prev = v; }
  assert.ok(easeInOut(0.1) < 0.1 && easeInOut(0.9) > 0.9);
});
test('settle: nothing before t0, outCubic after, 1 at the end and beyond', () => {
  assert.equal(settle(0.5, 1), 0); assert.equal(settle(1, 1), 0); assert.ok(settle(1.1, 1, 0.35) > 0.5); assert.equal(settle(5, 1), 1);
});
test('springDamped: 0 before, a soft overshoot at c=0.55, converges to 1, no overshoot when critically damped', () => {
  assert.equal(springDamped(-1), 0);
  const peak = Math.max(...Array.from({ length: 200 }, (_, i) => springDamped(i / 100)));
  assert.ok(peak > 1.0 && peak < 1.2, `peak ${peak}`);
  assert.ok(Math.abs(springDamped(3) - 1) < 1e-3);
  assert.ok(Math.max(...Array.from({ length: 200 }, (_, i) => springDamped(i / 100, 12, 0.999))) <= 1.001);
});
test('dampedSine: zero before t0 and decays', () => {
  assert.equal(dampedSine(0.5, 1), 0); assert.ok(Math.abs(dampedSine(3, 1)) < 0.01);
});
test('followVoice reaches 1 exactly when the key word is spoken, by text or index', () => {
  const words = [{ w: 'maang', t: 1.0 }, { w: 'lagbhag', t: 1.6 }, { w: 'terah', t: 2.6 }, { w: 'tak', t: 3.2 }];
  const f = followVoice(words, 'terah'), g = followVoice(words, 2);
  assert.equal(f(1.0), 0); assert.equal(f(2.6), 1); assert.equal(f(3.5), 1); assert.equal(g(1.8), f(1.8));
  assert.ok(f(1.8) > 0 && f(1.8) < 1);
});
test('softPunch is bounded and only touches one prop: scale <= 1.06, nudge <= 12 px, rim <= 0.45, nothing outside its window', () => {
  assert.deepEqual(softPunch(0.9, 1), { s: 1, dy: 0, rim: 0 }); assert.deepEqual(softPunch(1.4, 1), { s: 1, dy: 0, rim: 0 });
  for (let i = 0; i < 40; i++) { const p = softPunch(1 + i / 100, 1, { scale: 0.5, nudge: 99 }); assert.ok(p.s >= 1 && p.s <= 1.06 && p.dy >= -12 && p.dy <= 0 && p.rim <= 0.45); }
});
