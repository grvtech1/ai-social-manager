// The Changes log reads footage effects in plain words (diffProjects items + the client's labels).
import test from 'node:test';
import assert from 'node:assert/strict';
import { diffProjects } from '../src/content/edit-diff/index.js';
import { EDITOR_CHANGES, EDITOR_SUGGEST } from '../public/js/strings.js';
import { actionLabel } from '../public/js/editor-changes-model.js';
import { afterCommands, baseContext, baseProject, deepFreeze, takeWords } from './edit-diff-helpers.js';

const ctx = { takeWords: takeWords(48), takeLimit: 24, author: 'owner' };
const run = (command) => [command, ctx];
const add = run({ type: 'effect.set', effect: 'zoom', takeId: 'tk_a', firstWord: 0, lastWord: 1 });
const effectItems = (before, after) => diffProjects(before, after, baseContext()).filter((i) => i.field === 'footage_effect');

test('an effect added, changed and removed reads as such, on its point', () => {
  const before = deepFreeze(baseProject());
  const added = afterCommands(before, add);
  assert.deepEqual(effectItems(before, added).map((i) => [i.kind, i.labelKey, i.command, i.sceneId, i.after.effect, i.after.size]),
    [['other', 'diff.effect.add', 'effect.set', 'hook', 'zoom', 'medium']]);
  const changed = afterCommands(added, run({ type: 'effect.set', id: 'fx1', params: { size: 'big' } }));
  assert.deepEqual(effectItems(added, changed).map((i) => [i.labelKey, i.before.size, i.after.size]), [['diff.effect.change', 'medium', 'big']]);
  const removed = afterCommands(added, run({ type: 'effect.clear', id: 'fx1' }));
  assert.deepEqual(effectItems(added, removed).map((i) => [i.labelKey, i.command, i.after]), [['diff.effect.remove', 'effect.clear', null]]);
});

test('every effect label has plain text on the client', () => {
  for (const key of ['diff.effect.add', 'diff.effect.change', 'diff.effect.remove']) assert.match(EDITOR_SUGGEST.diffTitles[key] ?? '', /^[A-Z][a-z ]+$/, key);
  for (const kind of ['effect.set', 'effect.move', 'effect.clear']) {
    assert.equal(typeof EDITOR_CHANGES.actions[kind], 'string', kind);
    assert.equal(typeof EDITOR_SUGGEST.kinds[kind], 'string', kind);
    assert.notEqual(actionLabel([kind]), EDITOR_SUGGEST.changeFallback, kind);
  }
});
