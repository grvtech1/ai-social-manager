import test from 'node:test';
import assert from 'node:assert/strict';
import { diffProjects } from '../src/content/edit-diff/index.js';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { baseProject, baseContext, afterCommands, only, withPackage } from './edit-diff-helpers.js';

const ids = (project) => project.package.scenes.map((s) => s.id);
const move = (sceneId, toIndex) => ({ type: 'point.move', sceneId, toIndex });
const moves = (before, after) => only(diffProjects(before, after, baseContext()), 'order').filter((i) => i.change === 'move');

test('a single move names the point the owner moved: forward, backward, to the start and to the end', () => {
  const cases = [
    ['s4', 2, 's4', 'backward by one'],
    ['s3', 1, 's3', 'backward by one, near the start'],
    ['s5', 1, 's5', 'to the start (the hook stays first)'],
    ['s5', 2, 's5', 'backward by two'],
    ['s2', 4, 's2', 'to the end (the call to action stays last)'],
    ['s2', 3, 's2', 'forward by two'],
    ['s3', 4, 's3', 'forward by two, to the end'],
    ['s4', 1, 's4', 'backward by two'],
  ];
  const before = baseProject();
  for (const [sceneId, toIndex, reported, why] of cases) {
    const after = afterCommands(before, move(sceneId, toIndex));
    const found = moves(before, after);
    assert.equal(found.length, 1, why);
    assert.equal(found[0].sceneId, reported, why);
    assert.equal(found[0].after.index, toIndex, why);
  }
});

test('every single move of the fixture replays: the reported command applied to the old project gives the new order', () => {
  const before = baseProject();
  for (const sceneId of ['s2', 's3', 's4', 's5']) {
    for (const toIndex of [1, 2, 3, 4]) {
      const after = afterCommands(before, move(sceneId, toIndex));
      const found = moves(before, after);
      assert.equal(found.length, sceneId === ids(after)[ids(before).indexOf(sceneId)] ? 0 : 1, `${sceneId} to ${toIndex}`);
      const replay = found.reduce((project, m) => applyEditorCommand(project, move(m.sceneId, m.after.index)).project, before);
      assert.deepEqual(ids(replay), ids(after), `${sceneId} to ${toIndex}`);
    }
  }
});

test('two moves are replayed in ascending new place, which the item says in replayOrder', () => {
  const before = baseProject();
  const after = afterCommands(before, move('s5', 1), move('s4', 2));
  const found = moves(before, after);
  assert.equal(found.length, 2);
  assert.deepEqual(found.map((m) => m.replayOrder), [0, 1]);
  assert.ok(found.every((m) => m.replayable === true));
  const replay = [...found].sort((a, b) => a.replayOrder - b.replayOrder)
    .reduce((project, m) => applyEditorCommand(project, move(m.sceneId, m.after.index)).project, before);
  assert.deepEqual(ids(replay), ids(after));
});

test('a move is not replayable on its own when the structure changed too, or custom caption cues exist', () => {
  const before = baseProject();
  const withRemoval = afterCommands(before, move('s4', 2), { type: 'point.remove', sceneId: 's5' });
  assert.ok(moves(before, withRemoval).every((m) => m.replayable === false));
  const withDuplicate = afterCommands(before, move('s4', 2), { type: 'point.duplicate', sceneId: 's2' });
  assert.ok(moves(before, withDuplicate).every((m) => m.replayable === false));
  const cues = (p) => { p.editSettings.captions.cues = [{ start: 0, end: 1, text: 'one' }]; };
  const locked = withPackage(before, cues);
  const reordered = withPackage(afterCommands(before, move('s4', 2)), cues);
  const found = moves(locked, reordered);
  assert.equal(found.length, 1);
  assert.equal(found[0].replayable, false);
  assert.throws(() => applyEditorCommand(locked, move('s4', 2)), /caption timings/);
});

test('an added point and the pieces of a double split have no old length and say so', () => {
  const before = baseProject();
  const added = withPackage(before, (p) => { p.scenes.splice(2, 0, { ...structuredClone(p.scenes[2]), id: 'extra', narration: 'A brand new idea appears here.' }); });
  const [add] = diffProjects(before, added, baseContext());
  assert.equal(add.change, 'add');
  assert.equal(add.lengthKnown, false);
  assert.equal(add.oldRange, null);
  const triple = withPackage(before, (p) => {
    const [a, b] = [p.scenes[2], p.scenes[2]];
    p.scenes.splice(2, 1, { ...structuredClone(a), narration: 'Roots go down first.' }, { ...structuredClone(b), id: 's3-2', narration: 'Leaves come' }, { ...structuredClone(b), id: 's3-3', narration: 'up later.' });
  });
  const items = only(diffProjects(before, triple, baseContext()), 'order');
  assert.ok(items.length >= 1);
  for (const item of items.filter((i) => i.change === 'add')) assert.equal(item.lengthKnown, false);
  const total = only(diffProjects(before, triple, baseContext()), 'length');
  assert.ok(total.every((t) => t.lengthComplete === false));
});

test('a real split and a real duplicate know their length (derived from the old point)', () => {
  const before = baseProject();
  const dup = diffProjects(before, afterCommands(before, { type: 'point.duplicate', sceneId: 's2' }), baseContext());
  assert.equal(dup[0].lengthKnown, true);
  assert.equal(only(dup, 'length')[0].lengthComplete, true);
  const split = diffProjects(before, afterCommands(before, { type: 'point.split', sceneId: 's3', wordIndex: 4 }), baseContext());
  assert.equal(split[0].lengthKnown, true);
});
