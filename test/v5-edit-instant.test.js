// UI3 step 8 S3: a word or range he cuts or restores looks changed at once, even while the server is slow, and the server stays the only truth. The REAL Edit route
// runs on a stand-in page; the stand-in server runs the real command function and checks the rev. A held request is a slow server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { open, fakeVideo } from './v5-edit-route-kit.js';

const word = (i) => ({ w: String(i) });
const cutsShown = (markup) => [...markup.matchAll(/data-w="(\d+)"[^>]*aria-pressed="true"/g)].map((m) => Number(m[1]));
const cutsHeld = (p) => p.truth().takePlan.wordCuts?.flatMap((x) => x.ranges.flatMap((r) => Array.from({ length: r.lastWord - r.firstWord + 1 }, (_, k) => r.firstWord + k))) ?? [];
const shownCuts = (p) => cutsShown(p.shown('#e-doc'));
const kinds = (p) => p.writes.map((w) => w.path.split('/').pop());

test('a cut shows at once while the server has not answered, and stays after it does', async (t) => {
  const p = await open(t);
  p.hold();
  await p.click(word(3));
  assert.deepEqual(shownCuts(p), [3], 'cut before any answer');
  assert.equal(p.writes.length, 1);
  assert.deepEqual(cutsHeld(p), [], 'the server holds nothing yet');
  await p.release();
  assert.deepEqual(shownCuts(p), [3]);
  assert.deepEqual(cutsHeld(p), [3]);
});

test('several cuts waiting: each shows at once, each is sent with the newest rev, in order', async (t) => {
  const p = await open(t);
  p.hold();
  for (const i of [3, 5, 7]) await p.click(word(i));
  assert.deepEqual(shownCuts(p), [3, 5, 7]);
  await p.release();
  assert.deepEqual(p.writes.map((w) => [w.body.rev, w.body.command.ranges[0].firstWord]), [[2, 3], [3, 5], [4, 7]]);
  assert.deepEqual(shownCuts(p), [3, 5, 7]);
});

test('the screen is the server truth plus the cuts still waiting: after the first answer the second is still shown', async (t) => {
  const p = await open(t);
  p.hold();
  await p.click(word(3));
  await p.click(word(5));
  await p.releaseOne();
  assert.deepEqual(cutsHeld(p), [3]);
  assert.deepEqual(shownCuts(p), [3, 5], 'the saved one from the server, the waiting one predicted');
  await p.release();
});

test('a refused cut in the middle drops only its own prediction; the screen returns to what the server holds; the chip says so', async (t) => {
  const p = await open(t);
  p.hold();
  for (const i of [3, 5, 7]) await p.click(word(i));
  p.refuseWrite(2, 422, { code: 'validation_failed', message: 'The draft is full' });
  await p.release();
  assert.deepEqual(shownCuts(p), [3, 7]);
  assert.deepEqual(shownCuts(p), cutsHeld(p), 'the screen equals the server');
  assert.deepEqual(p.writes.map((w) => w.body.rev), [2, 3, 3], 'the refused one did not move the rev; the next took the newest');
  assert.match(p.text('#e-alert'), /Could not save\. Your last change is not kept\./);
});

test('a lost reply in the middle: the draft is read again and the screen shows what the server holds (it did not save), nothing is guessed or sent again', async (t) => {
  const p = await open(t);
  p.hold();
  for (const i of [3, 5, 7]) await p.click(word(i));
  p.refuseWrite(2, 500, { message: 'oops' });
  await p.release();
  assert.deepEqual(shownCuts(p), [3, 7]);
  assert.deepEqual(shownCuts(p), cutsHeld(p));
  assert.equal(p.writes.length, 3);
});

test('a lost reply on the last change leaves the chip "not sure" with no Retry: the screen shows what the server holds', async (t) => {
  const p = await open(t);
  p.hold();
  for (const i of [3, 5]) await p.click(word(i));
  p.refuseWrite(2, 500, { message: 'oops' });
  await p.release();
  assert.deepEqual(shownCuts(p), [3]);
  assert.match(p.text('#e-status'), /Not sure this was saved/);
  assert.doesNotMatch(p.shown('#e-sacts'), /data-retry/);
});

test('a lost reply after the server saved: the read-again shows the saved cut', async (t) => {
  const p = await open(t);
  p.hold();
  for (const i of [3, 5, 7]) await p.click(word(i));
  p.refuseWrite(2, 500, { message: 'oops' }, { after: true });
  await p.release();
  assert.deepEqual(shownCuts(p), [3, 5, 7]);
  assert.deepEqual(shownCuts(p), cutsHeld(p));
});

test('Retry puts the prediction back at once, then the server answers', async (t) => {
  const p = await open(t);
  p.refuseWrites(422, { code: 'validation_failed', message: 'The draft is full' });
  await p.click(word(3));
  assert.deepEqual(shownCuts(p), [], 'refused: the word is not shown cut');
  p.allowWrites();
  p.hold();
  await p.click({ retry: '' });
  assert.deepEqual(shownCuts(p), [3], 'shown again while the retry is on its way');
  await p.release();
  assert.deepEqual(cutsHeld(p), [3]);
});

test('Undo pressed while cuts are pending keeps its place: cuts, then the undo, then a later cut, each on the newest rev', async (t) => {
  const p = await open(t);
  p.hold();
  await p.click(word(3));
  await p.click(word(5));
  assert.doesNotMatch(p.shown('#e-head'), /id="e-undo"[^>]*aria-disabled/, 'Undo is on while there is something to undo, even before it is saved');
  await p.click({ travel: 'undo' });
  await p.click(word(7));
  assert.deepEqual(shownCuts(p), [3, 5, 7]);
  await p.release();
  assert.deepEqual(kinds(p), ['command', 'command', 'undo', 'command']);
  assert.deepEqual(p.writes.map((w) => w.body.rev), [2, 3, 4, 5]);
  assert.deepEqual(shownCuts(p), [3, 7]);
  assert.deepEqual(shownCuts(p), cutsHeld(p));
});

test('Redo is not offered while a cut is pending (a new change ends the redo)', async (t) => {
  const p = await open(t);
  await p.click(word(3));
  await p.click({ travel: 'undo' });
  assert.doesNotMatch(p.shown('#e-head'), /id="e-redo"[^>]*aria-disabled/, 'after the undo there is a step to redo');
  p.hold();
  await p.click(word(5));
  assert.match(p.shown('#e-head'), /id="e-redo"[^>]*aria-disabled="true"/);
  await p.release();
});

test('Reset pressed while cuts are pending runs after them; a cut clicked after it is a new change', async (t) => {
  const p = await open(t);
  p.hold();
  await p.click(word(3));
  await p.click({ reset: '' });
  await p.click({ resetDo: 'go' });
  await p.click(word(5));
  await p.release();
  assert.deepEqual(kinds(p), ['command', 'reset', 'command']);
  assert.deepEqual(shownCuts(p), [5]);
  assert.deepEqual(cutsHeld(p), [5]);
});

test('Next: Post pressed while cuts are pending applies after they are saved, on the newest rev', async (t) => {
  const p = await open(t);
  p.hold();
  await p.click(word(3));
  await p.click({}, { id: 'e-next' });
  await p.release();
  assert.deepEqual(kinds(p), ['command', 'apply']);
  assert.deepEqual(p.writes.map((w) => w.body.rev), [2, 3]);
});

test('the page asks before it is left while a change is on its way, failed or not confirmed', async (t) => {
  const p = await open(t);
  assert.equal(p.leave(), false, 'nothing waiting');
  p.hold();
  await p.click(word(3));
  assert.equal(p.leave(), true, 'a cut is on its way');
  await p.release();
  assert.equal(p.leave(), false, 'saved');
  p.refuseWrites(422, { code: 'validation_failed', message: 'x' });
  await p.click(word(5));
  assert.equal(p.leave(), true, 'refused: the change is not saved and is still on the screen, so the page still asks');
  await p.click({ dismiss: '' });
  assert.equal(p.leave(), false, 'dismissed: he has read it');
});

test('the status chip shows Saving while a cut waits, and the live region does not say it', async (t) => {
  const p = await open(t);
  p.hold();
  await p.click(word(3));
  assert.equal(p.hiddenNode('#e-saving'), false);
  assert.equal(p.hiddenNode('#e-status'), true);
  await p.release();
  assert.equal(p.hiddenNode('#e-saving'), true);
  assert.ok(p.texts('#e-status').every((x) => !/Saving/.test(x)));
});

test('the player skips a word at once when it is cut: its parts come from the shown document, before the server answers', async (t) => {
  const video = fakeVideo();
  const p = await open(t, { video });
  // word 3 is at 1.5 s to 1.9 s. Playing from inside it with nothing cut goes on:
  video.currentTime = 1.6;
  video.play();
  p.runFrames();
  assert.equal(video.currentTime, 1.6, 'a kept word is played');
  video.pause();
  p.hold();
  await p.click(word(3));
  assert.equal(p.writes.length, 1, 'the server has not answered');
  video.currentTime = 1.6;
  video.play();
  p.runFrames();
  assert.equal(video.currentTime, 1.95, 'the cut word is jumped over to the next kept word, with the bit of quiet the video keeps before it');
  video.pause();
  await p.release();
});

test('Next leads to Check when the video was changed here, and straight to Post when nothing changed and it was approved already', async (t) => {
  const changed = await open(t);
  await changed.click(word(3));
  await changed.click({}, { id: 'e-next' });
  assert.deepEqual(kinds(changed), ['command', 'apply']);
  assert.equal(globalThis.window.location.hash, '#/review/cnt_1');
  assert.match(changed.shown('#e-head'), /Next: Check/);
});

test('Next goes straight to Post for an unchanged video that was approved; the head says so', async (t) => {
  const p = await open(t, { approved: true });
  assert.match(p.shown('#e-head'), /Next: Post/);
  await p.click({}, { id: 'e-next' });
  assert.equal(globalThis.window.location.hash, '#/post/cnt_1');
});

test('Next on an unchanged video that was not approved goes to Check', async (t) => {
  const p = await open(t);
  assert.match(p.shown('#e-head'), /Next: Check/);
  await p.click({}, { id: 'e-next' });
  assert.equal(globalThis.window.location.hash, '#/review/cnt_1');
});
