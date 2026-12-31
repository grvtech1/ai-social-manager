// The screen's side of the notes on a finished video, without a browser: times, order, what is kept while he types, and markup.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_NOTE, notesModel, secondAt, stamp, textProblem } from '../public/v5/features/review/video-notes.model.js';
import { noteDrafts } from '../public/v5/features/review/video-notes.draft.js';
import { briefView, formView, listView, olderView } from '../public/v5/features/review/video-notes.view.js';

const note = (id, versionId, versionNo, second, text = id, more = {}) => ({ id, versionId, versionNo, second, text, said: null, saidHow: null, renderId: `rnd_${versionId}`, ...more });
const store = () => {
  const map = new Map();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k), key: (i) => [...map.keys()][i], get length() { return map.size; }, map };
};

test('a second reads like the player: minutes and seconds, never rounded up', () => {
  assert.deepEqual([0, 7.9, 23, 59.99, 60, 125.4].map(stamp), ['0:00', '0:07', '0:23', '0:59', '1:00', '2:05']);
});

test('the second of a press stays inside the video, also when the player runs a hair past its length', () => {
  assert.equal(secondAt(23.0049, 24), 23);
  assert.equal(secondAt(22.996, 24), 22.99, 'a player at 0:22 never gives a note at 0:23');
  assert.equal(secondAt(23.4, 24), 23.4, '23.4 * 100 is a hair under 2340 and is still 23.4');
  assert.equal(secondAt(23.996, 23.996), 23.99);
  assert.equal(secondAt(24.2, 24), 24);
  assert.equal(secondAt(-1, 24), 0);
  assert.equal(secondAt(Number.NaN, 24), 0);
});

test('the list stands by time; notes of another video file wait apart, newest version first; the input is not changed', () => {
  const all = [note('c', 'v1', 1, 2), note('a', 'v3', 3, 20), note('d', 'v2', 2, 9), note('b', 'v3', 3, 5), note('e', 'v1', 1, 1)];
  const before = JSON.stringify(all);
  const m = notesModel(all, 'rnd_v3');
  assert.deepEqual(m.here.map((n) => n.id), ['b', 'a']);
  assert.deepEqual(m.older.map((n) => n.id), ['d', 'e', 'c']);
  assert.equal(m.open, 5);
  assert.equal(JSON.stringify(all), before);
  const again = notesModel([note('x', 'v3', 3, 4, 'x', { renderId: 'rnd_before' })], 'rnd_v3');
  assert.deepEqual([again.here.length, again.older.length], [0, 1], 'the same version made again is another file');
});

test('a note is 1 to 500 characters after the spaces around it are taken off', () => {
  assert.equal(MAX_NOTE, 500);
  assert.equal(textProblem('  \n '), 'empty');
  assert.equal(textProblem(` ${'x'.repeat(500)} `), '');
  assert.equal(textProblem('x'.repeat(501)), 'long');
});

test('what he types for a new note is kept, with its second, for another visit; without storage it is kept for this one', () => {
  const storage = store();
  const draft = { key: 'press-key-1', versionId: 'ver_1', renderId: 'rnd_1', second: 7.25, text: 'the colour' };
  noteDrafts('cnt_1', storage).writeNew(draft);
  assert.deepEqual(noteDrafts('cnt_1', storage).readNew(), draft);
  assert.equal(noteDrafts('cnt_2', storage).readNew(), null, 'one video’s words never show on another');
  noteDrafts('cnt_1', storage).clearNew();
  assert.equal(noteDrafts('cnt_1', storage).readNew(), null);
  const off = noteDrafts('cnt_1', null);
  off.writeNew(draft);
  assert.deepEqual(off.readNew(), draft);
});

test('an unsaved change to a note is kept until it equals the saved words', () => {
  const storage = store();
  noteDrafts('cnt_1', storage).writeEdit('fb_1', 'newer words', 'saved words');
  assert.equal(noteDrafts('cnt_1', storage).readEdit('fb_1', 'saved words'), 'newer words');
  assert.equal(noteDrafts('cnt_1', storage).readEdit('fb_1', 'newer words'), null);
  noteDrafts('cnt_1', storage).clearEdit('fb_1');
  assert.equal(storage.map.size, 0);
});

test('a broken or strange kept entry is no draft', () => {
  const storage = store();
  for (const text of ['{', '"x"', '{"text":"a"}', '{"key":"k","versionId":"v","second":"7","text":"a"}']) {
    storage.setItem('asm.v5.draft.cnt_1.note-new', JSON.stringify({ text, base: '0', at: Date.now() }));
    assert.equal(noteDrafts('cnt_1', storage).readNew(), null, text);
  }
});

test('his words are escaped everywhere, a press on a note plays from its second, and nothing is a black button', () => {
  const nasty = '<img src=x onerror=alert(1)> "quoted"';
  const here = [note('fb_1', 'v2', 2, 23.4, nasty)];
  const older = [note('fb_2', 'v1', 1, 65, nasty, { said: nasty, saidHow: 'captions' })];
  const markup = `${listView(here, {})}${olderView(older)}${formView({ title: nasty })}${briefView({ text: nasty, copied: true })}`;
  assert.doesNotMatch(markup, /<img|onerror=alert\(1\)>/);
  assert.match(markup, /data-seek="23\.4"/);
  assert.match(markup, /<b>0:23<\/b>/);
  assert.match(markup, /data-seek="65"[\s\S]*1:05/);
  assert.doesNotMatch(markup, /class="[^"]*\bk\b[^"]*"|style=/);
});

test('each button says which note it is for; removing asks first, in the question box the double-press guard knows', () => {
  const here = [note('fb_1', 'v2', 2, 23), note('fb_2', 'v2', 2, 41)];
  const plain = String(listView(here, {}));
  assert.match(plain, /aria-label="Change the note at 0:23"/);
  assert.match(plain, /aria-label="Remove the note at 0:41"/);
  assert.doesNotMatch(plain, /class="confirm/);
  const asking = String(listView(here, { asking: 'fb_2' }));
  assert.match(asking, /class="confirm vn-ask"[\s\S]*data-vn-yes="fb_2"[\s\S]*data-vn-no="fb_2"/);
  assert.doesNotMatch(asking, /data-vn-change="fb_2"/);
});

test('a note of an earlier video offers Fixed and Still there, with its old second and what was said', () => {
  const markup = String(olderView([note('fb_9', 'v1', 1, 7, 'too fast', { said: 'Press the button.', saidHow: 'estimated' })]));
  assert.match(markup, /Version 1/);
  assert.match(markup, /Said about then: “Press the button\.”/);
  assert.match(markup, /data-vn-fixed="fb_9" aria-label="Fixed: the note at 0:07"/);
  assert.match(markup, /data-vn-still="fb_9" aria-label="Still there: the note at 0:07"/);
});

test('where no video plays (a posted one) a note is plain words: nothing to press that does nothing, and no "Still there"', () => {
  const nasty = '<img src=x>';
  const here = String(listView([note('fb_1', 'v2', 2, 23.4, nasty)], { plays: false }));
  assert.doesNotMatch(here, /<img|data-seek|vn-play"/);
  assert.match(here, /<b>0:23<\/b>/);
  assert.match(here, /data-vn-change="fb_1"[\s\S]*data-vn-remove="fb_1"/);
  const older = String(olderView([note('fb_9', 'v1', 1, 7, 'too fast')], { plays: false }));
  assert.doesNotMatch(older, /data-seek|data-vn-still|Play to the place/);
  assert.match(older, /data-vn-fixed="fb_9"/);
});

test('an older note with a change not saved yet says so and can still be changed', () => {
  const older = [note('fb_9', 'v1', 1, 7, 'too fast'), note('fb_8', 'v1', 1, 9, 'too dark')];
  const markup = String(olderView(older, { unsaved: new Set(['fb_9']) }));
  assert.match(markup, /data-vn-change="fb_9"/);
  assert.match(markup, /Your change is not saved yet/);
  assert.doesNotMatch(markup, /data-vn-change="fb_8"/);
});
