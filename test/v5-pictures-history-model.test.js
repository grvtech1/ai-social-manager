// UI3 step 9 (S4): undo and redo as whole snapshots of the document (slides, caption, hashtags). Pure, immutable, at most 20 steps back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { HISTORY_CAP, canRedo, canUndo, commit, fromJson, redo, startHistory, toJson, undo } from '../public/v5/features/pictures/picture.history.model.js';
import { docOf, setCaption } from '../public/v5/features/pictures/picture.doc.model.js';

const base = () => docOf({ spec: { slides: [{ type: 'cover', hook: 'Hello', sub: 'There' }, { type: 'cta', heading: 'Follow', body: 'Now' }], caption: 'c0', hashtags: ['#AI'] } });
const at = (n) => setCaption(base(), `c${n}`);

test('a new history is the document and nothing to undo or redo', () => {
  const h = startHistory(base());
  assert.equal(canUndo(h), false);
  assert.equal(canRedo(h), false);
  assert.equal(h.present.caption, 'c0');
  assert.ok(Object.isFrozen(h) && Object.isFrozen(h.past) && Object.isFrozen(h.future));
});

test('commit adds a step only when the document is different; the old history is never changed', () => {
  const h0 = startHistory(base());
  const h1 = commit(h0, at(1));
  assert.notEqual(h1, h0);
  assert.equal(h0.present.caption, 'c0');
  assert.equal(h0.past.length, 0);
  assert.equal(h1.past.length, 1);
  assert.equal(commit(h1, at(1)), h1, 'the same document is no step');
  assert.ok(Object.isFrozen(h1) && Object.isFrozen(h1.past));
});

test('undo then redo returns the same document; a new change after an undo drops what could be redone', () => {
  let h = startHistory(base());
  for (const n of [1, 2, 3]) h = commit(h, at(n));
  const u = undo(undo(h));
  assert.equal(u.present.caption, 'c1');
  assert.equal(canRedo(u), true);
  const r = redo(u);
  assert.equal(r.present.caption, 'c2');
  assert.equal(redo(r).present.caption, 'c3');
  const last = redo(r);
  assert.equal(redo(last), last, 'nothing more to redo: the same history comes back');
  const branched = commit(u, at(9));
  assert.equal(canRedo(branched), false);
  assert.equal(branched.present.caption, 'c9');
  assert.equal(undo(startHistory(base())).present.caption, 'c0');
  assert.equal(undo(undo(undo(undo(h)))).present.caption, 'c0', 'undo stops at the first document');
});

test('undo and redo do not touch the history they start from (frozen all the way)', () => {
  const h = commit(commit(startHistory(base()), at(1)), at(2));
  const before = JSON.stringify(h);
  undo(h); redo(undo(h)); commit(h, at(3));
  assert.equal(JSON.stringify(h), before);
});

test('at most 20 steps back: the oldest goes first', () => {
  let h = startHistory(base());
  for (let n = 1; n <= 30; n++) h = commit(h, at(n));
  assert.equal(HISTORY_CAP, 20);
  assert.equal(h.past.length, 20);
  assert.equal(h.past[0].caption, 'c10');
  assert.equal(h.present.caption, 'c30');
  let back = h;
  for (let i = 0; i < 40; i++) back = undo(back);
  assert.equal(back.present.caption, 'c10', 'the 20 steps back are reachable, no more');
  let ahead = back;
  for (let i = 0; i < 40; i++) ahead = redo(ahead);
  assert.equal(ahead.present.caption, 'c30');
  assert.equal(ahead.future.length, 0);
});

test('toJson and fromJson keep a history across a reload; anything else comes back as null (a bad or edited value is dropped, never trusted)', () => {
  const h = undo(commit(commit(startHistory(base()), at(1)), at(2)));
  const back = fromJson(toJson(h));
  assert.deepEqual(JSON.parse(JSON.stringify(back)), JSON.parse(JSON.stringify(h)));
  assert.ok(Object.isFrozen(back.present));
  for (const bad of ['', 'nope', '{}', '{"past":1,"present":{},"future":[]}', JSON.stringify({ past: [], present: { slides: 'x', caption: 1, hashtags: [] }, future: [] }), JSON.stringify({ past: [{}], present: base(), future: [] })]) assert.equal(fromJson(bad), null, bad);
  assert.equal(fromJson(null), null);
  const long = JSON.stringify({ past: Array.from({ length: 50 }, (_, n) => at(n)), present: base(), future: [] });
  assert.equal(fromJson(long).past.length, 20, 'a longer one is cut to the cap');
});
