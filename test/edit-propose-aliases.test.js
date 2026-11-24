// R5 P3a: short aliases instead of real ids (src/content/edit-propose/aliases.js).
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/edit-propose-aliases.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { aliasOf, aliasesFor, buildAliases, realId, resolveCommand } from '../src/content/edit-propose/aliases.js';
import { SCENE_IDS, TAKE_ID, deepFreeze, makeProject } from './edit-propose-fixture.js';

const aliases = () => buildAliases({ scene: ['hook', 's1', 's2'], line: ['hook:1', 'hook:2'], take: ['ast_take_real_1'] });

test('aliases are short, in order, and map both ways', () => {
  const a = aliases();
  assert.equal(aliasOf(a, 'scene', 'hook'), 'p1');
  assert.equal(aliasOf(a, 'scene', 's2'), 'p3');
  assert.equal(aliasOf(a, 'line', 'hook:2'), 'l2');
  assert.equal(aliasOf(a, 'take', 'ast_take_real_1'), 't1');
  assert.equal(realId(a, 'scene', 'p2'), 's1');
  assert.equal(realId(a, 'line', 'l1'), 'hook:1');
  assert.equal(realId(a, 'take', 't1'), 'ast_take_real_1');
});

test('an unknown alias, a real id or a wrong kind never maps', () => {
  const a = aliases();
  for (const bad of ['p9', 'p0', 'p01', 'hook', 's1', 'ast_take_real_1', 'l1 ', 'P1', '', '__proto__', 'constructor', 'toString', 'p1.5', null, undefined, 7, {}, ['p1']]) {
    assert.equal(realId(a, 'scene', bad), null, String(bad));
  }
  assert.equal(realId(a, 'scene', 'l1'), null, 'a line alias is not a point');
  assert.equal(realId(a, 'bogus', 'p1'), null);
  assert.equal(aliasOf(a, 'scene', 'nope'), null);
  assert.equal(aliasOf(a, 'bogus', 'hook'), null);
});

test('buildAliases ignores ids that are not usable and repeats', () => {
  const a = buildAliases({ scene: ['a', 'a', '', null, 5, 'b'], line: undefined, take: 'not a list' });
  assert.equal(aliasOf(a, 'scene', 'a'), 'p1');
  assert.equal(aliasOf(a, 'scene', 'b'), 'p2');
  assert.equal(realId(a, 'scene', 'p3'), null);
  assert.equal(realId(a, 'line', 'l1'), null);
  assert.equal(realId(a, 'take', 't1'), null);
});

test('aliasesFor reads the project: points, lines, and the takes it was given', () => {
  const a = aliasesFor(makeProject(), [TAKE_ID]);
  assert.deepEqual(SCENE_IDS.map((id) => aliasOf(a, 'scene', id)), ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']);
  assert.equal(aliasOf(a, 'line', 's1:2'), 'l4');
  assert.equal(aliasOf(a, 'take', TAKE_ID), 't1');
  const empty = aliasesFor({ package: { scenes: [] } }, []);
  assert.equal(realId(empty, 'scene', 'p1'), null);
  const broken = aliasesFor(null, undefined);
  assert.equal(realId(broken, 'scene', 'p1'), null);
});

test('resolveCommand turns aliases back into real ids and changes nothing else', () => {
  const a = aliases();
  const moved = deepFreeze({ type: 'point.move', sceneId: 'p2', toIndex: 2 });
  assert.deepEqual(resolveCommand(moved, a), { command: { type: 'point.move', sceneId: 's1', toIndex: 2 } });
  assert.deepEqual(resolveCommand({ type: 'line.decision', lineId: 'l2', decision: 'drop' }, a).command, { type: 'line.decision', lineId: 'hook:2', decision: 'drop' });
  assert.deepEqual(resolveCommand({ type: 'take.exclude', takeId: 't1', firstWord: 1, lastWord: 2 }, a).command, { type: 'take.exclude', takeId: 'ast_take_real_1', firstWord: 1, lastWord: 2 });
  assert.deepEqual(resolveCommand({ type: 'pace.set', speed: 1.02 }, a), { command: { type: 'pace.set', speed: 1.02 } });
});

test('resolveCommand says which id does not exist, in plain words', () => {
  const a = aliases();
  assert.deepEqual(resolveCommand({ type: 'point.move', sceneId: 'p9', toIndex: 1 }, a), { reason: 'Point p9 does not exist' });
  assert.deepEqual(resolveCommand({ type: 'line.decision', lineId: 'hook:1', decision: 'drop' }, a), { reason: 'Line ? does not exist' }, 'a real id is not an alias; it is not echoed');
  assert.match(resolveCommand({ type: 'take.exclude', takeId: 't7', firstWord: 1, lastWord: 2 }, a).reason, /^Take t7 does not exist$/);
  assert.match(resolveCommand({ type: 'point.move', sceneId: '<script>alert(1)</script>', toIndex: 1 }, a).reason, /^Point \? does not exist$/);
  assert.match(resolveCommand({ type: 'point.move', sceneId: 7, toIndex: 1 }, a).reason, /does not exist/);
});
