// UI3 step 8, review of S1 + S2: a failed save stays on the chip until it is dealt with; the chip is one persistent live region; a throw after the
// server wrote refetches and never sends again; the unreadable-draft page never dead-ends; keys do nothing behind the Reset question; focus
// stays on a real control. The REAL Edit route runs on a stand-in page; the stand-in server runs the real command function (test/v5-edit-route-kit.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { open, ID } from './v5-edit-route-kit.js';

const STALE_WORDS = 'Your words changed. Reset the edit.';
const FULL = { code: 'validation_failed', message: 'The draft is full' };
const word = (i) => ({ w: String(i) });
const sent = (p) => p.writes.filter((w) => w.path.endsWith('/command')).map((w) => w.body.command.ranges[0].firstWord);

test('a refused change stays on the chip when the next queued change starts and is saved', async (t) => {
  const p = await open(t);
  p.hold();
  await p.click(word(3));
  await p.click(word(5));
  p.refuseWrite(1, 422, FULL);
  await p.release();
  assert.deepEqual(sent(p), [3, 5], 'both were sent, each on the newest rev');
  assert.deepEqual(p.writes.map((w) => w.body.rev), [2, 2], 'the refused one did not move the rev');
  assert.match(p.text('#e-alert'), /Could not save\. Your last change is not kept\./);
  assert.match(p.shown('#e-sacts'), /data-retry/);
  assert.doesNotMatch(p.text('#e-status'), /Saved in your draft/);
});

test('several refused changes keep the text true, and Retry sends them again in their order', async (t) => {
  const p = await open(t);
  p.hold();
  await p.click(word(3));
  await p.click(word(5));
  p.refuseWrites(422, FULL);
  await p.release();
  assert.match(p.text('#e-alert'), /Could not save 2 changes\. They are not kept\./);
  p.allowWrites();
  await p.click({ retry: '' }, { focused: true });
  assert.deepEqual(sent(p), [3, 5, 3, 5]);
  assert.equal(p.text('#e-alert'), '', 'nothing is left to say once Retry saved them');
  assert.match(p.text('#e-status'), /Saved in your draft/);
  assert.doesNotMatch(p.shown('#e-sacts'), /data-retry/);
});

test('Dismiss puts the failure away; a Reset brings the server truth and clears it too', async (t) => {
  const p = await open(t);
  p.refuseWrites(422, FULL);
  await p.click(word(3));
  assert.match(p.shown('#e-sacts'), /data-dismiss/);
  await p.click({ dismiss: '' }, { focused: true });
  assert.equal(p.text('#e-alert'), '');
  assert.notEqual(p.active(), 'a button', 'the focus moved to a real control, not the removed button');
  await p.click(word(3));
  assert.match(p.text('#e-alert'), /Could not save/);
  p.allowWrites();
  await p.click({ reset: '' });
  await p.click({ resetDo: 'go' });
  assert.equal(p.text('#e-alert'), '');
});

test('a refused Next: Post shows the failure on the chip without Retry (the draft is as it was)', async (t) => {
  const p = await open(t);
  await p.click(word(3));
  p.refuseWrites(422, { code: 'validation_failed', message: 'Not now' });
  await p.click({}, { id: 'e-next' });
  assert.match(p.text('#e-alert'), /That step did not work\. Your draft is as it was\./);
  assert.doesNotMatch(p.shown('#e-sacts'), /data-retry/);
});

test('a change refused because his words changed shows the failure without Retry, and the Reset band', async (t) => {
  const p = await open(t);
  p.refuseWrites(422, { code: 'validation_failed', message: STALE_WORDS });
  await p.click(word(3));
  assert.match(p.text('#e-alert'), /That step did not work/);
  assert.doesNotMatch(p.shown('#e-sacts'), /data-retry/);
  assert.match(p.shown('#e-bands'), /data-reset/);
});

test('a throw after the server wrote is never sent again: the draft is read again and the chip is not sure', async (t) => {
  const p = await open(t);
  const before = p.gets.filter((g) => g.endsWith('/editor')).length;
  p.poisonNext();
  await p.click(word(3));
  assert.equal(p.writes.length, 1, 'no second send');
  assert.equal(p.gets.filter((g) => g.endsWith('/editor')).length, before + 1, 'the draft was read again');
  assert.match(p.text('#e-status'), /Not sure this was saved/);
  assert.doesNotMatch(p.shown('#e-sacts'), /data-retry/);
  assert.match(p.shown('#e-doc'), /data-w="3"[^>]*aria-pressed="true"/, 'the screen shows what the server holds: it saved the cut');
});

test('a lost reply after the server saved: the draft is read again and shows the saved cut', async (t) => {
  const p = await open(t);
  p.refuseWrite(1, 500, { message: 'oops' }, { after: true });
  await p.click(word(3));
  assert.match(p.shown('#e-doc'), /data-w="3"[^>]*aria-pressed="true"/);
  assert.match(p.text('#e-status'), /Not sure this was saved/);
});

test('a lost reply when the server did not save: the draft is read again, the word is not cut, nothing is sent again', async (t) => {
  const p = await open(t);
  p.refuseWrite(1, 500, { message: 'oops' });
  await p.click(word(3));
  assert.match(p.shown('#e-doc'), /data-w="3"[^>]*aria-pressed="false"/);
  assert.equal(p.writes.length, 1);
});

test('the chip is one persistent region: the top row is drawn once, "Saving" is never announced, a failure goes to the alert', async (t) => {
  const p = await open(t);
  const drawn = p.draws('#e-top');
  await p.click(word(3));
  await p.click(word(5));
  await p.click(word(7));
  assert.equal(p.draws('#e-top'), drawn, 'the top row is not drawn again');
  assert.ok(p.texts('#e-status').every((x) => !/Saving/.test(x)), 'the live region never says Saving');
  assert.ok(p.texts('#e-status').length <= 2, 'its text changes only when the state changes');
  p.refuseWrites(422, FULL);
  await p.click(word(9));
  assert.match(p.text('#e-alert'), /Could not save/);
});

test('an unreadable draft: after Reset worked but the edit does not open, the page offers Reload, never Reset again', async (t) => {
  const p = await open(t, { unreadable: true });
  assert.match(p.shown(), /data-reset/);
  p.breakLoad(true);
  await p.click({ reset: '' });
  await p.click({ resetDo: 'go' });
  assert.deepEqual(p.writes.map((w) => w.path), [`/api/content/${ID}/editor/reset`]);
  assert.match(p.shown(), /data-reload/);
  assert.doesNotMatch(p.shown(), /data-reset[ >]/, 'the old Reset button is gone');
  p.breakLoad(false);
  await p.click({ reload: '' });
  assert.equal(p.writes.length, 1, 'Reload sends no second reset');
  assert.doesNotMatch(p.shown(), /cannot be read|data-reload/);
  assert.match(p.shown(), /id="e-doc"/, 'the edit is open');
});

test('keys do nothing behind the open Reset question', async (t) => {
  const p = await open(t);
  await p.click(word(3));
  await p.click({ reset: '' });
  await p.ctrlZ();
  await p.ctrlZ({ shift: true });
  await p.key('ArrowDown');
  await p.key(' ');
  assert.equal(p.writes.length, 1, 'only the cut was sent');
  await p.click({ resetDo: 'cancel' });
  await p.ctrlZ();
  assert.deepEqual(p.writes.map((w) => w.path.split('/').pop()), ['command', 'undo']);
});

test('after the yes of the Reset question the focus is on a real control', async (t) => {
  const p = await open(t);
  await p.click(word(3));
  await p.click({ reset: '' });
  await p.click({ resetDo: 'go' }, { focused: true });
  assert.match(p.active(), /^(?:#e-vplay|\.ln\[data-line="\d+"\] \[data-w\])$/, 'a word of the focused sentence, or Play: never the removed button, never the page');
});

test('Undo and Redo that are off keep the focus (aria-disabled) and a press on them sends nothing', async (t) => {
  const p = await open(t);
  await p.click({ travel: 'undo' }, { attrs: { 'aria-disabled': 'true' }, getAttribute: (n) => (n === 'aria-disabled' ? 'true' : null) });
  assert.equal(p.writes.length, 0);
  assert.match(p.shown('#e-head'), /id="e-undo" data-travel="undo" aria-disabled="true"/);
  assert.doesNotMatch(p.shown('#e-head'), /id="e-undo"[^>]* disabled/);
});

test('each tap on Undo undoes exactly one step, and a tap with nothing left to undo sends nothing', async (t) => {
  const p = await open(t);
  await p.click(word(3));
  p.hold();
  await p.click({ travel: 'undo' });
  await p.click({ travel: 'undo' });
  await p.release();
  assert.deepEqual(p.writes.map((w) => w.path.split('/').pop()), ['command', 'undo'], 'one step to undo: one undo, the second tap finds nothing');
});

test('two taps on Undo with two steps to undo send two undos, each on the newest rev', async (t) => {
  const p = await open(t);
  await p.click(word(3));
  await p.click(word(5));
  p.hold();
  await p.click({ travel: 'undo' });
  await p.click({ travel: 'undo' });
  await p.release();
  assert.deepEqual(p.writes.map((w) => [w.path.split('/').pop(), w.body.rev]), [['command', 2], ['command', 3], ['undo', 4], ['undo', 5]]);
});
