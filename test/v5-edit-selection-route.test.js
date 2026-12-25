// UI3 step 8 S4: on the REAL Edit route (stand-in page, real command function): a selection (Shift+Arrow) shows a bar at its last word; "Cut 3 words" sends ONE command, so one
// Undo takes all three back; Esc and Clear put the selection away; the dock of the chosen sentence is in the transcript; the fold-out stays open through a cut; the head has no
// second Play button.
import test from 'node:test';
import assert from 'node:assert/strict';
import { open } from './v5-edit-route-kit.js';

const word = (i) => ({ w: String(i) });
const cutsShown = (markup) => [...markup.matchAll(/data-w="(\d+)"[^>]*aria-pressed="true"/g)].map((m) => Number(m[1]));
const kinds = (p) => p.writes.map((w) => w.path.split('/').pop());

test('Shift+Arrow selects words one by one; the bar says "Cut 3 words"; the press sends one command with all three; one Undo brings them all back', async (t) => {
  const p = await open(t);
  await p.key('ArrowRight', { shift: true, word: 3 });
  assert.match(p.shown('#e-doc'), /class="esel"[\s\S]*Cut 2 words/);
  assert.match(p.shown('#e-doc'), /class="w sel"[^>]*data-w="3"/);
  await p.key('ArrowRight', { shift: true, word: 3 });
  assert.match(p.shown('#e-doc'), /Cut 3 words/);
  await p.click({ sel: 'apply' });
  assert.deepEqual(kinds(p), ['command'], 'one command for the whole selection');
  assert.deepEqual(p.writes[0].body.command.ranges, [{ firstWord: 3, lastWord: 5 }]);
  assert.equal(p.writes[0].body.command.cut, true);
  assert.deepEqual(cutsShown(p.shown('#e-doc')), [3, 4, 5]);
  assert.doesNotMatch(p.shown('#e-doc'), /class="esel"/, 'the bar is gone');
  await p.ctrlZ();
  assert.deepEqual(kinds(p), ['command', 'undo']);
  assert.deepEqual(cutsShown(p.shown('#e-doc')), [], 'one Undo for all three');
});

test('Escape and Clear put the selection away and send nothing', async (t) => {
  const p = await open(t);
  await p.key('ArrowRight', { shift: true, word: 3 });
  assert.match(p.shown('#e-doc'), /class="esel"/);
  await p.key('Escape');
  assert.doesNotMatch(p.shown('#e-doc'), /class="esel"|class="w sel"/);
  await p.key('ArrowRight', { shift: true, word: 3 });
  await p.click({ sel: 'clear' });
  assert.doesNotMatch(p.shown('#e-doc'), /class="esel"/);
  assert.deepEqual(kinds(p), []);
});

test('a plain click on a word still toggles it, and puts a selection away', async (t) => {
  const p = await open(t);
  await p.key('ArrowRight', { shift: true, word: 3 });
  await p.click(word(8));
  assert.doesNotMatch(p.shown('#e-doc'), /class="esel"/);
  assert.deepEqual(cutsShown(p.shown('#e-doc')), [8]);
  assert.deepEqual(kinds(p), ['command']);
});

test('no dock on arrival: the tools of a sentence open only when he chooses that sentence, under it: speed, the looks, the sentence tools; none on the right', async (t) => {
  const p = await open(t);
  assert.doesNotMatch(p.shown('#e-doc'), /class="edock"/, 'nothing chosen by him yet');
  await p.click({ goline: '0' });
  const doc = p.shown('#e-doc');
  assert.match(doc, /class="edock"/);
  assert.match(doc, /data-speed="1.2"/);
  assert.match(doc, /data-look="none" aria-pressed="true"/);
  assert.match(doc, /id="e-line-actions"/, 'the slot of the sentence tools');
  assert.equal(p.shown('#e-ins'), '', 'no insert panel');
  assert.doesNotMatch(doc, /Close preview/, 'nothing to close');
});

test('the dock closes with its Close button, with Escape, and with a second press on the same sentence; the arrow keys do not open it', async (t) => {
  const p = await open(t);
  await p.key('ArrowDown');
  assert.doesNotMatch(p.shown('#e-doc'), /class="edock"/, 'moving between sentences opens nothing');
  await p.click({ goline: '1' });
  assert.match(p.shown('#e-doc'), /class="edock"/);
  await p.click({ dock: 'close' });
  assert.doesNotMatch(p.shown('#e-doc'), /class="edock"/);
  await p.click({ goline: '1' });
  await p.key('Escape');
  assert.doesNotMatch(p.shown('#e-doc'), /class="edock"/);
  await p.click({ goline: '1' });
  await p.click({ goline: '1' });
  assert.doesNotMatch(p.shown('#e-doc'), /class="edock"/, 'the same sentence again');
  await p.click({ goline: '1' });
  await p.key('ArrowDown');
  assert.match(p.shown('#e-doc'), /class="edock"/, 'open stays open when he moves to the next sentence');
  assert.deepEqual(kinds(p), [], 'nothing was sent');
});

test('the head has Undo, Redo and Next; no second Play button', async (t) => {
  const p = await open(t);
  const head = p.shown('#e-head');
  assert.doesNotMatch(head, /id="e-play"/);
  assert.match(head, /id="e-undo"/);
  assert.match(head, /id="e-next"/);
});

test('"Captions and sound" stays open through a cut once he opened it, and stays closed when he did not', async (t) => {
  const p = await open(t);
  assert.doesNotMatch(p.shown('#e-fold'), /<details class="efold" open/);
  await p.click(word(3));
  assert.doesNotMatch(p.shown('#e-fold'), /<details class="efold" open/);
  await p.toggleFold(true);
  await p.click(word(5));
  assert.match(p.shown('#e-fold'), /<details class="efold" open/);
  await p.toggleFold(false);
  await p.click(word(7));
  assert.doesNotMatch(p.shown('#e-fold'), /<details class="efold" open/);
});
