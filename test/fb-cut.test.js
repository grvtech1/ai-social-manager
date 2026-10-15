// The Facebook cut (Reels ≤ 90 s), planned before recording: hook and closing ask always; then the
// points with sourced facts, the takeaway, the rest — in the video's order, as many as fit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FB_TARGET_SECONDS, planFbCut, pointSeconds, WORDS_PER_SECOND } from '../src/scripting/fb-cut.js';

const say = (n) => Array.from({ length: n }, (_, i) => `w${i}`).join(' ');
const scene = (id, role, nWords, claimIds = []) => ({ id, role, narration: say(nWords), claimIds });

test('a video that fits needs no Facebook cut', () => {
  const pkg = { scenes: [scene('a', 'hook', 20), scene('b', 'context', 60), scene('c', 'cta', 15)] };
  const cut = planFbCut(pkg);
  assert.equal(cut.needed, false);
  assert.deepEqual(cut.sceneIds, ['a', 'b', 'c']);
  assert.ok(Math.abs(cut.seconds - 95 / WORDS_PER_SECOND) < 0.1);
});

test('a long video: hook and ask stay, sourced points first, in order, under the limit', () => {
  // 30 + 80 + 70 + 60 + 40 + 20 words ≈ 115 s at 2.6 words a second.
  const pkg = { scenes: [scene('hook', 'hook', 30), scene('ctx', 'context', 80), scene('fact1', 'explanation', 70, ['c1']), scene('take', 'takeaway', 60), scene('fact2', 'demo', 40, ['c2']), scene('cta', 'cta', 20)] };
  const cut = planFbCut(pkg);
  assert.equal(cut.needed, true);
  assert.deepEqual(cut.sceneIds, ['hook', 'fact1', 'take', 'fact2', 'cta']);
  assert.deepEqual(cut.dropped, ['ctx']);
  assert.ok(cut.seconds <= FB_TARGET_SECONDS, `${cut.seconds} s`);
});

test('real lengths from the recording replace the estimates', () => {
  const pkg = { scenes: [scene('a', 'hook', 10), scene('b', 'context', 10), scene('c', 'cta', 10)] };
  assert.equal(pointSeconds(pkg.scenes[1], { b: 50 }), 50);
  const cut = planFbCut(pkg, { durations: { a: 20, b: 60, c: 15 } });
  assert.equal(cut.needed, true);
  assert.deepEqual(cut.sceneIds, ['a', 'c']);
});
