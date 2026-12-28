// A change that could not be saved: the red line stays only while something of his is really not kept, and it says what. A press on a sentence's time takes the
// player there. The real Edit route on a stand-in page and server (test/v5-edit-route-kit.js); made-up words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { WORDS, fakeVideo, open } from './v5-edit-route-kit.js';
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
