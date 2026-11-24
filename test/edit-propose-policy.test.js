// R5 P3a: who may get suggestions at all (src/content/edit-propose/policy.js).
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/edit-propose-policy.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_ITEMS, REFUSAL, refusalFor } from '../src/content/edit-propose/policy.js';

test('a baked version (Stage import, native 3D reel) is refused with the plain reason', () => {
  assert.equal(refusalFor({ createdBy: 'import' }), 'Made in Stage/3D: change it there and import again');
  assert.equal(refusalFor({ createdBy: 'reels.render' }), REFUSAL.baked);
  assert.equal(refusalFor({ createdBy: 'owner', imported: true }), REFUSAL.baked, 'a later version of a baked reel keeps the render flag');
  assert.equal(refusalFor({ createdBy: 'import', aiMode: 'main' }), REFUSAL.baked, 'the baked reason comes first');
});

test('the main AI (may cost money) and unknown routes are refused', () => {
  assert.equal(refusalFor({ createdBy: 'owner', aiMode: 'main' }), 'Suggestions use only free AI. Switch AI Edit to Free in Settings.');
  assert.equal(refusalFor({ createdBy: 'owner', aiMode: 'banana' }), REFUSAL.paid);
  assert.equal(refusalFor({ createdBy: 'owner', aiMode: null }), REFUSAL.paid, 'null is not "not set"');
});

test('free and local routes on an app-made version are allowed; no route set means the default, free', () => {
  assert.equal(refusalFor({ createdBy: 'owner' }), null);
  assert.equal(refusalFor({ createdBy: 'takes', aiMode: 'free' }), null);
  assert.equal(refusalFor({ createdBy: 'user', aiMode: 'local' }), null);
});

test('an unknown origin fails closed', () => {
  for (const ctx of [undefined, null, {}, { aiMode: 'free' }, { createdBy: '' }, { createdBy: 5 }, 'import', []]) {
    assert.equal(refusalFor(ctx), REFUSAL.unknown, JSON.stringify(ctx));
  }
});

test('one proposal holds at most 12 changes', () => {
  assert.equal(MAX_ITEMS, 12);
});
