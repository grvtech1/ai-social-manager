import test from 'node:test';
import assert from 'node:assert/strict';
import { diffProjects } from '../src/content/edit-diff/index.js';
import { baseProject, baseContext, afterCommands, withPackage } from './edit-diff-helpers.js';

const diff = (before, after) => diffProjects(before, after, baseContext());
const sole = (before, after) => {
  const items = diff(before, after);
  assert.equal(items.length, 1, JSON.stringify(items.map((i) => i.id)));
  return items[0];
};

test('a no-op pair of different projects objects still gives an empty diff', () => {
  const before = baseProject();
  assert.deepEqual(diff(before, withPackage(before, () => {})), []);
  assert.deepEqual(diff(before, withPackage(before, (p) => { p.takePlan.madeAt = '2026-11-25T00:00:00.000Z'; })), []);
});

test('a whole-point take switch is an "other" item with the old and new take', () => {
  const before = baseProject();
  const after = withPackage(before, (p) => { Object.assign(p.takePlan.points.find((x) => x.sceneId === 's2'), { takeId: 'tk_b', start: 0, end: 7, why: 'Chosen in the editor' }); });
  const item = sole(before, after);
  assert.equal(item.kind, 'other');
  assert.equal(item.field, 'take');
  assert.equal(item.labelKey, 'diff.other.take');
  assert.equal(item.sceneId, 's2');
  assert.deepEqual(item.before, { takeId: 'tk_a', start: 8, end: 16 });
  assert.deepEqual(item.after, { takeId: 'tk_b', start: 0, end: 7 });
});

// What line.take writes: the line, the pinned choice and the point that follows the first kept line.
function pinLine(p) {
  Object.assign(p.takePlan.lines.find((l) => l.id === 's2:1'), { takeId: 'tk_b', start: 20, end: 24, why: 'Chosen in the editor' });
  p.takePlan.lineChoices = [{ lineId: 's2:1', takeId: 'tk_b', start: 20, end: 24 }];
  Object.assign(p.takePlan.points.find((x) => x.sceneId === 's2'), { takeId: 'tk_b', start: 20, end: 24 });
}

test('a line take choice (status stays kept) is one "other" item, not an empty diff and not two items', () => {
  const before = baseProject();
  const item = sole(before, withPackage(before, pinLine));
  assert.equal(item.kind, 'other');
  assert.equal(item.field, 'line_take');
  assert.equal(item.sceneId, 's2');
  assert.equal(item.id, 'other:line_take:s2:1');
  assert.deepEqual(item.before, { takeId: 'tk_a', start: 8, end: 12, pinned: false });
  assert.deepEqual(item.after, { takeId: 'tk_b', start: 20, end: 24, pinned: true });
});

test('a pinned choice alone (without a moved line) is still reported', () => {
  const before = baseProject();
  const item = sole(before, withPackage(before, (p) => { p.takePlan.lineChoices = [{ lineId: 's2:1', takeId: 'tk_a', start: 8, end: 12 }]; }));
  assert.equal(item.field, 'line_take');
  assert.deepEqual([item.before.pinned, item.after.pinned], [false, true]);
});

test('dropping a line is still only a cut (no extra "other" item)', () => {
  const before = baseProject();
  const items = diff(before, afterCommands(before, { type: 'line.decision', lineId: 's2:1', decision: 'drop' }));
  assert.deepEqual(items.map((i) => i.kind), ['cut', 'length']);
});

test('voice.pick and a new narration asset are "other" items', () => {
  const before = withPackage(baseProject(), (p) => { p.voice = { engine: 'voxcpm2' }; });
  const picked = afterCommands(before, { type: 'voice.pick', unitId: 'u1', seed: 7 });
  const pick = sole(before, picked);
  assert.equal(pick.kind, 'other');
  assert.equal(pick.field, 'voice');
  assert.equal(pick.labelKey, 'diff.other.voice');
  assert.deepEqual(pick.after.pickedSeeds, [{ unitId: 'u1', seed: 7 }]);
  const rendered = withPackage(before, (p) => { p.voice.narrationAssetId = 'ast_voice2'; });
  const swap = sole(before, rendered);
  assert.deepEqual([swap.before.narrationAssetId, swap.after.narrationAssetId], [null, 'ast_voice2']);
});

test('asset.relink on a point source video is an "other" item for that point', () => {
  const before = baseProject();
  const after = afterCommands(before, [{ type: 'asset.relink', assetId: 'ast_stock', replacementAssetId: 'ast_new' }, { verifiedReplacement: 'ast_new' }]);
  const item = sole(before, after);
  assert.equal(item.field, 'broll');
  assert.equal(item.sceneId, 's4');
  assert.deepEqual([item.before.assetId, item.after.assetId], ['ast_stock', 'ast_new']);
});

test('a visual swap and a b-roll swap are "other" items with small plain summaries', () => {
  const before = baseProject();
  const visual = sole(before, withPackage(before, (p) => { p.scenes[1].visual = { type: 'title', kicker: 'New kicker', headline: 's2' }; }));
  assert.equal(visual.field, 'visual');
  assert.equal(visual.sceneId, 's2');
  assert.deepEqual(visual.before, { type: 'title', kicker: 'Garden basics', headline: 's2' });
  assert.deepEqual(visual.after, { type: 'title', kicker: 'New kicker', headline: 's2' });
  const broll = sole(before, withPackage(before, (p) => { p.scenes[3].broll = { kind: 'motion', motion: { type: 'big', value: '18 July' } }; }));
  assert.equal(broll.field, 'broll');
  assert.deepEqual(broll.before, { kind: 'stock', assetId: 'ast_stock' });
  assert.deepEqual(broll.after, { kind: 'motion' });
});

test('a clip trim stays a layout item only; a layout change stays a layout item only', () => {
  const before = withPackage(baseProject(), (p) => { p.scenes[1].visual = { type: 'media', assetId: 'ast_clip', label: 'Illustration' }; });
  const trimmed = withPackage(before, (p) => { Object.assign(p.scenes[1].visual, { clipStart: 1, clipEnd: 3 }); });
  assert.deepEqual(diff(before, trimmed).map((i) => i.kind), ['layout']);
  assert.deepEqual(diff(before, afterCommands(before, { type: 'scene.layout', sceneId: 's2', layout: 'split' })).map((i) => i.kind), ['layout']);
});

test('a narration edit on a point that keeps its id is an "other" item with the old and new text', () => {
  const before = baseProject();
  const item = sole(before, withPackage(before, (p) => { p.scenes[2].narration = 'Roots go down first. Leaves come up soon.'; }));
  assert.equal(item.field, 'narration');
  assert.equal(item.sceneId, 's3');
  assert.deepEqual(item.before, { text: 'Roots go down first. Leaves come up later.' });
  assert.deepEqual(item.after, { text: 'Roots go down first. Leaves come up soon.' });
});

test('real structure commands (split, duplicate, move) add no "other" noise', () => {
  const before = baseProject();
  for (const command of [{ type: 'point.split', sceneId: 's3', wordIndex: 4 }, { type: 'point.duplicate', sceneId: 's2' }, { type: 'point.move', sceneId: 's4', toIndex: 2 }]) {
    const items = diff(before, afterCommands(before, command));
    assert.deepEqual(items.filter((i) => i.kind === 'other'), [], command.type);
  }
});

test('other items carry no command (the AI may not apply them) and plain values only', () => {
  const before = baseProject();
  const item = sole(before, withPackage(before, pinLine));
  assert.equal(item.command, null);
  assert.deepEqual(JSON.parse(JSON.stringify(item)), item);
});
