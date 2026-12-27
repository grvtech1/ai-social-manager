// P1C PR C2: the Changes log reads word cuts and inserts in plain words (diffProjects items + the client's labels).
import test from 'node:test';
import assert from 'node:assert/strict';
import { diffProjects } from '../src/content/edit-diff/index.js';
import { EDITOR_CHANGES, EDITOR_SUGGEST } from '../public/js/strings.js';
import { diffSummary } from '../public/js/editor-diff-lines.js';
import { actionLabel } from '../public/js/editor-changes-model.js';
import { afterCommands, baseContext, baseProject, deepFreeze, takeWords } from './edit-diff-helpers.js';

const ctx = { takeWords: takeWords(48), takeLimit: 24, author: 'owner' };
const cut = (firstWord, lastWord, flag = true) => [{ type: 'words.cut', takeId: 'tk_a', ranges: [{ firstWord, lastWord }], cut: flag }, ctx];
const set = (fromWord, toWord, look = 'text') => [{ type: 'insert.set', takeId: 'tk_a', fromWord, toWord, look }, ctx];

test('cutting words is a cut item with the words, the take range and fewer seconds', () => {
  const before = deepFreeze(baseProject());
  const after = afterCommands(before, cut(2, 3));
  const items = diffProjects(before, after, baseContext());
  const item = items.find((i) => i.kind === 'cut');
  assert.equal(item.labelKey, 'diff.cut.cut_words');
  assert.equal(item.command, 'words.cut');
  assert.equal(item.sceneId, 'hook');
  assert.deepEqual(item.takeRange, { takeId: 'tk_a', from: 1, to: 1.9, clock: 'take' });
  assert.deepEqual(item.words.map((w) => w.text), ['w2', 'w3']);
  assert.ok(item.deltaSeconds < 0);
  assert.ok(items.some((i) => i.kind === 'length'), 'the video gets shorter');
});

test('keeping the words again is a restore', () => {
  const cutOnce = afterCommands(baseProject(), cut(2, 3));
  const back = afterCommands(cutOnce, cut(2, 3, false));
  const item = diffProjects(cutOnce, back, baseContext()).find((i) => i.kind === 'cut');
  assert.equal(item.labelKey, 'diff.cut.restore_words');
  assert.ok(item.deltaSeconds > 0);
});

test('an insert added, changed and removed reads as such', () => {
  const before = baseProject();
  const added = afterCommands(before, set(0, 3));
  const add = diffProjects(before, added, baseContext()).filter((i) => i.field === 'insert');
  assert.deepEqual(add.map((i) => [i.kind, i.labelKey, i.command, i.sceneId]), [['other', 'diff.insert.add', 'insert.set', 'hook']]);
  assert.equal(add[0].after.look, 'text');
  const changed = afterCommands(added, set(0, 5, '3d'));
  assert.deepEqual(diffProjects(added, changed, baseContext()).filter((i) => i.field === 'insert').map((i) => [i.labelKey, i.before.look, i.after.look]), [['diff.insert.change', 'text', '3d']]);
  const removed = afterCommands(added, [{ type: 'insert.clear', takeId: 'tk_a', fromWord: 0 }, {}]);
  assert.deepEqual(diffProjects(added, removed, baseContext()).filter((i) => i.field === 'insert').map((i) => [i.labelKey, i.command, i.after]), [['diff.insert.remove', 'insert.clear', null]]);
});

test('another part or another place of the same file over the words is a change, and says which', () => {
  const file = (start, place) => ({ ...set(0, 3)[0], look: 'file', file: { assetId: 'ast_clip', start, place } });
  const project = (command) => afterCommands(baseProject(), [command, { ...ctx, overFile: { id: 'ast_clip', moving: true, seconds: 10 } }]);
  const [item, ...more] = diffProjects(project(file(0, 'full')), project(file(2.5, 'above')), baseContext()).filter((i) => i.field === 'insert');
  assert.equal(more.length, 0);
  assert.deepEqual([item.labelKey, item.before.file, item.after.file], ['diff.insert.change', { assetId: 'ast_clip', start: 0, place: 'full' }, { assetId: 'ast_clip', start: 2.5, place: 'above' }]);
});

test('every new label has plain text on the client', () => {
  for (const key of ['diff.cut.cut_words', 'diff.cut.restore_words', 'diff.insert.add', 'diff.insert.change', 'diff.insert.remove']) {
    assert.equal(typeof EDITOR_SUGGEST.diffTitles[key], 'string', key);
    assert.match(EDITOR_SUGGEST.diffTitles[key], /^[A-Z][a-z ]+$/, key);
  }
  for (const kind of ['words.cut', 'insert.set', 'insert.clear']) {
    assert.equal(typeof EDITOR_CHANGES.actions[kind], 'string', kind);
    assert.notEqual(actionLabel([kind]), EDITOR_SUGGEST.changeFallback, kind);
  }
  const before = baseProject();
  const [item] = diffProjects(before, afterCommands(before, cut(2, 3)), baseContext());
  assert.equal(diffSummary(item).title, 'Cut words');
});
