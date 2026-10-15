// His changes to the takes plan: switching a point to another of its attempts (the old one becomes
// an alternative), and choosing which runs of words he added stay — only attempts and runs the plan
// already has are accepted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { dropRuns, switchAttempt } from '../src/web/api-takes.js';

const RUN_A = { start: 2.1, end: 3.4, text: 'maine khud dekha' };
const RUN_B = { start: 4.0, end: 5.2, text: 'sach mein' };
const POINT = {
  sceneId: 'ctx', takeId: 'ast_a', start: 1, end: 6, score: 0.9, why: 'Score 0.9', added: [RUN_A], drop: [RUN_B],
  alternatives: [{ takeId: 'ast_b', start: 10, end: 14, score: 0.8, added: [] }],
};

test('switchAttempt: the alternative becomes the choice, the old choice an alternative with all its runs; unknown attempts refused', () => {
  const next = switchAttempt(POINT, { takeId: 'ast_b', start: 10, end: 14 });
  assert.deepEqual([next.takeId, next.start, next.end, next.score, next.why], ['ast_b', 10, 14, 0.8, 'Chosen by you.']);
  assert.deepEqual(next.alternatives, [{ takeId: 'ast_a', start: 1, end: 6, score: 0.9, added: [RUN_A, RUN_B] }]);
  assert.deepEqual([next.added, next.drop], [[], []]);
  assert.throws(() => switchAttempt(POINT, { takeId: 'ast_c', start: 0, end: 1 }), /not one of this point's/);
  assert.equal(POINT.takeId, 'ast_a', 'the plan point itself is not changed');
});

test('dropRuns: the runs named go, the rest stay; a run the point does not have is refused', () => {
  const next = dropRuns(POINT, [{ start: 2.1, end: 3.4 }]);
  assert.deepEqual([next.added, next.drop], [[RUN_B], [RUN_A]]);
  assert.deepEqual(dropRuns(POINT, []).drop, [], 'keep everything');
  assert.throws(() => dropRuns(POINT, [{ start: 9, end: 9.5 }]), /not a part he added/);
});
