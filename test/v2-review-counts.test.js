import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewCounts } from '../public/v2/features/videos/review-counts.js';

test('review counts are numbers only, including empty groups', () => {
  const rows = n => Array.from({ length: n }, () => ({}));
  for (const [passed, warns, manual] of [[5, 2, 6], [1, 1, 0], [0, 0, 0]]) {
    const q = { passed: rows(passed), warns: rows(warns), manual: rows(manual) };
    assert.deepEqual(reviewCounts(q), { passed, warns, manual });
  }
});
