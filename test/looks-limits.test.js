// P1D D1: the fixed limits of the Make screen. Pure.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/looks-limits.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { LIMITS, REMAKES_PER_VIDEO, WAITING_PER_VIDEO, CLIPS_PER_MIX, HISTORY_KEEP } from '../src/looks/limits.js';

test('limits: the numbers of the plan (Q3, Q4)', () => {
  assert.equal(REMAKES_PER_VIDEO, 10);
  assert.equal(WAITING_PER_VIDEO, 3);
  assert.equal(CLIPS_PER_MIX, 2);
  assert.equal(HISTORY_KEEP, 20);
});

test('limits: LIMITS holds the same numbers and cannot be changed', () => {
  assert.deepEqual({ ...LIMITS }, { REMAKES_PER_VIDEO: 10, WAITING_PER_VIDEO: 3, CLIPS_PER_MIX: 2, HISTORY_KEEP: 20 });
  assert.ok(Object.isFrozen(LIMITS));
  assert.throws(() => { 'use strict'; LIMITS.CLIPS_PER_MIX = 99; }, TypeError);
});
