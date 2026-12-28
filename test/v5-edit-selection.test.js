// UI3 step 8 S4 item 7: a drag over words (or Shift+Arrow) selects them; a small bar at the last selected word says "Cut 1 sentence and 3 words" and one press sends ONE step for
// all of them, so one Undo takes it all back. Shift+click still works. Pure parts here: which words, what the bar says, the keyboard step, and the drag glue (with a fake
// page: the browser file covers the real mouse).
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { selectionOf, stepRange } from '../public/v5/features/edit/selection.model.js';
import { alongText, alongView, saidView, selectionBarView, stepName } from '../public/v5/features/edit/selection.view.js';
import { createPointerSelect } from '../public/v5/features/edit/pointer-select.js';
import { PKG, TAKE, RULES } from './v5-edit-fixture.js';

const doc = buildDoc({ pkg: PKG, take: TAKE, rules: RULES });
const range = (from, to) => ({ from, to });
const noStyle = (out) => assert.doesNotMatch(out, /\sstyle\s*=/);

test('selectionOf: the words between two words, either way round; the false start is left out; what a press does and how many go', () => {
  const s = selectionOf(doc, range(3, 5));
  assert.deepEqual(s.words, [3, 4, 5]);
  assert.equal(s.step.out, true);
  assert.deepEqual(s.step.count, { lines: 0, words: 3 });
  assert.deepEqual(selectionOf(doc, range(5, 3)).words, [3, 4, 5]);
  assert.deepEqual(selectionOf(doc, range(5, 10)).words.filter((i) => i === 7 || i === 8), [], 'the false start (words 7 and 8) is not selectable');
  const cutOnes = selectionOf(doc, range(0, 2));
  assert.equal(cutOnes.step.out, false, 'every word is cut already: the bar offers to put them back');
  assert.deepEqual(cutOnes.step.count, { lines: 0, words: 3 });
  assert.equal(selectionOf(doc, range(3, 5)).line, doc.words[5].line, 'the bar sits at the sentence of the last word');
  assert.equal(selectionOf(doc, range(7, 8)).step, null, 'nothing selectable: no bar');
});

test('selectionOf counts only the words a press would change: a mix of cut and kept words offers to cut the kept ones', () => {
  const s = selectionOf(doc, range(2, 4));
  assert.equal(s.step.out, true);
  assert.deepEqual(s.step.count, { lines: 0, words: 2 });
  assert.deepEqual(s.step.changed, [3, 4]);
  assert.deepEqual(s.words, [2, 3, 4]);
});

test('the bar names what goes: whole sentences as sentences (words 0 to 2 are cut, so 3 to 6 is the rest of one), the other words beside them', () => {
  const name = (from, to) => stepName(selectionOf(doc, range(from, to)).step);
  assert.equal(name(3, 6), 'Cut 1 sentence');
  assert.equal(name(9, 17), 'Cut 2 sentences');
  assert.equal(name(9, 14), 'Cut 1 sentence and 2 words');
  assert.equal(name(4, 5), 'Cut 2 words');
  assert.equal(name(16, 16), 'Put back 1 word');
});

test('stepRange: Shift+Arrow moves the far end by one selectable word, skipping words that cannot be cut; it never leaves the transcript', () => {
  assert.deepEqual(stepRange(doc, range(3, 3), 1), range(3, 4));
  assert.deepEqual(stepRange(doc, range(3, 4), -1), range(3, 3));
  assert.deepEqual(stepRange(doc, range(3, 6), 1), range(3, 9), 'over the false start to the next sentence');
  assert.deepEqual(stepRange(doc, range(3, 3), -1), range(3, 2));
  assert.deepEqual(stepRange(doc, range(17, 17), 1), range(17, 17), 'at the end it stays');
});

test('selectionBarView: "Cut 5 words" (or "Put back 3 words", "Cut 1 word") and a way to clear it; a group the screen reader names; no style', () => {
  const cut = String(selectionBarView(selectionOf(doc, range(3, 5))));
  assert.match(cut, /^<div class="esel" role="group"/);
  assert.match(cut, /data-sel="apply"[^>]*>[\s\S]*Cut 3 words/);
  assert.match(cut, /data-sel="clear"/);
  assert.match(String(selectionBarView(selectionOf(doc, range(0, 2)))), /Put back 3 words/);
  assert.match(String(selectionBarView(selectionOf(doc, range(4, 4)))), /Cut 1 word</);
  assert.equal(String(selectionBarView(selectionOf(doc, range(7, 8)))), '');
  noStyle(cut);
});

test('the one question names what he made that would go along: his file, his card, an effect, a caption he wrote; never a card of the app', () => {
  const step = (more) => ({ out: true, count: { lines: 1, words: 0 }, with: { inserts: [], effects: [], lines: [], ...more } });
  const file = { by: 'owner', look: 'file', fromWord: 3 };
  assert.equal(alongText(step({})), '');
  assert.equal(alongText(step({ inserts: [{ by: 'ai', look: 'text', text: 'Ye galti', fromWord: 9 }] })), '', 'the app put it there, the app takes it out');
  assert.equal(alongText(step({ inserts: [file] }), { files: { 3: { name: 'holiday.jpg' } } }), 'your file "holiday.jpg"');
  assert.equal(alongText(step({ inserts: [{ by: 'owner', look: 'text', text: 'one two three four five six seven', fromWord: 9 }] })), 'your card "one two three four five six…"');
  assert.equal(alongText(step({ effects: [{ effect: 'zoom' }], lines: [{ k: 4 }] }), { captionOf: (k) => (k === 4 ? 'Gemini 4.5' : '') }), 'your effect "Zoom in" and the caption you wrote: "Gemini 4.5"');
  const five = { inserts: Array.from({ length: 5 }, (_, i) => ({ ...file, fromWord: i })) };
  assert.equal(alongText(step(five), { files: Object.fromEntries([0, 1, 2, 3, 4].map((i) => [i, { name: `${i}.jpg` }])) }), 'your file "0.jpg", your file "1.jpg", your file "2.jpg", and 2 more');
  assert.equal(alongText({ ...step({ inserts: [file] }), out: false }), '', 'putting back takes nothing along');
  const asked = String(alongView({ step: step({}), things: 'your file "a.jpg"' }));
  assert.match(asked, /role="alert"[\s\S]*This also takes out your file &quot;a\.jpg&quot;\.[\s\S]*data-offer="drop">Cut 1 sentence<[\s\S]*data-offer="cancel">Keep it</);
  noStyle(asked);
});

test('why something could not be done is an alert with the way on beside it: again, or the script of this video', () => {
  assert.match(String(saidView({ text: 'This is the last sentence of your video.' })), /^<div class="esaid" role="alert"><p class="say bad">This is the last sentence of your video\.<\/p><\/div>$/);
  assert.match(String(saidView({ text: 'x', act: 'retry' })), /<button type="button" class="btn sm" data-retry>Retry<\/button>/);
  assert.match(String(saidView({ text: 'x', act: 'script' }, 'cnt 1')), /<a class="btn sm" href="#\/script\/cnt%201">Open Script<\/a>/);
  assert.match(String(saidView({ text: '<b>' })), /&lt;b&gt;/);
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
