import test from 'node:test';
import assert from 'node:assert/strict';
import { diffProjects } from '../src/content/edit-diff/index.js';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { baseProject, baseContext, afterCommands, only, withPackage } from './edit-diff-helpers.js';

const ids = (project) => project.package.scenes.map((s) => s.id);
const splitS3 = (project) => withPackage(project, (p) => {
  const at = p.scenes.findIndex((s) => s.id === 's3');
  const right = { ...structuredClone(p.scenes[at]), id: 's3b', narration: 'Leaves come up later.' };
  p.scenes[at].narration = 'Roots go down first.';
  p.scenes.splice(at + 1, 0, right);
});

test('moving a point is one order item whose command, applied to the old project, gives the new order', () => {
  const before = baseProject();
  const after = afterCommands(before, { type: 'point.move', sceneId: 's4', toIndex: 2 });
  const items = diffProjects(before, after, baseContext());
  assert.equal(items.length, 1);
  const [move] = items;
  assert.equal(move.kind, 'order');
  assert.equal(move.labelKey, 'diff.order.move');
  assert.equal(move.command, 'point.move');
  assert.deepEqual(move.before.order, ids(before));
  assert.deepEqual(move.after.order, ids(after));
  const replay = applyEditorCommand(before, { type: 'point.move', sceneId: move.sceneId, toIndex: move.after.index }).project;
  assert.deepEqual(ids(replay), ids(after));
});

test('moving a point from the back reports only that point as moved', () => {
  const before = baseProject();
  const after = afterCommands(before, { type: 'point.move', sceneId: 's5', toIndex: 1 });
  const moves = only(diffProjects(before, after, baseContext()), 'order');
  assert.equal(moves.length, 1);
  assert.equal(moves[0].sceneId, 's5');
  assert.equal(moves[0].before.index, 4);
  assert.equal(moves[0].after.index, 1);
});

test('a moved point shows its old and new place on the video clock', () => {
  const before = baseProject();
  const after = afterCommands(before, { type: 'point.move', sceneId: 's5', toIndex: 1 });
  const [move] = diffProjects(before, after, baseContext());
  assert.deepEqual(move.oldRange, { from: 32, to: 40 });
  assert.deepEqual(move.newRange, { from: 8, to: 16 });
});

test('splitting a point is one split item that knows both halves and the word count', () => {
  const before = baseProject();
  const after = splitS3(before);
  const items = diffProjects(before, after, baseContext());
  assert.equal(items.length, 1);
  const [split] = items;
  assert.equal(split.labelKey, 'diff.order.split');
  assert.equal(split.command, 'point.split');
  assert.equal(split.sceneId, 's3');
  assert.equal(split.wordIndex, 4);
  assert.deepEqual(split.after.sceneIds, ['s3', 's3b']);
  assert.deepEqual(split.before.narrations, ['Roots go down first. Leaves come up later.']);
  assert.deepEqual(split.after.narrations, ['Roots go down first.', 'Leaves come up later.']);
  assert.deepEqual(split.oldRange, { from: 16, to: 24 });
  assert.deepEqual(split.newRange, { from: 16, to: 24 });
});

test('a split shares the old duration between both halves and later points keep their place', () => {
  const before = baseProject();
  const after = withPackage(splitS3(before), (p) => { p.scenes.find((s) => s.id === 's4').layout = 'split'; });
  const layout = only(diffProjects(before, after, baseContext()), 'layout')[0];
  assert.deepEqual(layout.newRange, { from: 24, to: 32 });
});

test('merging two points (the undo of a split) is one merge item without a command', () => {
  const split = splitS3(baseProject());
  const items = diffProjects(split, baseProject(), baseContext());
  assert.equal(items.length, 1);
  const [merge] = items;
  assert.equal(merge.labelKey, 'diff.order.merge');
  assert.equal(merge.command, null);
  assert.equal(merge.sceneId, 's3');
  assert.deepEqual(merge.before.sceneIds, ['s3', 's3b']);
});

test('duplicating a point is a duplicate item pointing at its source', () => {
  const before = baseProject();
  const after = withPackage(before, (p) => {
    const at = p.scenes.findIndex((s) => s.id === 's2');
    p.scenes.splice(at + 1, 0, { ...structuredClone(p.scenes[at]), id: 's2b', role: 'context' });
  });
  const [dup] = diffProjects(before, after, baseContext());
  assert.equal(dup.labelKey, 'diff.order.duplicate');
  assert.equal(dup.command, 'point.duplicate');
  assert.equal(dup.sceneId, 's2b');
  assert.equal(dup.sourceSceneId, 's2');
  assert.equal(dup.oldRange, null);
  assert.deepEqual(dup.newRange, { from: 16, to: 24 });
});

test('a new point with new words has no editor command', () => {
  const before = baseProject();
  const after = withPackage(before, (p) => { p.scenes.splice(2, 0, { ...structuredClone(p.scenes[2]), id: 'extra', narration: 'A brand new idea appears here.' }); });
  const [added] = diffProjects(before, after, baseContext());
  assert.equal(added.labelKey, 'diff.order.add');
  assert.equal(added.command, null);
  assert.equal(added.sceneId, 'extra');
});

test('after a merge the later points keep their place on the new clock', () => {
  const after = withPackage(baseProject(), (p) => { p.scenes.find((s) => s.id === 's4').layout = 'split'; });
  const [merge, layout] = diffProjects(splitS3(baseProject()), after, baseContext());
  assert.equal(merge.change, 'merge');
  assert.deepEqual(layout.newRange, { from: 24, to: 32 });
});
