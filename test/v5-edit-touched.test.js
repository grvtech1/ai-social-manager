// "Play what changed" and "Preview this section" with chosen words (Edit screen): which words the last change was about, what is
// played of them, and the section of the real video that holds them. Made-up words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { touchedWords } from '../public/v5/features/edit/touched.model.js';
import { sectionOf } from '../public/v5/features/edit/window.model.js';
import { fakeVideo, open } from './v5-edit-route-kit.js';
import { world } from './v5-over-fixture.js';

const doc = (over) => world(over).doc;
const over = (fromWord, toWord, file = {}) => ({ fromWord, toWord, file: { assetId: 'ast_clip01', start: 0, place: 'full', ...file } });

test('a cut: two words before it to two words after it; nothing changed, or another recording: nothing to play', () => {
  const plain = doc();
  assert.deepEqual(touchedWords(plain, doc({ cut: [[5, 6]] })), { fromWord: 3, toWord: 8 });
  assert.deepEqual(touchedWords(doc({ cut: [[5, 6]] }), plain), { fromWord: 3, toWord: 8 }, 'taken back: the same place');
  assert.equal(touchedWords(plain, doc()), null);
  assert.equal(touchedWords(null, plain), null);
  assert.equal(touchedWords(plain, { ...plain, takeId: 'tk2' }), null);
});

test('the first and the last words of the video have fewer beside them; words that are out are passed over', () => {
  assert.deepEqual(touchedWords(doc(), doc({ cut: [[0, 1]] })), { fromWord: 2, toWord: 3 });
  assert.deepEqual(touchedWords(doc(), doc({ cut: [[22, 23]] })), { fromWord: 20, toWord: 29 }, 'the false start after them (24 to 27) is no neighbour');
});

test('a file over the words, another file, another part of it: exactly there; its number in the list says nothing', () => {
  assert.deepEqual(touchedWords(doc(), doc({ inserts: [over(14, 19)] })), { fromWord: 12, toWord: 21 });
  assert.deepEqual(touchedWords(doc({ inserts: [over(14, 19)] }), doc({ inserts: [over(14, 19, { start: 3 })] })), { fromWord: 12, toWord: 21 });
  assert.deepEqual(touchedWords(doc({ inserts: [over(30, 34)] }), doc({ inserts: [over(2, 5), over(30, 34)] })), { fromWord: 0, toWord: 7 });
});

test('a change all over the video is not played as a whole', () => {
  assert.equal(touchedWords(doc(), { ...doc(), words: doc().words.map((w) => ({ ...w, speed: 1.2 })) }, { most: 10 }), null);
});

test('the section of the real video: from the sentence the words begin in, to the last of them; between 5 and 10 seconds', () => {
  const { doc: d, clock } = world();
  const one = sectionOf(d, clock, { fromWord: 14, toWord: 16 });
  assert.ok(one.from > clock.starts[12] && one.from < clock.starts[23], 'a second inside that sentence');
  assert.equal(one.length, 5);
  assert.ok(Math.abs(sectionOf(d, clock, { fromWord: 12, toWord: 29 }).length - 7.9) < 1.5);
  assert.equal(sectionOf(d, clock, { fromWord: 0, toWord: 39 }).length, 10);
});

test('on the screen: the button comes with the first change, plays that place only, and goes when there is nothing to play', async (t) => {
  const video = fakeVideo();
  const p = await open(t, { video });
  assert.equal(p.node('#e-touched').hidden, true);
  await p.click({ w: '6' });
  assert.equal(p.node('#e-touched').hidden, false);
  await p.click({}, { id: 'e-touched' });
  assert.equal(video.paused, false);
  assert.equal(video.currentTime, 2, 'word 4');
  video.currentTime = 4.45; // word 8 is over at 4.4 s
  p.runFrames();
  assert.equal(video.paused, true);
});

test('Preview this section with chosen words asks for the section that holds them', async (t) => {
  const p = await open(t, { realCommands: false });
  await p.key('ArrowRight', { shift: true, word: 20 });
  await p.click({}, { id: 'e-winbtn' });
  const { body } = p.writes.find((w) => w.path.endsWith('/window-preview'));
  assert.ok(body.length >= 5 && body.length <= 10);
  assert.ok(body.from > 0);
});
