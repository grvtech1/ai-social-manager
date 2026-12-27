// "Show over these words" with his own file: which words it can stand on, which part of a clip plays, and what each press
// sends (public/v5/features/edit/over.model.js). Made-up words and files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fewerWords, kindText, marksOf, momentText, nameText, offCommand, partOf, pictureOf, putCommands, quoteOf, secondsOn, setCommand, startIn, stripOf, wordsFor, wordsOfLine } from '../public/v5/features/edit/over.model.js';
import { OVER } from '../public/v5/strings/en.over.js';
import { CLIP, PICTURE, world } from './v5-over-fixture.js';

const near = (got, want, by = 0.02) => assert.ok(Math.abs(got - want) <= by, `${got}, expected about ${want}`);

test('the words he chose, either way round, with a word of the video at each end', () => {
  const { doc } = world({ cut: [[4, 5], [9, 9]] });
  assert.deepEqual(wordsFor(doc, { from: 6, to: 8 }), { fromWord: 6, toWord: 8 });
  assert.deepEqual(wordsFor(doc, { from: 8, to: 6 }), { fromWord: 6, toWord: 8 });
  assert.deepEqual(wordsFor(doc, { from: 4, to: 9 }), { fromWord: 6, toWord: 8 }, 'cut words at the ends are left out');
  assert.deepEqual(wordsFor(doc, { from: 3, to: 7 }), { fromWord: 3, toWord: 7 }, 'one in the middle stays');
  assert.deepEqual(wordsFor(doc, { from: 8, to: 14 }), { fromWord: 8, toWord: 14 }, 'over two sentences');
});

test('words that cannot hold a file say why', () => {
  const { doc } = world({ inserts: [{ fromWord: 12, toWord: 15, file: { assetId: CLIP.id, start: 0, place: 'full' } }], cut: [[4, 5]] });
  assert.equal(wordsFor(doc, { from: 4, to: 5 }).error, OVER.noWords);
  assert.equal(wordsFor(doc, { from: 22, to: 29 }).error, OVER.notInOneGo);
  assert.equal(wordsFor(doc, { from: 6, to: 6 }).error, 'These words last 0.4 s. Choose words that last at least 0.8 s.');
  assert.equal(wordsFor(doc, { from: 10, to: 13 }).error, OVER.wordsTaken);
  assert.deepEqual(wordsFor(doc, { from: 14, to: 18 }, doc.inserts[0]), { fromWord: 14, toWord: 18 }, 'the one that moves is not in its own way');
});

test('a whole sentence, as far as a file can stand', () => {
  const { doc } = world({ cut: [[0, 1]] });
  assert.deepEqual(wordsOfLine(doc, 0), { fromWord: 2, toWord: 11 });
  assert.equal(wordsOfLine(doc, 2).error, OVER.noWords, 'the false start');
  assert.equal(wordsOfLine(doc, 99).error, OVER.noWords);
});

test('no more than twenty on one video, but one that is there can change', () => {
  const twenty = Array.from({ length: 13 }, (_, k) => k).map((k) => ({ fromWord: k * 2 + (k > 11 ? 4 : 0), toWord: k * 2 + 1 + (k > 11 ? 4 : 0), file: { assetId: CLIP.id, start: 0, place: 'full' } }));
  const { doc } = world({ inserts: twenty });
  const full = { ...doc, inserts: [...doc.inserts, ...Array.from({ length: 7 }, (_, k) => ({ ...doc.inserts[0], n: 14 + k, fromWord: 1000 + k * 2, toWord: 1001 + k * 2 }))] };
  assert.equal(wordsFor(full, { from: 32, to: 35 }).error, OVER.many);
  assert.deepEqual(wordsFor(full, { from: 32, to: 35 }, full.inserts[0]), { fromWord: 32, toWord: 35 });
});

test('how long the words are in the video: after a cut inside them and the speed', () => {
  near(secondsOn(world().doc, world().clock, { fromWord: 2, toWord: 5 }), 1.9);
  const cut = world({ cut: [[3, 4]] });
  near(secondsOn(cut.doc, cut.clock, { fromWord: 2, toWord: 5 }), 0.9);
  const fast = world({ speed: 1.05 });
  near(secondsOn(fast.doc, fast.clock, { fromWord: 2, toWord: 5 }), 1.9 / 1.05);
});

test('which part plays: how late it can start, how wide the frame is, and how long the last picture stays', () => {
  const part = partOf({ seconds: 30, need: 3.4, start: 12 });
  assert.deepEqual([part.latest, part.short, part.rest], [26.6, false, 0]);
  near(part.frame.x, 0.4, 1e-9);
  near(part.frame.w, 3.4 / 30, 1e-9);
  const short = partOf({ seconds: 2.1, need: 3.4 });
  assert.deepEqual([short.latest, short.short], [0, true]);
  near(short.rest, 1.3, 1e-9);
  assert.equal(short.frame.w, 1);
  const late = partOf({ seconds: 10, need: 3, start: 8 });
  assert.deepEqual([late.short, late.latest], [false, 7]);
  near(late.rest, 1, 1e-9);
  assert.equal(partOf({ seconds: null, need: 3 }), null, 'not measured yet');
  assert.equal(partOf({ seconds: 3.39, need: 3.4 }).rest, 0, 'less than one picture is nothing to say');
});

test('a start stays inside the clip, to a tenth of a second', () => {
  const part = partOf({ seconds: 30, need: 3.4, start: 12 });
  assert.equal(startIn(part, 12.349), 12.3);
  assert.equal(startIn(part, -4), 0);
  assert.equal(startIn(part, 99), 26.6);
});

test('fewer words: up to the last whole word the clip still covers', () => {
  const { doc, clock } = world();
  const ins = { fromWord: 2, toWord: 9 };
  assert.equal(fewerWords(doc, clock, ins, 2.1), 5, 'words 2 to 5 last 1.9 s');
  assert.equal(fewerWords(doc, clock, ins, 0.5), null, 'too few would be left');
  const cut = world({ cut: [[5, 5]] });
  assert.equal(fewerWords(cut.doc, cut.clock, ins, 1.6), 4, 'never a word that is not in the video');
});

test('the words are quoted, a long run by its two ends, without what is cut', () => {
  const { doc } = world({ cut: [[4, 5]] });
  assert.equal(quoteOf(doc, { fromWord: 3, toWord: 8 }), 'w3 w6 w7 w8');
  assert.equal(quoteOf(doc, { fromWord: 0, toWord: 23 }), 'w0 w1 w2 w3 w6 … w21 w22 w23');
});

test('what each press sends', () => {
  const { doc } = world({ inserts: [{ fromWord: 12, toWord: 15, file: { assetId: CLIP.id, start: 3, place: 'above' } }] });
  const [ins] = doc.inserts;
  assert.deepEqual(setCommand(doc, { fromWord: 2, toWord: 5 }, { assetId: PICTURE.id, start: 0, place: 'full' }), { type: 'insert.set', takeId: 'tk1', fromWord: 2, toWord: 5, look: 'file', file: { assetId: PICTURE.id, start: 0, place: 'full' } });
  assert.deepEqual(offCommand(ins), { type: 'insert.clear', takeId: 'tk1', fromWord: 12 });
  const sent = (before, words) => putCommands(doc, before, words, ins.file).map((c) => [c.type, c.fromWord, c.file?.start]);
  assert.deepEqual(sent(ins, { fromWord: 16, toWord: 20 }), [['insert.clear', 12, undefined], ['insert.set', 16, 3]], 'moved: one step, so one Undo');
  assert.deepEqual(sent(ins, { fromWord: 12, toWord: 20 }), [['insert.set', 12, 3]], 'the same first word: it is replaced');
  assert.deepEqual(sent(null, { fromWord: 16, toWord: 20 }), [['insert.set', 16, 3]]);
});

test('what the text and the timeline show of a file', () => {
  const file = (assetId, start) => ({ assetId, start, place: 'full' });
  const { doc } = world({ inserts: [{ fromWord: 2, toWord: 5, file: file(CLIP.id, 12) }, { fromWord: 12, toWord: 15, file: file(PICTURE.id, 0) }, { fromWord: 30, toWord: 33, file: file('ast_gone', 0) }, { fromWord: 35, toWord: 38, look: 'text', text: 'x' }] });
  assert.deepEqual(marksOf(doc, new Map([[CLIP.id, CLIP], [PICTURE.id, PICTURE]])), {
    2: { name: CLIP.name, picture: '/api/files/ast_clip01/still?t=12' },
    12: { name: PICTURE.name, picture: PICTURE.url },
    30: { name: '', picture: null },
  });
});

test('the pictures of a file: a still of a clip, a picture as it is, the strip of a clip', () => {
  assert.equal(pictureOf(CLIP), '/api/files/ast_clip01/still?t=1');
  assert.equal(pictureOf({ ...CLIP, seconds: 0.8 }), '/api/files/ast_clip01/still?t=0.4');
  assert.equal(pictureOf(CLIP, 12.04), '/api/files/ast_clip01/still?t=12');
  assert.equal(pictureOf(PICTURE), PICTURE.url);
  assert.equal(pictureOf({ ...CLIP, url: null }), null);
  assert.equal(pictureOf(null), null);
  const strip = stripOf(CLIP, 30);
  assert.equal(strip.length, 8);
  assert.deepEqual([strip[0], strip.at(-1)], ['/api/files/ast_clip01/still?t=1.8', '/api/files/ast_clip01/still?t=28.1']);
});

test('times and kinds in words', () => {
  assert.deepEqual([momentText(12), momentText(12.4), momentText(0), momentText(75.96), momentText(59.99)], ['0:12', '0:12.4', '0:00', '1:16', '1:00']);
  assert.deepEqual([kindText(CLIP), kindText({ ...CLIP, seconds: null }), kindText(PICTURE)], ['Clip, 30 s', 'Clip', 'Picture']);
});

test('a file is called by its name; a shot saved for a script line has none a person would know', () => {
  assert.deepEqual([nameText(CLIP), nameText({ ...CLIP, name: '' })], [CLIP.name, OVER.noName]);
  assert.equal(nameText({ ...CLIP, kind: 'ai_video', name: 'shot-s3.mp4' }), 'A shot you saved for your script');
  assert.equal(nameText({ ...CLIP, name: 'shot-s3.mp4' }), 'shot-s3.mp4', 'his own file keeps its name');
});
