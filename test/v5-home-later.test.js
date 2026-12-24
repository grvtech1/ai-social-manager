// UI3 step 5a (review F16): "Later" is remembered after a reload.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVideos } from '../public/v2/shared/status-model.js';
import { LATER_KEY, readLater, saveLater } from '../public/v5/features/home/later.store.js';
import { STOPPED_ID, homePlan, stillLater } from '../public/v5/features/home/next.model.js';

function memory(start = {}) {
  const map = new Map(Object.entries(start));
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => { map.set(k, String(v)); }, removeItem: (k) => { map.delete(k); } };
}
const item = (id, day) => ({ id, title: `Video ${id}`, state: 'rendered', updated_at: `2026-12-${day}T10:00:00Z` });
const videos = buildVideos({ items: [item('a', '02'), item('b', '01')] });

test('after a reload the item he put off is still last, and nothing but its key was stored', () => {
  const storage = memory();
  const { first } = homePlan({ videos });
  saveLater(storage, [first.key]);
  assert.deepEqual([...storage.map.keys()], [LATER_KEY]);
  assert.doesNotMatch(storage.map.get(LATER_KEY), /Video/, 'no title');
  const again = homePlan({ videos, later: readLater(storage) }); // a new page: only the storage is left
  assert.notEqual(again.first.id, first.id);
});

test('a need that is over is forgotten, and an empty list leaves nothing behind', () => {
  const storage = memory();
  saveLater(storage, ['review::gone', homePlan({ videos }).first.key]);
  const kept = stillLater(readLater(storage), { videos });
  assert.equal(kept.length, 1);
  saveLater(storage, []);
  assert.equal(storage.map.size, 0);
});

test('a stop he put off is never remembered', () => {
  const storage = memory();
  saveLater(storage, [STOPPED_ID, 'review::a']);
  assert.deepEqual(readLater(storage), ['review::a']);
  assert.deepEqual(readLater(memory({ [LATER_KEY]: JSON.stringify([STOPPED_ID]) })), []);
});

test('broken, odd or missing storage gives an empty list and never throws', () => {
  for (const text of ['{', '{}', 'null', '"x"', '[1,null,{},""]']) assert.deepEqual(readLater(memory({ [LATER_KEY]: text })), [], text);
  const off = { getItem() { throw new Error('off'); }, setItem() { throw new Error('full'); }, removeItem() { throw new Error('off'); } };
  assert.deepEqual(readLater(off), []);
  assert.deepEqual(readLater(null), []);
  assert.doesNotThrow(() => { saveLater(off, ['a']); saveLater(off, []); saveLater(null, ['a']); });
});

test('a very long list keeps the 100 newest presses, in their order', () => {
  const storage = memory();
  saveLater(storage, Array.from({ length: 300 }, (_, i) => `k${i}`));
  const kept = readLater(storage);
  assert.deepEqual([kept.length, kept[0], kept.at(-1)], [100, 'k200', 'k299']);
  assert.equal(JSON.parse(storage.map.get(LATER_KEY)).length, 100, 'and no more than that is stored');
});
