// R5 P6: the 'effects' kind of the diff (what Apply would do to the approved effects), fed by the carry rule.
import test from 'node:test';
import assert from 'node:assert/strict';
import { diffProjects } from '../src/content/edit-diff/index.js';
import { carryTimeline } from '../src/moves/carry.js';
import { afterCommands, baseContext, baseProject, deepFreeze, only } from './edit-diff-helpers.js';

const at = (wordIdx) => ({ wordIdx, phrase: 'p' });
const change = (moveUid, kind, old = at(1), next = kind === 'dropped' || kind === 'ambiguous' ? null : at(2)) => ({ moveUid, kind, old, new: next });
const effects = (changes, recheck) => ({ changes, recheck });
const ctxWith = (e) => ({ ...baseContext(), effects: e });

test('without effects in the context the diff has no effects item and every other item is the same as before', () => {
  const before = baseProject();
  const after = afterCommands(before, { type: 'style.set', cardStyle: 'neo' });
  assert.deepEqual(diffProjects(before, after, baseContext()), diffProjects(before, after, { ...baseContext(), effects: undefined }));
  assert.equal(only(diffProjects(before, after, baseContext()), 'effects').length, 0);
});

test('one effects item with the counts per kind, the re-check flag and every effect listed', () => {
  const before = baseProject();
  const changes = [change('a', 'kept', at(1), at(1)), change('b', 'moved'), change('c', 'moved'), change('d', 'dropped'), change('e', 'ambiguous')];
  const items = diffProjects(before, before, ctxWith(effects(changes, true)));
  assert.equal(items.length, 1);
  const [item] = items;
  assert.equal(item.kind, 'effects');
  assert.equal(item.id, 'effects:carry');
  assert.equal(item.labelKey, 'diff.effects.carry');
  assert.deepEqual([item.kept, item.moved, item.dropped, item.ambiguous, item.recheck], [1, 2, 1, 1, true]);
  assert.deepEqual(item.changes, changes);
  assert.deepEqual([item.sceneId, item.before, item.after, item.command], [null, null, null, null], 'the common item fields are all there');
  assert.deepEqual(item.oldRange, { from: 0, to: 48 });
});

test('effects that all stay approved are still shown, with recheck false', () => {
  const before = baseProject();
  const [item] = diffProjects(before, before, ctxWith(effects([change('a', 'kept', at(1), at(1))], false)));
  assert.deepEqual([item.kept, item.recheck], [1, false]);
});

test('no effects and no re-check gives no item; a failed carry (nothing listed, re-check true) still gives one', () => {
  const before = baseProject();
  assert.deepEqual(diffProjects(before, before, ctxWith(effects([], false))), []);
  const [item] = diffProjects(before, before, ctxWith(effects([], true)));
  assert.deepEqual([item.kind, item.kept, item.moved, item.recheck], ['effects', 0, 0, true]);
});

test('the effects item comes after the other items and does not change them', () => {
  const before = baseProject();
  const after = afterCommands(before, { type: 'style.set', cardStyle: 'neo' });
  const plain = diffProjects(before, after, baseContext());
  const items = diffProjects(before, after, ctxWith(effects([change('a', 'moved')], true)));
  assert.equal(items.at(-1).kind, 'effects');
  assert.deepEqual(items.slice(0, -1), plain);
});

test('the result of carryTimeline goes straight into the context', () => {
  const before = baseProject();
  const words = (t) => t.split(' ').map((text, idx) => ({ idx, text }));
  const result = carryTimeline({ status: 'approved', moves: [{ uid: 'a', anchor: { phrase: 'big idea', wordIdx: 3 } }] }, { oldWords: words('x y z big idea'), newWords: words('big idea x y z') });
  const [item] = diffProjects(before, before, ctxWith(effects(result.changes, result.recheck)));
  assert.deepEqual([item.moved, item.recheck], [1, true]);
  assert.deepEqual(item.changes[0].new, { wordIdx: 0, phrase: 'big idea' });
});

test('a malformed effects context is refused with a typed error; nothing is changed', () => {
  const before = baseProject();
  const bad = [
    { changes: [{ moveUid: 'a', kind: 'maybe', old: null, new: null }], recheck: false },
    { changes: [], recheck: 'yes' },
    { changes: [], recheck: false, extra: 1 },
    { changes: 'none', recheck: false },
    { recheck: false },
  ];
  for (const e of bad) assert.throws(() => diffProjects(before, before, ctxWith(e)), (err) => err.name === 'AppError' && err.code === 'validation_failed', JSON.stringify(e));
});

test('the diff changes neither the projects nor the effects it was given', () => {
  const before = deepFreeze(baseProject());
  const ctx = deepFreeze(ctxWith(effects([change('a', 'moved')], true)));
  const items = diffProjects(before, before, ctx);
  items[0].changes[0].kind = 'kept';
  assert.equal(ctx.effects.changes[0].kind, 'moved');
});
