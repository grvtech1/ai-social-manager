import test from 'node:test';
import assert from 'node:assert/strict';
import { cutRows, cutsView } from '../public/v5/features/edit/compare.js';
import { pictureAt, restOf, withPicture } from '../public/v5/features/riso/pictures.js';
import { drawings } from '../public/v5/features/riso/step.view.js';

const plan = { lines: ['b', 'a', 'c'].map((id) => ({ id })), short: { out: [{ lineId: 'b', once: true }, { lineId: 'c' }] } };
const versions = { open: 'short', ids: ['b'], at: 'b', check: 'left', seconds: { short: 5, full: 8 } };
const doc = {
  lines: [
    { id: 'a', kind: 'kept', words: [0, 1] },
    { id: 'b', kind: 'dropped', words: [2, 3, 4, 5] },
    { id: 'c', kind: 'dropped', words: [6] },
    { id: 'd', kind: 'retake', words: [7] },
  ],
  words: [{ text: 'end', shown: 'typed' }, { text: 'cut', cut: true }, { text: '<answer>' },
    { text: 'skip', est: true }, { text: 'muted', cut: true }, { text: 'unknown', unheard: true },
    { text: 'manual' }, { text: 'extra' }],
};

test('compare uses play order, exact switch set and spoken text even while Short is open', () => {
  const rows = cutRows(doc, plan, versions);
  assert.deepEqual(rows, [
    { id: 'b', text: '<answer>', removed: true, once: true, check: true },
    { id: 'a', text: 'end', removed: false, once: false, check: false },
  ]);
  const view = String(cutsView(rows, versions));
  assert.match(view, /&lt;answer&gt;/);
  assert.doesNotMatch(view, /<answer>|typed|muted|unknown|manual|extra/);
});

test('the Full preview keeps protected lines, hides unrelated cuts and flags the actual warning', () => {
  const lines = doc.lines.map((l) => l.id === 'b' ? { ...l, kind: 'kept' } : l);
  const rows = cutRows({ ...doc, lines }, plan, { ...versions, open: 'full', ids: ['a'] });
  assert.deepEqual(rows.map((r) => [r.id, r.removed, r.once, r.check]), [['b', false, false, true], ['a', true, false, false]]);
});

test('a sheet has six columns and a six pixel gutter, including incomplete last rows', () => {
  assert.deepEqual(pictureAt(2190, 1286, 8, 5), [1830, 0, 360, 640]);
  assert.deepEqual(pictureAt(2190, 1286, 8, 6), [0, 646, 360, 640]);
  assert.deepEqual(pictureAt(2190, 1286, 8, 7), [366, 646, 360, 640]);
  for (const i of [-1, 1.5, 8, 12]) assert.equal(pictureAt(2190, 1286, 8, i), null);
  for (const n of [null, 0, 1.5, 7, '6']) assert.equal(pictureAt(2190, 640, n, 0), null);
  assert.equal(pictureAt(920, 980, 6, 0), null);
  assert.equal(pictureAt(2190, 1280, 7, 0), null);
});

test('old sheets keep their full link and no unusable control', () => {
  for (const count of [undefined, 0, '7', -1]) {
    const markup = String(drawings('old', 'Sheet', count));
    assert.match(markup, /href="\/api\/riso\/steps\/old\/sheet.jpg"/);
    assert.doesNotMatch(markup, /data-browse/);
  }
  assert.match(String(drawings('new', 'Sheet', 7)), /data-browse="7"/);
});

test('adding a picture reference preserves notes exactly, including the size limit', () => {
  assert.equal(withPicture('', 3, 2000), 'Picture 3 · ');
  assert.equal(withPicture('Old note', 3, 2000), 'Old note\nPicture 3 · ');
  assert.equal(withPicture('Old note', 3, 10), null);
});

test('a video from two recordings: the last line of this one is not called the end, and it says that lines are missing here', () => {
  const rows = cutRows(doc, plan, versions);
  assert.match(String(cutsView(rows, versions, false)), /Short ends here/);
  const part = String(cutsView(rows, versions, false, true));
  assert.doesNotMatch(part, /Short ends here/);
  assert.match(part, /The video uses another recording too/);
});

test('the same picture is named once in a row', () => {
  assert.equal(withPicture('Old note\nPicture 3 · ', 3, 2000), 'Old note\nPicture 3 · ');
  assert.equal(withPicture('Picture 3 · too dark', 3, 2000), 'Picture 3 · too dark\nPicture 3 · ');
  assert.equal(withPicture('Picture 13 · ', 3, 2000), 'Picture 13 · \nPicture 3 · ');
});

test('words typed while a note is on its way stay, and the part that is saved is not sent again', () => {
  assert.equal(restOf('First thought', 'First thought'), '');
  assert.equal(restOf('First thought\nand one more', 'First thought'), 'and one more');
  assert.equal(restOf('First thoughts', 'First thought'), 'First thoughts', 'a word that went on is a change, not an addition');
  assert.equal(restOf('Another one', 'First thought'), 'Another one');
});
