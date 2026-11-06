// the served presenter rig takes its pose-dissolve length from the spec; default = hard swap (no double exposure at pose changes)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { patchRig } from '../../src/reels/engine/lib/rigpatch.mjs';
import { MUSE_RIG_JS } from '../../src/reels/engine/lib/paths.mjs';
import { pageSpec } from '../../src/reels/engine/lib/spec.mjs';
import { loadFixture, variant } from './helpers.mjs';

test('the real muse-rig.js is patched, still compiles, and no longer divides by the fixed FADE', () => {
  const out = patchRig(fs.readFileSync(MUSE_RIG_JS, 'utf8'));
  assert.ok(out, 'patch must apply to the shared rig');
  assert.doesNotThrow(() => new vm.Script(out));
  assert.ok(!/\(t - t0\) \/ FADE\)/.test(out));
});

test('the patched expression: no pose fade -> u is exactly 1 (also on the very frame of the change); a fade -> a clamped ramp', () => {
  const src = patchRig(fs.readFileSync(MUSE_RIG_JS, 'utf8'));
  const expr = /const FD = [^;]+; const u = [^;]+;/.exec(src)[0];
  const u = (win, t, t0) => vm.runInNewContext(`${expr}; u`, { window: win, Math, t, t0 });
  assert.equal(u({}, 5, 5), 1);                                   // t == t0: 0/0 would be NaN without the guard
  assert.equal(u({ __poseFade: 0 }, 5.01, 5), 1);
  assert.equal(u({ __poseFade: 0.1 }, 5, 5), 0);
  assert.ok(Math.abs(u({ __poseFade: 0.1 }, 5.05, 5) - 0.5) < 1e-9);
  assert.equal(u({ __poseFade: 0.1 }, 6, 5), 1);
});

test('patchRig refuses a rig it does not recognise (the server then warns and serves it unchanged)', () => {
  assert.equal(patchRig('// some other rig'), null);
});

test('presenter.fade in the spec reaches the page spec; the default is a hard swap', () => {
  assert.equal(pageSpec(loadFixture()).poseFade, 0);
  assert.equal(pageSpec(variant((r) => { r.presenter = { fade: 0.067 }; })).poseFade, 0.067);
});
