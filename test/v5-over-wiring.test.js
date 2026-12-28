// "Show over these words" inside the real Edit screen (public/v5/features/edit/edit.route.js) on the stand-in page of
// v5-edit-route-kit.js: the selection bar, the panel, the text, the timeline, Undo, the keys and what the player plays.
import test from 'node:test';
import assert from 'node:assert/strict';
import { seamFor } from '../public/v5/features/edit/over.shape.js';
import { fakeVideo, open as openEdit, WORDS } from './v5-edit-route-kit.js';
import { CLIP, LAY, PICTURE, PLACES } from './v5-over-fixture.js';

const FILES = [CLIP, PICTURE];
const open = (t, over = {}) => openEdit(t, { files: FILES, reads: { '/api/content/cnt_1/editor/over': () => ({ taken: null, places: PLACES, lay: LAY, used: FILES, files: FILES, next: null }) }, ...over });
const word = (i) => ({ w: String(i) });
/** He selects the words `from` to `to` with the keyboard. */
async function select(p, from, to) {
  await p.key('ArrowRight', { shift: true, word: from });
  for (let i = from + 1; i < to; i += 1) await p.key('ArrowRight', { shift: true, word: from });
}
const bar = (p) => [...(p.shown('#e-doc').match(/<div class="esel".*?<\/div>/)?.[0] ?? '').matchAll(/data-sel="(\w+)">([^<]+)</g)].map((m) => `${m[1]}: ${m[2]}`);
const asked = (p) => p.gets.filter((g) => g.includes('/editor/over'));
const commands = (p) => p.writes.map((w) => w.body.commands ?? (w.body.command ? [w.body.command] : w.path.split('/').at(-1)));

test('the bar over chosen words: hear exactly these, or show something over them', async (t) => {
  const video = fakeVideo();
  const p = await open(t, { video });
  await select(p, 2, 6);
  assert.deepEqual(bar(p), ['apply: Cut 5 words', 'play: Play these words', 'over: Show over these words', 'fx: Add effect', 'clear: Clear']);
  await p.click({ sel: 'play' });
  assert.equal(video.paused, false);
  assert.equal(video.currentTime, 1, 'from the first of them');
  video.currentTime = 3.45; // word 6 is over at 3.4 s
  p.runFrames();
  assert.equal(video.paused, true, 'to the last of them');
  await p.click({}, { id: 'e-vplay' });
  video.currentTime = 4.2;
  p.runFrames();
  assert.equal(video.paused, false, 'then Play plays the whole video again');
});

test('words, one press on a file: it stands in the text and on the timeline, and one Undo takes it off', async (t) => {
  const p = await open(t);
  assert.deepEqual(asked(p), [], 'nothing is asked for a video without one');
  await select(p, 2, 6);
  await p.click({ sel: 'over' });
  assert.equal(asked(p).length, 1);
  assert.match(asked(p)[0], /takeId=tk_a&fromWord=2&toWord=6/);
  assert.match(p.shown('#e-ov'), /data-ov-file="ast_clip01"/);
  assert.deepEqual(bar(p), [], 'the bar has done its work');
  assert.match(p.shown('#e-doc'), /class="w sel" data-w="4"/, 'the words the list is for stay marked');
  await p.click({ ovFile: CLIP.id });
  assert.deepEqual(commands(p), [[{ type: 'insert.set', takeId: 'tk_a', fromWord: 2, toWord: 6, look: 'file', file: { assetId: CLIP.id, start: 0, place: 'full' } }]]);
  assert.match(p.shown('#e-doc'), /class="tag lk-file"[^>]*data-over="2"[^>]*>.*settings page\.mp4/);
  assert.match(p.shown('#e-tline'), /class="blk lk-file/);
  assert.match(p.shown('#e-ov'), /<h2 tabindex="-1">Your clip</);
  assert.match(p.shown('#e-head'), /id="e-next"/);
  assert.doesNotMatch(p.shown('#e-head').match(/<button[^>]*id="e-next"[^>]*>/)[0], /\bk\b/, 'one black button: the one of the panel');
  await p.click({ travel: 'undo' });
  assert.doesNotMatch(p.shown('#e-doc'), /lk-file/);
  assert.equal(p.shown('#e-ov'), '', 'the panel of something that is gone closes');
});

test('the one he has just put there is the marked one, not the one he pressed before', async (t) => {
  const p = await open(t);
  const marked = () => [...p.shown('#e-doc').matchAll(/class="ins lk-file on".*?data-over="(\d+)"/g)].map((m) => Number(m[1]));
  await select(p, 8, 10);
  await p.click({ sel: 'over' });
  await p.click({ ovFile: CLIP.id });
  await p.click({ ins: '1', over: '8' });
  assert.deepEqual(marked(), [8]);
  await p.key('Escape');
  await select(p, 1, 3);
  await p.click({ sel: 'over' });
  await p.click({ ovFile: PICTURE.id });
  assert.deepEqual(marked(), [1]);
  await p.click({ ovDo: 'move' });
  await p.click(word(2));
  await p.click(word(5));
  await p.click({ sel: 'over' });
  assert.deepEqual(marked(), [2], 'also after it went to other words');
});

test('one black button: "Next" is quiet while the panel has it, also for the link of a web page', async (t) => {
  const p = await open(t);
  const next = () => /btn k"/.test(p.shown('#e-head').match(/<button([^>]*)id="e-next"/)[1]);
  assert.equal(next(), true);
  await select(p, 2, 6);
  await p.click({ sel: 'over' });
  assert.equal(next(), true, 'his files have no black button');
  await p.click({ ovDo: 'web' });
  assert.equal(next(), false);
  await p.click({ ovDo: 'web' });
  assert.equal(next(), true);
});

test('the tag in the text opens the panel, not the tools of the sentence; another panel closes it', async (t) => {
  const p = await open(t);
  await select(p, 2, 6);
  await p.click({ sel: 'over' });
  await p.click({ ovFile: PICTURE.id });
  await p.key('Escape');
  assert.equal(p.shown('#e-ov'), '');
  await p.click({ ins: '1', over: '2' });
  assert.match(p.shown('#e-ov'), /<h2 tabindex="-1">Your picture</);
  assert.doesNotMatch(p.shown('#e-doc'), /class="edock"/);
  await p.click({ cs: 'open:captions' });
  assert.equal(p.shown('#e-ov'), '');
});

test('a sentence from its tools: the whole of it; while he looks for other words a press on a word chooses and does not cut', async (t) => {
  const p = await open(t);
  await p.click({ goline: '0' });
  await p.click({ ovOpen: 'line 0' });
  await p.click({ ovFile: CLIP.id });
  const first = commands(p)[0][0];
  assert.equal(first.fromWord, 0);
  await p.click({ ovDo: 'move' });
  await p.click(word(1));
  await p.click(word(4));
  assert.equal(p.writes.length, 1, 'no word was cut');
  assert.deepEqual(bar(p), ['over: Put it here', 'clear: Clear']);
  await p.click({ sel: 'over' });
  assert.deepEqual(commands(p)[1].map((c) => [c.type, c.fromWord, c.toWord]), [['insert.clear', 0, undefined], ['insert.set', 1, 4]]);
  assert.match(p.shown('#e-doc'), /data-over="1"/);
  assert.match(p.shown('#e-ov'), /It stands over the new words now\./);
  await p.click(word(8));
  assert.deepEqual(commands(p)[2][0].type, 'words.cut', 'a press on a word cuts again');
});

test('a refusal is said in the panel; it is no lost change, so the page does not ask when he leaves', async (t) => {
  const p = await open(t);
  p.refuseWrites(422, { code: 'validation_failed', message: 'This file is gone from this computer. Choose another one.' });
  await select(p, 2, 6);
  await p.click({ sel: 'over' });
  await p.click({ ovFile: CLIP.id });
  assert.match(p.shown('#e-ov'), /This file is gone from this computer\. Choose another one\./);
  assert.doesNotMatch(p.shown('#e-doc'), /role="alert"/, 'said once');
  assert.equal(p.leave(), false);
});

test('a video with such a file: its name is in the text once the app has told it, and the player holds nothing more to ask', async (t) => {
  const p = await open(t);
  await select(p, 2, 6);
  await p.click({ sel: 'over' });
  await p.click({ ovFile: CLIP.id });
  const asked = () => p.gets.filter((path) => !path.endsWith('/editor/plan')).length;
  const before = asked();
  await p.click(word(9));
  await p.click(word(10));
  assert.equal(asked(), before, 'cutting words asks nothing about his files');
});

test('he puts it above himself: the caption goes to the line between the two at once, over the words of the clip only, before the answer is there', async (t) => {
  const video = fakeVideo();
  const p = await open(t, { video });
  await select(p, 2, 6);
  await p.click({ sel: 'over' });
  await p.click({ ovFile: CLIP.id });
  const lineAt = (seconds) => { video.currentTime = seconds; video.emit('seeked'); return Number(p.shown('#e-cap').match(/ y="(\d+)"/)[1]); };
  const low = lineAt(2.1);
  p.hold();
  await p.click({ ovPlace: 'above' });
  assert.equal(Number(p.shown('#e-cap').match(/ y="(\d+)"/)[1]), low - (1450 - seamFor(LAY.half, { iw: 16, ih: 9 }).captionBottom), 'also while the player stands');
  assert.equal(lineAt(2.1), low - (1450 - seamFor(LAY.half, { iw: 16, ih: 9 }).captionBottom));
  assert.equal(lineAt(4.1), low);
});

const GONE = Object.freeze({ code: 'validation_failed', message: 'This file is gone from this computer. Choose another one.' });
const inDraft = (p) => p.truth().editSettings.inserts.map((x) => x.file.place);
const steps = (p) => p.writes.map((w) => w.path.split('/').at(-1));
/** His clip over the words 2 to 6, its panel open; the next change waits for its answer. */
async function placed(t) {
  const p = await open(t);
  await select(p, 2, 6);
  await p.click({ sel: 'over' });
  await p.click({ ovFile: CLIP.id });
  p.hold();
  return p;
}

test('a change that is refused after its panel was closed is a lost change: the page says it, Next stops and leaving asks', async (t) => {
  const p = await placed(t);
  p.refuseWrite(2, 422, GONE);
  await p.click({ ovPlace: 'above' });
  await p.click({ ovDo: 'close' });
  await p.release();
  assert.deepEqual(inDraft(p), ['full']);
  assert.match(p.shown('#e-doc'), /This file is gone from this computer/);
  assert.equal(p.leave(), true);
  await p.click({}, { id: 'e-next' });
  assert.ok(!steps(p).includes('apply'), steps(p).join());
});

test('a refused change with Next behind it stops Next', async (t) => {
  const p = await placed(t);
  p.refuseWrite(2, 422, GONE);
  await p.click({ ovPlace: 'above' });
  await p.click({}, { id: 'e-next' });
  await p.release();
  assert.equal(steps(p).length, 2, 'the place, once, and nothing after it');
  assert.equal(globalThis.window.location.hash, '');
  assert.match(p.shown('#e-ov'), /This file is gone from this computer/, 'the panel says why');
  assert.match(p.shown('#e-head'), /Your last change may not be saved/);
  assert.equal(p.leave(), true);
});

test('a refusal that comes while he holds a button down is still told after that press', async (t) => {
  const p = await placed(t);
  p.refuseWrite(2, 422, GONE);
  await p.click({ ovPlace: 'above' });
  await p.press('pointerdown');
  await p.release();
  assert.doesNotMatch(p.shown('#e-ov'), /This file is gone/, 'nothing is drawn under his finger');
  await p.press('pointerup');
  await p.click({ ovDo: 'play' });
  assert.match(p.shown('#e-ov'), /This file is gone from this computer/);
});

test('a refusal is never told in the panel of another file', async (t) => {
  const p = await placed(t);
  await p.release();
  await p.click({ ovDo: 'close' });
  await select(p, 8, 11);
  await p.click({ sel: 'over' });
  await p.click({ ovFile: PICTURE.id });
  p.hold();
  p.refuseWrite(3, 422, GONE);
  await p.click({ ovPlace: 'above' });
  await p.click({ ins: '1', over: '2' });
  await p.release();
  assert.match(p.shown('#e-ov'), /<h2 tabindex="-1">Your clip</);
  assert.doesNotMatch(p.shown('#e-ov'), /gone from this computer/);
  assert.match(p.shown('#e-doc'), /gone from this computer/);
});

test('he changes his mind before the app has answered: the last press counts, and nothing is sent twice', async (t) => {
  const p = await placed(t);
  await p.click({ ovPlace: 'above' });
  await p.click({ ovPlace: 'full' });
  await p.release();
  assert.deepEqual(inDraft(p), ['full']);
  const q = await placed(t);
  await q.click({ ovPlace: 'above' });
  await q.click({ ovPlace: 'above' });
  await q.click({ ovDo: 'play' });
  await q.release();
  assert.deepEqual([inDraft(q), q.writes.length], [['above'], 2]);
  await q.click({ travel: 'undo' });
  assert.match(q.shown('#e-ov'), /data-ov-place="full" aria-pressed="true"/, 'Undo is seen: nothing old is kept over it');
});

test('what is on its way goes along to other words', async (t) => {
  const p = await placed(t);
  await p.click({ ovPlace: 'above' });
  await p.click({ ovDo: 'move' });
  await p.click(word(8));
  await p.click(word(12));
  await p.click({ sel: 'over' });
  await p.release();
  assert.deepEqual(p.truth().editSettings.inserts.map((x) => [x.fromWord, x.file.place]), [[8, 'above']]);
});

test('no clear reply: the open panel says it, once', async (t) => {
  const p = await open(t);
  await select(p, 2, 6);
  await p.click({ sel: 'over' });
  p.refuseWrites(500, { code: 'internal_error', message: 'x' });
  await p.click({ ovFile: CLIP.id });
  assert.match(p.shown('#e-ov'), /No clear reply\. Your change may have gone through/);
  assert.doesNotMatch(p.shown('#e-head') + p.shown('#e-doc'), /No clear reply/);
});

test('the first of his two presses is on a long word: the second one ends the choice and cuts nothing', async (t) => {
  const words = WORDS.map((w, i) => (i === 5 ? { ...w, end: w.start + 0.85 } : i === 6 ? { ...w, start: w.start + 0.36 } : w));
  let taken = 'Your opening clip plays over these words.';
  const p = await open(t, { words, reads: { '/api/content/cnt_1/editor/over': () => ({ taken, places: PLACES, lay: LAY, used: [], files: FILES, next: null }) } });
  await select(p, 0, 3);
  await p.click({ sel: 'over' });
  taken = null;
  await p.click(word(5));
  assert.doesNotMatch(p.shown('#e-ov'), /data-ov-file/);
  await p.click(word(9));
  assert.deepEqual(p.writes, []);
  assert.match(asked(p).at(-1), /fromWord=5&toWord=9/);
  assert.match(p.shown('#e-ov'), /data-ov-file/);
});
