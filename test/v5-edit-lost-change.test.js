// A change that could not be saved: the red line stays only while something of his is really not kept, and it says what. A press on a sentence's time takes the
// player there. The real Edit route on a stand-in page and server (test/v5-edit-route-kit.js); made-up words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ID, WORDS, fakeVideo, open } from './v5-edit-route-kit.js';
import { TAKES, editorTakes, firstPackage, takesAnswer } from './v5-edit-first-fixture.js';
import { setsOf, stillLost, whatOf } from '../public/v5/features/edit/lost.model.js';

const NO = { code: 'validation_failed', message: 'Not now' };
const red = (p) => p.text('#e-alert');
const word = (i) => ({ w: String(i) });
/** The next write is refused, the ones after it are not. */
const refuseNext = (p) => p.refuseWrite(p.writes.length + 1, 422, NO);

test('the caption place was refused: the line says so, stays while another change is saved, and goes when a place is saved', async (t) => {
  const p = await open(t);
  refuseNext(p);
  await p.click({ place: 'top' });
  assert.match(red(p), /Could not save the look of the captions\. It is not kept\./);
  await p.click(word(3));
  assert.match(p.shown('#e-doc'), /data-w="3"[^>]*aria-pressed="true"/, 'the cut is saved');
  assert.match(red(p), /the look of the captions/, 'the place is still not kept');
  await p.click({ place: 'bottom' });
  assert.equal(red(p), '', 'a newer place is kept: the old one no longer matters');
  assert.match(p.text('#e-status'), /Saved in your draft/);
});

test('one sound level saved does not clear another one that was refused', async (t) => {
  const p = await open(t);
  refuseNext(p);
  await p.click({ mix: 'voice-down' });
  assert.match(red(p), /Could not save the sound\. It is not kept\./);
  await p.click({ mix: 'music-down' });
  assert.match(red(p), /the sound/);
  await p.click({ mix: 'voice-down' });
  assert.equal(red(p), '');
});

test('Next was refused and nothing is lost: the line goes with the next change that is saved', async (t) => {
  const p = await open(t);
  await p.click(word(3));
  refuseNext(p);
  await p.click({}, { id: 'e-next' });
  assert.match(red(p), /That step did not work/);
  await p.click(word(5));
  assert.equal(red(p), '');
});

test('a refused cut of several words is still named when only one of them was cut after it, and Retry is not offered over his newer choice', async (t) => {
  const p = await open(t);
  await p.click(word(3));
  refuseNext(p);
  await p.click(word(6), { shiftKey: true });
  assert.match(red(p), /Could not save a cut\. It is not kept\./);
  await p.click(word(5));
  assert.match(red(p), /a cut/, 'words 4 and 6 are still in his video');
  assert.doesNotMatch(p.shown('#e-sacts'), /data-retry/);
  await p.click(word(4));
  await p.click(word(6));
  assert.equal(red(p), '', 'all of them are cut now');
});

test('what a command sets: the same place with another value is the same thing, another line or another effect is not', () => {
  const caption = (lineId, text) => ({ type: 'caption.line', lineId, text });
  assert.deepEqual(setsOf(caption('a:0', 'one')), setsOf([caption('a:0', 'two')]));
  assert.notDeepEqual(setsOf(caption('a:0', 'one')), setsOf(caption('a:1', 'one')));
  assert.notDeepEqual(setsOf(caption('a:0', 'one')), setsOf({ type: 'caption.line', lineId: 'a:0', hide: true }));
  const effect = (params) => ({ type: 'effect.set', id: 'fx1', params });
  assert.notDeepEqual(setsOf(effect({ size: 1 })), setsOf(effect({ color: 'red' })));
  const cut = (firstWord, out) => ({ type: 'words.cut', takeId: 't', ranges: [{ firstWord, lastWord: firstWord }], cut: out });
  assert.deepEqual(setsOf(cut(1, true)), setsOf(cut(1, false)));
  assert.notDeepEqual(setsOf(cut(1, true)), setsOf(cut(2, true)));
});

test('stillLost keeps what nothing after it has set, and a failure that names nothing', () => {
  const [a, b] = [{ type: 'caption.line', lineId: 'a:0', text: 'x' }, { type: 'pace.set', speed: 1.05 }].map(setsOf);
  const fails = [{ sets: a }, { sets: [...a, ...b] }, { sets: [] }, { notChange: true }];
  assert.deepEqual(stillLost(fails, { sets: a }), fails.slice(1, 3));
  assert.equal(whatOf([{ type: 'something.new' }]), 'one change');
});

/** Is the refused change still lost once the other one is saved? */
const lostAfter = (refused, saved) => stillLost([{ sets: setsOf(refused) }], { sets: setsOf(saved) }).length === 1;

test('settings of an effect: a reset is about the setting it names', () => {
  const [set, reset] = [(params) => ({ type: 'effect.set', id: 'fx1', params }), (...names) => ({ type: 'effect.set', id: 'fx1', reset: names })];
  assert.equal(lostAfter(reset('size'), reset('color')), true, 'the size is still not reset');
  assert.equal(lostAfter(reset('size', 'color'), reset('color')), true);
  assert.equal(lostAfter(set({ size: 2 }), reset('color')), true);
  assert.equal(lostAfter(set({ size: 2 }), reset('size')), false);
  assert.equal(lostAfter(reset('size'), set({ size: 2 })), false);
});

test('an effect moved elsewhere or removed: what was refused before it no longer matters', () => {
  const move = (id, takeId, firstWord) => ({ type: 'effect.move', id, takeId, firstWord, lastWord: firstWord + 2 });
  const set = { type: 'effect.set', id: 'fx1', params: { size: 2 } };
  const clear = (id) => ({ type: 'effect.clear', id });
  assert.equal(lostAfter(move('fx1', 'a', 4), move('fx1', 'b', 9)), false);
  assert.equal(lostAfter(move('fx1', 'a', 4), move('fx2', 'a', 4)), true, 'another effect');
  assert.equal(lostAfter(move('fx1', 'a', 4), set), true, 'a setting does not move it');
  assert.equal(lostAfter(set, move('fx1', 'a', 4)), true);
  assert.equal(lostAfter(set, clear('fx1')), false);
  assert.equal(lostAfter(move('fx1', 'a', 4), clear('fx1')), false);
  assert.equal(lostAfter(set, clear('fx2')), true);
  assert.equal(lostAfter(clear('fx1'), set), true, 'it still stands in his video');
});

test('a card or file at a word: only the same words with a text and file of their own, or None, settle it', () => {
  const put = (toWord, rest) => ({ type: 'insert.set', takeId: 'a', fromWord: 4, toWord, look: 'text', ...rest });
  const file = (assetId, start = 0) => ({ look: 'file', file: { assetId, start } });
  const none = { type: 'insert.clear', takeId: 'a', fromWord: 4 };
  assert.equal(lostAfter(put(9, { text: 'x' }), put(6, { text: 'x', look: 'screen' })), true, 'a look on the old words does not make it longer');
  assert.equal(lostAfter(put(9, { text: 'x' }), put(9, { text: 'x', look: 'screen' })), false);
  assert.equal(lostAfter(put(9, file('f1')), put(9, file('f2'))), false, 'a newer file');
  assert.equal(lostAfter(put(9, file('f1')), put(9, { look: 'screen' })), true, 'no file at all');
  assert.equal(lostAfter(put(9, { text: 'x' }), none), false);
  assert.equal(lostAfter(none, put(6, { look: 'screen' })), false, 'he wants another look there now');
  assert.equal(lostAfter(put(9, { text: 'x' }), { ...none, fromWord: 5 }), true);
});

test('a file moved to other words is one thing: moved elsewhere or taken off settles it, a look at the old words does not', () => {
  const at = (fromWord, assetId = 'f1') => ({ type: 'insert.set', takeId: 'a', fromWord, toWord: fromWord + 3, look: 'file', file: { assetId } });
  const move = (from, to, assetId) => [{ type: 'insert.clear', takeId: 'a', fromWord: from }, at(to, assetId)];
  assert.equal(lostAfter(move(4, 20), move(4, 30)), false);
  assert.equal(lostAfter(move(4, 20), move(4, 20)[0]), false);
  assert.equal(lostAfter(move(4, 20), at(4)), true);
  assert.equal(lostAfter(move(4, 20, 'f2'), move(4, 30, 'f1')), true, 'the other file is still not there');
  assert.equal(lostAfter(at(4, 'f2'), move(4, 30, 'f1')), true);
});

test('another take for the same sentence is the same thing', () => {
  const take = (lineId, takeId) => ({ type: 'line.take', lineId, takeId, firstWord: 1, lastWord: 5 });
  assert.equal(lostAfter(take('a:0', 't1'), take('a:0', 't2')), false);
  assert.equal(lostAfter(take('a:0', 't1'), take('a:1', 't1')), true);
});

test('Accept of a cut was refused: the line says a cut, and goes when that very cut is accepted, not with another one', async (t) => {
  const offer = (n) => ({ id: `o${n}`, text: 'x', why: 'said again', command: { type: 'words.cut', takeId: 'tk', ranges: [{ firstWord: n, lastWord: n }], cut: true } });
  const p = await open(t, { suggest: () => [offer(3), offer(5)] });
  const accept = async (n) => { await p.click({ lineAction: 'suggest' }); await p.click({ lineAction: 'apply', choice: `o${n}` }); };
  await p.click({ lineAction: 'suggest' });
  refuseNext(p);
  await p.click({ lineAction: 'apply', choice: 'o3' });
  assert.match(red(p), /Could not save a cut\. It is not kept\./);
  await accept(5);
  assert.match(red(p), /a cut/);
  await accept(3);
  assert.equal(red(p), '');
});

test('an answer to the first edit was refused: the line goes when that answer is saved, not with another one', async (t) => {
  const p = await open(t, { editorTakes: editorTakes(TAKES), pkg: firstPackage(), video: fakeVideo(), reads: { [`/api/content/${ID}/takes`]: () => takesAnswer(TAKES) } });
  refuseNext(p);
  await p.click({ first: 'cut:again' });
  assert.notEqual(red(p), '');
  await p.click({ first: 'cut:side' });
  assert.notEqual(red(p), '');
  await p.click({ first: 'cut:again' });
  assert.equal(red(p), '');
});

test('a press on the time of a sentence takes the player to that sentence, a press on it again too', async (t) => {
  const video = fakeVideo();
  const p = await open(t, { video });
  const second = Number(p.shown('#e-doc').match(/data-line="1"[\s\S]*?data-w="(\d+)"/)[1]);
  await p.click({ goline: '1' });
  assert.equal(video.currentTime, WORDS[second].start);
  video.currentTime = 0;
  await p.click({ goline: '1' });
  assert.equal(video.currentTime, WORDS[second].start);
});

test('the first words of the sentence are cut: the player goes to the first one that is heard', async (t) => {
  const video = fakeVideo();
  const p = await open(t, { video });
  const first = Number(p.shown('#e-doc').match(/data-line="1"[\s\S]*?data-w="(\d+)"/)[1]);
  await p.click(word(first));
  await p.click({ goline: '1' });
  assert.equal(video.currentTime, WORDS[first + 1].start);
});
