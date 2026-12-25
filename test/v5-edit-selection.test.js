// UI3 step 8 S4 item 7: a drag over words (or Shift+Arrow) selects them; a small bar at the last selected word says "Cut 5 words" and one press sends ONE command for all of
// them, so one Undo takes it all back. Shift+click still works. Pure parts here: which words, what the bar says, the command, the keyboard step, and the drag glue (with a fake
// page: the browser file covers the real mouse).
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { selectionOf, selectionCommand, stepRange } from '../public/v5/features/edit/selection.model.js';
import { selectionBarView } from '../public/v5/features/edit/selection.view.js';
import { createPointerSelect } from '../public/v5/features/edit/pointer-select.js';
import { PKG, TAKE, RULES } from './v5-edit-fixture.js';

const doc = buildDoc({ pkg: PKG, take: TAKE, rules: RULES });
const range = (from, to) => ({ from, to });
const noStyle = (out) => assert.doesNotMatch(out, /\sstyle\s*=/);

test('selectionOf: the words of the kept sentences between two words, either way round; estimated words and the false start are left out; the mode and the count', () => {
  const s = selectionOf(doc, range(3, 5));
  assert.deepEqual(s.words, [3, 4, 5]);
  assert.equal(s.mode, 'cut');
  assert.equal(s.count, 3);
  assert.deepEqual(selectionOf(doc, range(5, 3)).words, [3, 4, 5]);
  assert.deepEqual(selectionOf(doc, range(5, 10)).words.filter((i) => i === 7 || i === 8), [], 'the false start (words 7 and 8) is not selectable');
  const cutOnes = selectionOf(doc, range(0, 2));
  assert.equal(cutOnes.mode, 'keep', 'every word is cut already: the bar offers to keep them');
  assert.equal(cutOnes.count, 3);
  assert.equal(selectionOf(doc, range(3, 5), 0).line, doc.words[5].line, 'the bar sits at the sentence of the last word');
  assert.equal(selectionOf(doc, range(7, 8)).mode, null, 'nothing selectable: no bar');
});

test('selectionOf counts only the words a press would change: a mix of cut and kept words offers to cut the kept ones', () => {
  const s = selectionOf(doc, range(2, 4));
  assert.equal(s.mode, 'cut');
  assert.equal(s.count, 2);
  assert.deepEqual(s.words, [2, 3, 4]);
});

test('selectionCommand: ONE words.cut with the runs of words it changes; keep sends cut false for the cut words only', () => {
  assert.deepEqual(selectionCommand(doc, range(3, 5)), { command: { type: 'words.cut', takeId: doc.takeId, ranges: [{ firstWord: 3, lastWord: 5 }], cut: true } });
  const mixed = selectionCommand(doc, range(2, 4));
  assert.equal(mixed.command.cut, true);
  assert.deepEqual(mixed.command.ranges, [{ firstWord: 3, lastWord: 4 }]);
  const keep = selectionCommand(doc, range(0, 2));
  assert.equal(keep.command.cut, false);
  assert.deepEqual(keep.command.ranges, [{ firstWord: 0, lastWord: 2 }]);
  assert.equal(selectionCommand(doc, range(7, 8)), null);
});

test('selectionCommand: cutting every word of a sentence offers to leave it out; a selection that would empty two sentences says so', () => {
  const oneSentence = selectionCommand(doc, range(3, 6));
  assert.ok(oneSentence.offer || oneSentence.command, 'a sentence is not emptied by words 3 to 6 (words 0 to 2 are cut: so it is)');
  const whole = selectionCommand(doc, range(9, 12));
  assert.equal(whole.offer?.command.type, 'line.decision');
  assert.equal(whole.offer?.command.decision, 'drop');
  const two = selectionCommand(doc, range(9, 17));
  assert.ok(two.error, 'two whole sentences: leave them out one by one');
});

test('stepRange: Shift+Arrow moves the far end by one selectable word, skipping words that cannot be cut; it never leaves the transcript', () => {
  assert.deepEqual(stepRange(doc, range(3, 3), 1), range(3, 4));
  assert.deepEqual(stepRange(doc, range(3, 4), -1), range(3, 3));
  assert.deepEqual(stepRange(doc, range(3, 6), 1), range(3, 9), 'over the false start to the next sentence');
  assert.deepEqual(stepRange(doc, range(3, 3), -1), range(3, 2));
  assert.deepEqual(stepRange(doc, range(17, 17), 1), range(17, 17), 'at the end it stays');
});

test('selectionBarView: "Cut 5 words" (or "Keep 3 words", "Cut 1 word") and a way to clear it; a group the screen reader names; no style', () => {
  const cut = String(selectionBarView(selectionOf(doc, range(3, 5))));
  assert.match(cut, /^<div class="esel" role="group"/);
  assert.match(cut, /data-sel="apply"[^>]*>[\s\S]*Cut 3 words/);
  assert.match(cut, /data-sel="clear"/);
  assert.match(String(selectionBarView(selectionOf(doc, range(0, 2)))), /Keep 3 words/);
  assert.match(String(selectionBarView(selectionOf(doc, range(4, 4)))), /Cut 1 word</);
  assert.equal(String(selectionBarView(selectionOf(doc, range(7, 8)))), '');
  noStyle(cut);
});

// ---- the drag glue, with a fake page ----
function fakeRoot() {
  const listeners = [];
  return { listeners, addEventListener: (type, fn) => listeners.push({ type, fn }), removeEventListener() {}, emit: (type, ev) => listeners.filter((l) => l.type === type).forEach((l) => l.fn(ev)) };
}
const at = (i) => ({ x: i * 10, y: 0 });
function wordAt(x) { return x < 0 ? null : Math.round(x / 10); }
const press = (target, i, extra = {}) => ({ target, pointerId: 1, button: 0, buttons: 1, clientX: at(i).x, clientY: 0, shiftKey: false, preventDefault() {}, ...extra });

test('drag: pressing on a word and moving over others selects them (a range, shown while it moves); releasing keeps it; a press and release on one word is a plain click', () => {
  const root = fakeRoot();
  const seen = [];
  const done = [];
  createPointerSelect({ root, wordAt, wordOf: (t) => t.word ?? null, onMove: (r) => seen.push(r), onDone: (r) => done.push(r), signal: new AbortController().signal });
  const target = { word: 3 };
  root.emit('pointerdown', press(target, 3));
  root.emit('pointermove', press(target, 4));
  root.emit('pointermove', press(target, 6));
  root.emit('pointerup', press(target, 6));
  assert.deepEqual(seen.at(-1), range(3, 6));
  assert.deepEqual(done, [range(3, 6)]);
  root.emit('click', { target, preventDefault() { seen.push('clicked'); }, stopPropagation() {} });
  assert.equal(seen.at(-1), 'clicked', 'the click that ends a drag is swallowed');
  root.emit('pointerdown', press({ word: 5 }, 5));
  root.emit('pointerup', press({ word: 5 }, 5));
  assert.equal(done.length, 1, 'no drag: no selection (the click toggles the word as before)');
});

test('drag: a press that does not start on a word, a second button, or Shift (Shift+click has its own way) starts nothing; the glue can be cancelled', () => {
  const root = fakeRoot();
  const done = [];
  createPointerSelect({ root, wordAt, wordOf: (t) => t.word ?? null, onMove() {}, onDone: (r) => done.push(r), signal: new AbortController().signal });
  root.emit('pointerdown', press({}, 3));
  root.emit('pointermove', press({}, 6));
  root.emit('pointerup', press({}, 6));
  root.emit('pointerdown', press({ word: 3 }, 3, { button: 2 }));
  root.emit('pointermove', press({}, 6));
  root.emit('pointerup', press({}, 6));
  root.emit('pointerdown', press({ word: 3 }, 3, { shiftKey: true }));
  root.emit('pointermove', press({}, 6));
  root.emit('pointerup', press({}, 6));
  assert.deepEqual(done, []);
});

test('drag: when no click follows the drag (the browser sends none), the NEXT press (the bar button) is not swallowed', () => {
  const root = fakeRoot();
  createPointerSelect({ root, wordAt, wordOf: (t) => t.word ?? null, onMove() {}, onDone() {}, signal: new AbortController().signal });
  root.emit('pointerdown', press({ word: 3 }, 3));
  root.emit('pointermove', press({ word: 6 }, 6));
  root.emit('pointerup', press({ word: 6 }, 6));
  // no click for the drag; then he presses the bar button
  const seen = [];
  root.emit('pointerdown', press({}, 0));
  root.emit('pointerup', press({}, 0));
  root.emit('click', { target: {}, preventDefault() { seen.push('swallowed'); }, stopPropagation() {} });
  assert.deepEqual(seen, [], 'a click of a new press reaches the button');
});

test('drag: released outside the page (no pointerup reaches it), the next move without the button ends the drag and keeps the range; it does not keep growing', () => {
  const root = fakeRoot();
  const seen = [];
  const done = [];
  createPointerSelect({ root, wordAt, wordOf: (t) => t.word ?? null, onMove: (r) => seen.push(r), onDone: (r) => done.push(r), signal: new AbortController().signal });
  root.emit('pointerdown', press({ word: 3 }, 3));
  root.emit('pointermove', press({ word: 5 }, 5));
  root.emit('pointermove', press({ word: 8 }, 8, { buttons: 0 })); // the button was let go off the page
  assert.deepEqual(done, [range(3, 5)], 'the range he had is kept');
  root.emit('pointermove', press({ word: 9 }, 9, { buttons: 0 }));
  assert.equal(seen.at(-1).to, 5, 'moving on without the button selects nothing more');
  assert.equal(done.length, 1);
});

test('drag: a keyboard click (Enter or Space on a word, detail 0) right after a drag is not swallowed', () => {
  const root = fakeRoot();
  createPointerSelect({ root, wordAt, wordOf: (t) => t.word ?? null, onMove() {}, onDone() {}, signal: new AbortController().signal });
  root.emit('pointerdown', press({ word: 3 }, 3));
  root.emit('pointermove', press({ word: 6 }, 6));
  root.emit('pointerup', press({ word: 6 }, 6)); // no mouse click came (it ended off the words)
  const seen = [];
  root.emit('click', { target: {}, detail: 0, preventDefault() { seen.push('swallowed'); }, stopPropagation() {} });
  assert.deepEqual(seen, [], 'Enter on a word still cuts it');
});
