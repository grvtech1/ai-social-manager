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

test('a cut: exactly its words (what is beside them is added in seconds); nothing changed, or another recording: nothing to play', () => {
  const plain = doc();
  assert.deepEqual(touchedWords(plain, doc({ cut: [[5, 6]] })), { fromWord: 5, toWord: 6 });
  assert.deepEqual(touchedWords(doc({ cut: [[5, 6]] }), plain), { fromWord: 5, toWord: 6 }, 'taken back: the same place');
  assert.equal(touchedWords(plain, doc()), null);
  assert.equal(touchedWords(null, plain), null);
  assert.equal(touchedWords(plain, { ...plain, takeId: 'tk2' }), null);
});

test('a file over the words, another file, another part of it: exactly there; its number in the list says nothing', () => {
  assert.deepEqual(touchedWords(doc(), doc({ inserts: [over(14, 19)] })), { fromWord: 14, toWord: 19 });
  assert.deepEqual(touchedWords(doc({ inserts: [over(14, 19)] }), doc({ inserts: [over(14, 19, { start: 3 })] })), { fromWord: 14, toWord: 19 });
  assert.deepEqual(touchedWords(doc({ inserts: [over(30, 34)] }), doc({ inserts: [over(2, 5), over(30, 34)] })), { fromWord: 2, toWord: 5 });
});

test('a change all over the video is not played as a whole', () => {
  assert.equal(touchedWords(doc(), { ...doc(), words: doc().words.map((w) => ({ ...w, speed: 1.2 })) }, { most: 10 }), null);
});

test('the section of the real video: the sentence the words begin in, and the last of them that is in the video', () => {
  const { doc: d, clock } = world();
  const one = sectionOf(d, clock, { fromWord: 14, toWord: 16 });
  const line = d.lines.find((l) => l.words.includes(14));
  assert.deepEqual(one, { line: line.id, from: clock.starts[line.words[0]], until: 16, over: false });
  const cut = world({ cut: [[15, 16]] });
  assert.equal(sectionOf(cut.doc, cut.clock, { fromWord: 14, toWord: 16 }).until, 14);
});

test('on the screen: the button comes with the first change, plays that place only, and goes when there is nothing to play', async (t) => {
  const video = fakeVideo();
  const p = await open(t, { video });
  assert.doesNotMatch(p.shown('#e-part'), /Play what changed/);
  await p.click({ w: '6' });
  assert.match(p.shown('#e-part'), /Play what changed/);
  await p.click({ part: 'changed' });
  assert.equal(video.paused, false);
  assert.ok(Math.abs(video.currentTime - 2) < 0.2, `a second before word 6 (3 s): ${video.currentTime}`);
  video.currentTime = 4.65; // a second after it (3.4 s) is over
  p.runFrames();
  assert.equal(video.paused, true);
});


test('Preview this section with chosen words asks for the section that holds them', async (t) => {
  const p = await open(t, { realCommands: false });
  await p.key('ArrowRight', { shift: true, word: 20 });
  await p.click({}, { id: 'e-winbtn' });
  const { body } = p.writes.find((w) => w.path.endsWith('/window-preview'));
  assert.equal(body.until.word, 21);
  assert.ok(body.line && !('from' in body));
});
