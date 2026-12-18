// W3.2: the new app's list of checks only he can judge is the server's own list (src/qc/check-classes.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { CREATOR_ONLY_CHECK_IDS } from '../src/qc/check-classes.js';
import { CREATOR_CHECK_IDS } from '../public/v5/features/review/check-ids.js';

test('the v5 list of checks only he can judge equals the server list', () => {
  assert.deepEqual([...CREATOR_CHECK_IDS].sort(), [...CREATOR_ONLY_CHECK_IDS].sort());
  assert.ok(Object.isFrozen(CREATOR_CHECK_IDS));
});
