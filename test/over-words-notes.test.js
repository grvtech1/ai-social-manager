// Why a file over his words is not, or will not be, in the video (src/content/insert-notes.js): one plain reason each, none for
// one that is really there. The words of the reasons are the Edit screen's.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { settingsFor } from './helpers.js';
import { newId, nowIso } from '../src/core/util.js';
import { insertNotes } from '../src/content/insert-notes.js';
import { addFile, fileRender, over, overInsert, overWorld } from './over-words-fixture.js';

const notes = (w, production = {}) => insertNotes({ db: w.db, settings: settingsFor(w.db, { production }), version: w.now(), pkg: w.now().package, contentId: w.item.id });
const codes = (w, production) => notes(w, production).map((n) => n.code);
const HERE = overInsert(10, 12, over('ast_clip', { start: 2 })); // in the second sentence of the first point
const DRAWN = { takeId: 'tk_a', fromWord: 10, toWord: 12, assetId: 'ast_clip', start: 2, place: 'full', at: 4.8, seconds: 1.4 };
const approve = (w, drawn) => {
  fileRender(w, { ...(drawn ? { overWords: { key: {}, drawn } } : {}) });
  w.db.run("INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, created_at) VALUES (?, ?, ?, 'h', 'approved', 'owner', ?)", newId('apr'), w.item.id, w.now().id, nowIso());
  w.db.run("UPDATE content_items SET state = 'approved' WHERE id = ?", w.item.id);
  return w;
};

test('one that is in the video has no note, in each of the three places, whatever the switch of the text cards says', () => {
  for (const place of ['full', 'above', 'print']) for (const editorCards of [false, true]) {
    assert.deepEqual(notes(overWorld({ inserts: [overInsert(10, 12, over('ast_pic', { place }))] }), { editorCards }), []);
  }
});

test('its file is gone from this computer: that is said first', () => {
  const w = overWorld({ lines: { 'hook:2': { status: 'dropped' } }, inserts: [overInsert(10, 12, over('ast_gone'))] });
  assert.deepEqual(notes(w), [{ takeId: 'tk_a', fromWord: 10, code: 'file-gone' }]);
  w.db.run("DELETE FROM assets WHERE id = 'ast_gone'");
  assert.deepEqual(codes(w), ['file-gone'], 'the same when nothing knows the file any more');
});

test('its words are gone: the take, the sentence, or each word of it', () => {
  const none = overWorld({ inserts: [HERE] });
  none.db.run("DELETE FROM assets WHERE id = 'tk_a'");
  assert.deepEqual(codes(none), ['take-gone']);
  assert.deepEqual(codes(overWorld({ inserts: [HERE], lines: { 'hook:2': { status: 'dropped' } } })), ['line-out']);
  const cut = (lastWord) => [{ takeId: 'tk_a', ranges: [{ firstWord: 10, lastWord, from: 5, to: lastWord / 2 + 0.4 }] }];
  assert.deepEqual(codes(overWorld({ inserts: [HERE], wordCuts: cut(12) })), ['all-cut']);
  assert.deepEqual(codes(overWorld({ inserts: [HERE], wordCuts: cut(11) })), [], 'one word is left: it stands over that one');
});

test('over the words of two sentences: no note while one of them is in the video', () => {
  const two = { inserts: [overInsert(14, 17, over('ast_clip'))] };
  const out = { status: 'dropped' };
  assert.deepEqual(notes(overWorld(two)), []);
  assert.deepEqual(notes(overWorld({ ...two, lines: { 'hook:2': out } })), []);
  assert.deepEqual(codes(overWorld({ ...two, lines: { 'hook:2': out, 's2:1': out } })), ['line-out']);
});

test('something else of the video came to stand there: each by its own name', () => {
  assert.deepEqual(codes(overWorld({ layout: 'split', inserts: [HERE] })), ['split-video']);
  assert.deepEqual(codes(overWorld({ scenes: { s2: { layout: 'split' } }, inserts: [overInsert(18, 20, over('ast_clip'))] })), ['split']);
  const opening = overWorld({ inserts: [overInsert(4, 6, over('ast_clip'))] });
  addFile(opening.db, opening.item.id, 'ast_stock', 'stock_video', { seconds: 8 });
  assert.deepEqual(codes(opening), ['cold-open']);
  assert.deepEqual(codes(overWorld({ scenes: { cta: { shot: 'cutaway' } }, inserts: [overInsert(34, 36, over('ast_clip'), { takeId: 'tk_b' })] })), ['cta-card']);
  assert.deepEqual(codes(overWorld({ inserts: [overInsert(0, 3, over('ast_clip'))] })), ['opening']);
});

test('the joined clip does not know its cuts: it is made again first', () => {
  assert.deepEqual(codes(overWorld({ geometry: false, inserts: [HERE] })), ['no-geometry']);
});

test('an approved video: none for what its own finished video shows, one for what was changed since', () => {
  assert.deepEqual(notes(approve(overWorld({ inserts: [HERE] }), [DRAWN])), []);
  const missing = [{ takeId: 'tk_a', fromWord: 10, code: 'approved', count: 1 }];
  assert.deepEqual(notes(approve(overWorld({ inserts: [HERE] }), null)), missing, 'made before the app could draw it');
  for (const change of [{ assetId: 'ast_wide' }, { start: 3 }, { place: 'print' }, { toWord: 13 }]) {
    assert.deepEqual(notes(approve(overWorld({ inserts: [HERE] }), [{ ...DRAWN, ...change }])), missing, JSON.stringify(change));
  }
  const gone = approve(overWorld({ inserts: [overInsert(10, 12, over('ast_gone'))] }), [{ ...DRAWN, assetId: 'ast_gone', start: 0 }]);
  assert.deepEqual(notes(gone), [], 'the finished video shows it, also when the file is gone today');
});

test('a posted video has no note: no draft can be opened on it', () => {
  const w = approve(overWorld({ inserts: [HERE] }), null);
  w.db.run("UPDATE content_items SET state = 'published' WHERE id = ?", w.item.id);
  assert.deepEqual(notes(w), []);
});

test('beside a text card each has its own reason', () => {
  const card = { takeId: 'tk_a', fromWord: 14, toWord: 15, from: 7, to: 7.9, look: 'text', text: 'A card', by: 'owner' };
  const w = overWorld({ inserts: [HERE, card] });
  assert.deepEqual(notes(w).map((n) => [n.fromWord, n.code]), [[14, 'off']]);
  assert.deepEqual(notes(approve(overWorld({ inserts: [HERE, card] }), null)).map((n) => [n.fromWord, n.code, n.count]), [[10, 'approved', 1], [14, 'off', undefined]]);
  assert.deepEqual(notes(approve(overWorld({ inserts: [HERE, card] }), null), { editorCards: true }).map((n) => [n.fromWord, n.code, n.count]), [[10, 'approved', 2], [14, 'approved', 2]]);
});

test('the layout of the video is worked out once for all his files, not again for each', async () => {
  const { placeReader } = await import('../src/content/over-words.js');
  const reads = (count) => {
    const w = overWorld();
    let n = 0;
    const db = new Proxy(w.db, { get: (to, name) => (typeof to[name] === 'function' ? (...args) => { n += 1; return to[name](...args); } : to[name]) });
    const at = placeReader({ db, settings: settingsFor(w.db), pkg: w.now().package });
    for (let k = 0; k < count; k += 1) at(overInsert(4 + 3 * k, 5 + 3 * k, over('ast_clip')));
    return n;
  };
  assert.equal(reads(8), reads(1));
});
