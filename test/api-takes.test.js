// His changes to the takes plan: switching a point to another of its attempts (the old one becomes
// an alternative), and choosing which runs of words he added stay — only attempts and runs the plan
// already has are accepted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { decideLine, dropRuns, excludeRanges, paceOf, pausesOf, switchAttempt } from '../src/web/api-takes.js';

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

test('excludeRanges: real times, forward, inside the take; at most ten; anything else refused', () => {
  assert.deepEqual(excludeRanges({ ranges: [{ from: '1.5', to: 3 }] }, 10), [{ from: 1.5, to: 3 }]);
  assert.deepEqual(excludeRanges({}, 10), [], 'none: use all of it');
  for (const bad of [{ from: 2, to: 1 }, { from: -1, to: 1 }, { from: 1, to: 11 }, { from: 'x', to: 2 }, { from: 0, to: 'Infinity' }, null]) {
    assert.throws(() => excludeRanges({ ranges: [bad] }, 10), /runs from a time to a later one/, JSON.stringify(bad));
  }
  assert.throws(() => excludeRanges({ ranges: [{ from: 0, to: 'Infinity' }] }), /later one/, 'a take not measured yet still needs a real end');
  assert.throws(() => excludeRanges({ ranges: Array.from({ length: 11 }, (_, i) => ({ from: i, to: i + 0.5 })) }, 20), /At most 10/);
});

test('dropRuns: the runs named go, the rest stay; a run the point does not have is refused', () => {
  const next = dropRuns(POINT, [{ start: 2.1, end: 3.4 }]);
  assert.deepEqual([next.added, next.drop], [[RUN_B], [RUN_A]]);
  assert.deepEqual(dropRuns(POINT, []).drop, [], 'keep everything');
  assert.throws(() => dropRuns(POINT, [{ start: 9, end: 9.5 }]), /not a part he added/);
});

const LINES_PLAN = {
  engine: 'lines', madeAt: 'x', by: 'lines', points: [],
  lines: [{ id: 'hook:1', sceneId: 'hook', text: 'AI ne police ko tip di.', status: 'kept', takeId: 'ast_a', start: 1, end: 3, coverage: 1, why: 'the only telling' },
    { id: 'cta:1', sceneId: 'cta', text: 'Comment mein batao.', status: 'missing', why: 'not said in any take' }],
  pieces: [], leftOut: [],
};

test('decideLine: a line no take holds left out or back to waiting; a line in a take dropped or put back, never a point\'s last; a points plan is refused', () => {
  const left = decideLine(LINES_PLAN, 'cta:1', 'leave');
  assert.equal(left.lines[1].decision, 'leave');
  assert.equal(LINES_PLAN.lines[1].decision, undefined, 'the plan itself is not changed');
  assert.equal('decision' in decideLine(left, 'cta:1', null).lines[1], false, 'waiting again: no decision kept');
  assert.throws(() => decideLine(LINES_PLAN, 'hook:1', 'leave'), /only line of point 1 in your takes/);
  const two = { ...LINES_PLAN, lines: [LINES_PLAN.lines[0], { ...LINES_PLAN.lines[0], id: 'hook:2', text: 'Kisi ko pata nahi chala.', start: 3.2, end: 5 }, LINES_PLAN.lines[1]] };
  const dropped = decideLine(two, 'hook:2', 'leave');
  assert.deepEqual([dropped.lines[1].status, dropped.lines[1].decision], ['dropped', 'drop']);
  assert.deepEqual([decideLine(dropped, 'hook:2', null).lines[1].status, decideLine(dropped, 'hook:2', null).lines[1].decision], ['kept', undefined]);
  assert.throws(() => decideLine(LINES_PLAN, 'nope:1', 'leave'), /Line/);
  assert.throws(() => decideLine(LINES_PLAN, 'cta:1', 'drop-it'), /left out/);
  assert.throws(() => decideLine({ ...LINES_PLAN, engine: undefined }, 'cta:1', 'leave'), /point by point/);
});

test('pausesOf: his face and B-roll pauses for a video, x0.6 to x1.4 each, or back to the video\'s own (null); anything else refused', () => {
  assert.deepEqual(pausesOf({ face: '1.2' }), { face: 1.2 });
  assert.deepEqual(pausesOf({ broll: 0.849, face: null }), { broll: 0.85, face: null });
  for (const bad of [{ face: 0.5 }, { broll: 1.5 }, { face: 'long' }, { broll: Infinity }]) assert.throws(() => pausesOf(bad), /x0\.6 to x1\.4/, JSON.stringify(bad));
  assert.throws(() => pausesOf({}), /face or B-roll/);
  assert.throws(() => pausesOf({ all: 1.2 }), /face or B-roll/);
  for (const bad of ['x', 5, true, null, [1.2]]) assert.throws(() => pausesOf(bad), /face or B-roll/, `${JSON.stringify(bad)}: refused, never a crash`);
  assert.throws(() => pausesOf(JSON.parse('{"__proto__": {"face": 1.2}}')), /face or B-roll/, 'only its own keys count');
});

test('paceOf: from 1 (as recorded) to 1.05, two decimals; anything else refused', () => {
  assert.equal(paceOf({ speed: '1.03' }), 1.03);
  assert.equal(paceOf({ speed: 1.0449 }), 1.04);
  for (const bad of [0.9, 1.06, 'fast', null, Infinity]) assert.throws(() => paceOf({ speed: bad }), /from 1/, String(bad));
});
