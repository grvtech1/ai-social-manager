// "Show over these words": what the screen knows of his files (public/v5/features/edit/over.data.js). A stand-in for the
// app's answers; made-up files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createOverFiles } from '../public/v5/features/edit/over.data.js';
import { CLIP, LAY, PICTURE, PLACES } from './v5-over-fixture.js';

const WORDS = { takeId: 'tk1', fromWord: 3, toWord: 8 };
const settle = () => new Promise((done) => setImmediate(done));

function desk() {
  const asked = [];
  let drawn = 0;
  let clock = 0;
  const waiting = [];
  const timers = [];
  const stop = new AbortController();
  const files = createOverFiles({
    ask: (query) => { asked.push(query); return new Promise((resolve, reject) => waiting.push({ resolve, reject })); },
    changed: () => { drawn += 1; },
    signal: stop.signal,
    timers: { setTimeout: (fn, ms) => timers.push({ fn, ms }), clearTimeout: (n) => { if (n) timers[n - 1] = null; } },
    now: () => clock,
  });
  const answer = async (over = {}, n = 0) => {
    const [one] = waiting.splice(n, 1);
    if (over instanceof Error) one.reject(over); else one.resolve({ taken: null, places: PLACES, lay: LAY, used: [], files: [], next: null, ...over });
    await settle();
  };
  return { files, asked, answer, stop, drawn: () => drawn, wait: (ms) => { clock += ms; }, tick: () => { for (const t of timers.splice(0)) t?.fn(); } };
}

test('opening it reads his files for these words, and what lies in this video', async () => {
  const { files, asked, answer } = desk();
  files.open(WORDS);
  assert.deepEqual(asked, [{ ...WORDS, q: '', after: '' }]);
  assert.equal(files.list().busy, 'list');
  await answer({ files: [CLIP, PICTURE], next: 'c2' });
  assert.deepEqual(files.list(), { files: [CLIP, PICTURE], next: 'c2', q: '', taken: '', busy: '', why: '' });
  assert.equal(files.item(CLIP.id), CLIP);
  assert.equal(files.lay(), LAY);
  assert.deepEqual(files.places(), PLACES);
});

test('words that are taken by something else: what the app says about them', async () => {
  const { files, answer } = desk();
  files.open(WORDS);
  await answer({ taken: 'The first second of the video stays with you.' });
  assert.equal(files.list().taken, 'The first second of the video stays with you.');
  files.open({ ...WORDS, fromWord: 9, toWord: 12 });
  assert.equal(files.list().taken, '', 'that was about other words');
});

test('a search is asked a moment after he stops typing, and only the newest answer counts', async () => {
  const { files, asked, answer, tick } = desk();
  files.open(WORDS);
  await answer({ files: [CLIP] });
  files.find('re');
  files.find('rec');
  assert.equal(files.list().q, 'rec', 'the field shows what he typed at once');
  assert.equal(asked.length, 1);
  tick();
  assert.deepEqual(asked[1], { ...WORDS, q: 'rec', after: '' });
  files.find('receipt');
  tick();
  await answer({ files: [PICTURE] }, 1); // the newer one answers first
  await answer({ files: [] });
  assert.deepEqual(files.list().files, [PICTURE]);
});

test('older files come under the ones that are there', async () => {
  const { files, asked, answer } = desk();
  files.open(WORDS);
  await answer({ files: [CLIP], next: 'c1' });
  files.older();
  assert.equal(files.list().busy, 'older');
  files.older();
  assert.equal(asked.length, 2, 'a double press asks once');
  assert.equal(asked[1].after, 'c1');
  await answer({ files: [PICTURE] });
  assert.deepEqual(files.list().files, [CLIP, PICTURE]);
  assert.equal(files.list().next, null);
});

test('no answer is said, and "Try again" asks the same', async () => {
  const { files, asked, answer } = desk();
  files.open(WORDS);
  await answer(Object.assign(new Error('The app does not answer.'), { hint: 'Is it running?' }));
  assert.equal(files.list().why, 'The app does not answer. Is it running?');
  assert.equal(files.list().busy, '');
  files.again();
  assert.deepEqual(asked[1], asked[0]);
});

test('the files the draft uses are asked for once, together; one that was deleted is known to be gone', async () => {
  const { files, asked, answer, drawn } = desk();
  files.need([CLIP.id, 'ast_gone']);
  files.need([CLIP.id, 'ast_gone']);
  assert.equal(asked.length, 1);
  assert.equal(files.lost('ast_gone'), false, 'not known yet is not gone');
  await answer({ used: [CLIP] });
  assert.equal(files.item(CLIP.id), CLIP);
  assert.equal(files.lost('ast_gone'), true);
  assert.equal(drawn(), 1);
  files.need([CLIP.id, 'ast_gone']);
  assert.equal(asked.length, 1);
  files.need([]);
  assert.equal(asked.length, 1, 'a video without such a file asks nothing');
});

test('an app that does not answer is not asked again with every drawing', async () => {
  const { files, asked, answer, drawn, wait } = desk();
  files.need([CLIP.id]);
  await answer(new Error('no'));
  assert.deepEqual([drawn(), files.trouble()], [1, 'no'], 'the panel can say why nothing is there');
  files.need([CLIP.id]);
  assert.equal(asked.length, 1);
  wait(6000);
  files.need([CLIP.id]);
  assert.equal(asked.length, 2);
  await answer(new Error('no'));
  files.retry();
  assert.equal(files.trouble(), '');
  files.need([CLIP.id]);
  assert.equal(asked.length, 3, '"Try again" does not wait');
  await answer({ used: [CLIP] });
  assert.equal(files.trouble(), '');
});

test('the shape of a file, and a length the app does not know, come from the player and stay', async () => {
  const { files, answer, drawn } = desk();
  files.open(WORDS);
  await answer({ files: [{ ...CLIP, seconds: null }, PICTURE] });
  const before = drawn();
  files.learn(CLIP.id, { seconds: 12.4, iw: 1920, ih: 1080 });
  assert.equal(files.item(CLIP.id).seconds, 12.4);
  assert.equal(drawn(), before + 1);
  files.learn(CLIP.id, { seconds: 12.5, iw: 1920, ih: 1080 });
  assert.equal(files.item(CLIP.id).seconds, 12.4);
  assert.equal(drawn(), before + 1, 'said once');
  files.learn(PICTURE.id, { iw: 900, ih: 1600 });
  assert.equal(files.item(PICTURE.id).seconds, null);
  files.again();
  await answer({ files: [{ ...CLIP, seconds: null }] });
  assert.deepEqual(files.item(CLIP.id), { ...CLIP, seconds: 12.4, iw: 1920, ih: 1080 });
  assert.equal(files.list().files[0].seconds, 12.4, 'the list says it too');
});

test('after he leaves the screen nothing is drawn', async () => {
  const { files, answer, stop, drawn } = desk();
  files.open(WORDS);
  const before = drawn();
  stop.abort();
  await answer({ files: [CLIP] });
  assert.equal(drawn(), before);
});
