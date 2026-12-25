// luma-white.test.mjs - the luma gate knows an "insert on white": a SHOT beat with params.bg "white" (a clip made to be multiplied over a desk's paper) may have a background as bright as 1.0;
// every other beat keeps its theme's range. Pure: the range function only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lumaRange } from '../../src/reels/engine/lib/gate.mjs';
import { BAR } from '../../src/reels/engine/bar.mjs';

test('a shot on white may reach luma 1.0 and keeps the paper floor; nothing else changes', () => {
  assert.deepEqual(lumaRange({ theme: 'paper', params: { bg: 'white' } }, true), [BAR.luma.paper[0], 1]);
  assert.deepEqual(lumaRange({ theme: 'paper', params: { bg: 'paper' } }, true), BAR.luma.paper);
  assert.deepEqual(lumaRange({ theme: 'paper', params: {} }, true), BAR.luma.paper);
  assert.deepEqual(lumaRange({ theme: 'paper' }, true), BAR.luma.paper);
  assert.deepEqual(lumaRange({ theme: 'paper', params: { bg: 'white' } }, false), BAR.luma.paper, 'a reel never gets it');
  assert.deepEqual(lumaRange({ theme: 'dark', params: { bg: 'white' } }, true), BAR.luma.dark, 'a dark beat never gets it');
});
