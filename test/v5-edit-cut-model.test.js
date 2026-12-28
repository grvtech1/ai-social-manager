// Cutting at his pace (public/v5/features/edit/cut.model.js, selection.model.js): any selection is ONE step for the server. Whole sentences go as sentences, the rest
// as words, what stood on nothing but those words goes with them; the same way back. Each step here is also sent to the REAL command function of the server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { rangeCommand, shotsOf, stepOf, toggleWord, wordsIn } from '../public/v5/features/edit/cut.model.js';
import { selectionOf, stepLines, stepRange } from '../public/v5/features/edit/selection.model.js';
import { predictAll } from '../public/v5/features/edit/optimistic.model.js';
import { readable, sendable } from '../public/v5/features/edit/roll.plan.model.js';
import { createRoll } from '../public/v5/features/edit/roll.model.js';
import { PKG, TAKE, TAKE_ID, RULES, WORDS, withPlan } from './v5-edit-fixture.js';
import { baseProject, takeWords } from './edit-diff-helpers.js';
import * as ROLLED from './v5-edit-roll-fixture.js';

const doc = buildDoc({ pkg: PKG, take: TAKE, rules: RULES });
const range = (from, to) => ({ from, to });
const cut = (d, a, b, seen) => selectionOf(d, range(a, b), seen).step;
const types = (step) => step.commands.map((c) => c.type);

// The script video of the server's own tests: 48 words on tk_a, six sentences of eight, two to a point.
const LONG = takeWords(48);
const longDoc = (pkg) => buildDoc({ pkg, take: { id: 'tk_a', words: LONG }, rules: RULES });
const base = longDoc(baseProject().package);
/** The package after the step, as the server saves it: all of it, or it throws and nothing is saved. */
const saved = (pkg, commands) => commands.reduce((p, c) => applyEditorCommand(p, c, { takeWords: LONG, takeLimit: 60 }).project, { package: pkg }).package;
const status = (pkg) => Object.fromEntries(pkg.takePlan.lines.filter((l) => l.takeId === 'tk_a').map((l) => [l.id, l.status]));

test('part of a sentence: one words.cut with the runs that change; words that are out already are left alone', () => {
  const step = cut(doc, 2, 4);
  assert.deepEqual([step.out, step.count], [true, { lines: 0, words: 2 }]);
  assert.deepEqual(step.commands, [{ type: 'words.cut', takeId: TAKE_ID, ranges: [{ firstWord: 3, lastWord: 4 }], cut: true }]);
});

test('a whole sentence goes as a sentence, with no question; so does the last word of one that is cut already', () => {
  assert.deepEqual(cut(base, 8, 15).commands, [{ type: 'line.decision', lineId: 'hook:2', decision: 'drop' }]);
  assert.deepEqual(cut(base, 8, 15).count, { lines: 1, words: 0 });
  assert.deepEqual(toggleWord(doc, 4).commands, [{ type: 'words.cut', takeId: TAKE_ID, ranges: [{ firstWord: 4, lastWord: 4 }], cut: true }]);
  const oneLeft = buildDoc({ pkg: withPlan((p) => ({ ...p, wordCuts: [{ takeId: TAKE_ID, ranges: [{ firstWord: 0, lastWord: 5, from: WORDS[0].start, to: WORDS[5].end }] }] })), take: TAKE, rules: RULES });
  assert.deepEqual(toggleWord(oneLeft, 6).commands, [{ type: 'line.decision', lineId: 'l1', decision: 'drop' }], 'one press, no question');
});

test('six sentences and three words over the borders of points: one request, and the server saves all of it', () => {
  const step = cut(base, 5, 34);
  assert.deepEqual(step.count, { lines: 3, words: 6 });
  assert.deepEqual(types(step), ['words.cut', 'lines.decision']);
  assert.deepEqual(step.commands[0].ranges, [{ firstWord: 5, lastWord: 7 }, { firstWord: 32, lastWord: 34 }]);
  assert.deepEqual(step.commands[1].lineIds, ['hook:2', 's2:1', 's2:2']);
  const after = saved(baseProject().package, cut(base, 5, 23).commands);
  assert.deepEqual(status(after), { 'hook:1': 'kept', 'hook:2': 'dropped', 's2:1': 'dropped', 's2:2': 'kept', 's3:1': 'kept', 's3:2': 'kept' });
  assert.deepEqual(after.takePlan.wordCuts[0].ranges.map((r) => [r.firstWord, r.lastWord]), [[5, 7]]);
});

test('already cut words among them: they stay as they are, and a sentence whose last words go now goes whole', () => {
  const some = longDoc(saved(baseProject().package, [{ type: 'words.cut', takeId: 'tk_a', ranges: [{ firstWord: 8, lastWord: 10 }], cut: true }]));
  assert.deepEqual(cut(some, 11, 15).commands, [{ type: 'line.decision', lineId: 'hook:2', decision: 'drop' }]);
  assert.deepEqual(cut(some, 9, 12).commands[0].ranges, [{ firstWord: 11, lastWord: 12 }]);
});

test('a sentence that is not on the page is never part of what he chose', () => {
  const seen = (l) => l.id !== 's2:1';
  const step = cut(base, 8, 31, seen);
  assert.deepEqual(step.commands, [{ type: 'lines.decision', lineIds: ['hook:2', 's2:2'], decision: 'drop' }]);
  assert.equal(selectionOf(base, range(8, 31), seen).words.includes(16), false);
});

test('a word whose time was not measured goes with its sentence, and never on its own', () => {
  const est = buildDoc({ pkg: baseProject().package, take: { id: 'tk_a', words: LONG.map((w, i) => (i === 15 ? { ...w, est: true } : w)) }, rules: RULES });
  assert.equal(toggleWord(est, 15), null);
  assert.deepEqual(cut(est, 8, 14).commands, [{ type: 'line.decision', lineId: 'hook:2', decision: 'drop' }], 'nothing he can hear would be left of it');
  assert.equal(cut(est, 8, 13).commands[0].type, 'words.cut');
});

test('the false start is in no sentence: nothing to cut there', () => {
  assert.deepEqual(wordsIn(doc, range(6, 9)), [6, 9]);
  assert.deepEqual([selectionOf(doc, range(7, 8)).step, selectionOf(doc, range(7, 8)).line, toggleWord(doc, 7)], [null, null, null]);
});

test('a clip or a card that stood on nothing but these words goes in the same step, and the step names what of his goes', () => {
  const step = cut(doc, 9, 17);
  assert.deepEqual(types(step), ['insert.clear', 'insert.clear', 'lines.decision']);
  assert.deepEqual(step.with.inserts.map((x) => x.n), [1, 2]);
  const part = cut(doc, 13, 15);
  assert.deepEqual(part.commands, [{ type: 'insert.clear', takeId: TAKE_ID, fromWord: 13 }, { type: 'words.cut', takeId: TAKE_ID, ranges: [{ firstWord: 13, lastWord: 15 }], cut: true }]);
  assert.deepEqual(cut(doc, 13, 14).with.inserts, [], 'a word under it is left: it stays');
  const card = { type: 'insert.set', takeId: 'tk_a', fromWord: 16, toWord: 19, look: 'text', text: 'Card' };
  const carded = saved(baseProject().package, [card]);
  const after = saved(carded, cut(longDoc(carded), 16, 23).commands);
  assert.equal(after.editSettings.inserts, undefined, 'the server takes both or none');
  assert.equal(status(after)['s2:1'], 'dropped');
});

test('an effect that loses its last word is named; the server keeps it for the words, so it comes back with them', () => {
  const set = saved(baseProject().package, [{ type: 'effect.set', effect: 'zoom', takeId: 'tk_a', firstWord: 9, lastWord: 11 }]);
  const step = cut(longDoc(set), 8, 15);
  assert.equal(step.with.effects.length, 1);
  assert.deepEqual(types(step), ['line.decision'], 'nothing is sent for it');
  const gone = saved(set, step.commands);
  assert.equal(gone.editSettings.effects.length, 1);
  assert.equal(cut(longDoc(set), 9, 10).with.effects.length, 0);
});

test('chosen words that are out already: the same press puts them back, sentences and words in one step', () => {
  const pkg = saved(baseProject().package, cut(base, 5, 15).commands);
  const step = cut(longDoc(pkg), 5, 15);
  assert.deepEqual([step.out, step.count], [false, { lines: 1, words: 3 }]);
  assert.deepEqual(step.commands, [{ type: 'words.cut', takeId: 'tk_a', ranges: [{ firstWord: 5, lastWord: 7 }], cut: false }, { type: 'line.decision', lineId: 'hook:2', decision: null }]);
  const back = saved(pkg, step.commands);
  assert.equal(status(back)['hook:2'], 'kept');
  assert.equal(back.takePlan.wordCuts, undefined);
  assert.equal(cut(longDoc(pkg), 4, 15).out, true, 'one word among them is still in the video: the press cuts');
});

test('a sentence put back brings the chosen words that were cut before it went', () => {
  const first = saved(baseProject().package, [{ type: 'words.cut', takeId: 'tk_a', ranges: [{ firstWord: 8, lastWord: 9 }], cut: true }]);
  const pkg = saved(first, [{ type: 'line.decision', lineId: 'hook:2', decision: 'drop' }]);
  const all = cut(longDoc(pkg), 8, 15);
  assert.deepEqual(all.count, { lines: 1, words: 0 }, 'the bar speaks of the sentence');
  assert.equal(longDoc(saved(pkg, all.commands)).words.slice(8, 16).every((w) => w.kept), true);
  assert.deepEqual(toggleWord(longDoc(pkg), 12).commands, [{ type: 'line.decision', lineId: 'hook:2', decision: null }], 'a click on one word: the sentence as it was');
});

test('Shift+click: everything between becomes what the first word is now, whole sentences too', () => {
  const start = longDoc(saved(baseProject().package, toggleWord(base, 6).commands));
  assert.deepEqual(rangeCommand(start, 6, 17).count, { lines: 1, words: 3 });
  assert.equal(rangeCommand(start, 6, 17).out, true);
  const gone = longDoc(saved(baseProject().package, cut(base, 6, 17).commands));
  assert.equal(rangeCommand(gone, 4, 17).out, false, 'the first word is in the video: the rest comes back');
  assert.equal(rangeCommand(base, 4, 9), null, 'nothing to put back');
  assert.equal(rangeCommand(base, 99, 3), null);
});

test('words of two takes: one step, each take in its own numbers', () => {
  const roll = createRoll({ pkg: ROLLED.PKG, takes: ROLLED.TAKES, roll: ROLLED.ROLL });
  const rolled = buildDoc({ pkg: readable(ROLLED.PKG, roll), take: roll.take, rules: RULES });
  const kept = rolled.lines.filter((l) => l.kind === 'kept');
  const step = cut(rolled, kept[0].words.at(-1), kept[2].words[0]);
  assert.deepEqual(step.count, { lines: 1, words: 2 });
  assert.deepEqual(step.commands.flatMap((c) => sendable(c, roll, ROLLED.PKG)), [
    { type: 'words.cut', takeId: 'ta', ranges: [{ firstWord: 2, lastWord: 2 }, { firstWord: 10, lastWord: 10 }], cut: true },
    { type: 'line.decision', lineId: 'p1:0', decision: 'drop' },
  ]);
});

test('the bar stands under the sentence where he let go, whichever way he went', () => {
  assert.equal(selectionOf(base, range(3, 20)).line, base.words[20].line);
  assert.equal(selectionOf(base, range(20, 3)).line, base.words[3].line);
});

test('Shift+Left and Right go word by word over what cannot be chosen; Shift+Down and Up go sentence by sentence and give one back the same way', () => {
  assert.deepEqual(stepRange(doc, range(3, 6), 1), range(3, 9));
  assert.deepEqual(stepRange(base, range(3, 7), 1, (l) => l.id !== 'hook:2'), range(3, 16));
  const one = stepLines(base, null, 1, 1);
  assert.deepEqual(one, range(8, 15), 'the sentence he is at');
  const two = stepLines(base, one, 1, 1);
  assert.deepEqual(two, range(8, 23));
  assert.deepEqual(cut(base, two.from, two.to).count, { lines: 2, words: 0 });
  const again = stepLines(base, two, -1, 1);
  assert.deepEqual(cut(base, again.from, again.to).count, { lines: 1, words: 0 }, 'one given back');
  const above = stepLines(base, again, -1, 1);
  assert.deepEqual(cut(base, above.from, above.to).count, { lines: 2, words: 0 }, 'then the one above');
  assert.equal(selectionOf(base, above).line, 0);
  assert.deepEqual(stepLines(base, range(10, 12), 1, 1), range(10, 15), 'from the middle of a sentence: to its end first');
  assert.deepEqual(stepLines(base, range(40, 47), 1, 5), range(40, 47), 'at the end it stays');
  assert.equal(stepLines(base, null, 1, null), null);
});

test('a whole step is predicted, or nothing of it: the screen never shows half a change', () => {
  const step = cut(base, 5, 23);
  const shown = predictAll(base, step.commands);
  assert.deepEqual(shown, longDoc(saved(baseProject().package, step.commands)), 'as the server will answer');
  const bad = [step.commands[0], { type: 'lines.decision', lineIds: ['hook:2', 'nobody'], decision: 'drop' }];
  assert.equal(predictAll(base, bad), base);
  const carded = longDoc(saved(baseProject().package, [{ type: 'insert.set', takeId: 'tk_a', fromWord: 16, toWord: 19, look: 'text', text: 'Card' }]));
  assert.equal(predictAll(carded, cut(carded, 16, 23).commands), carded, 'a clip that comes off waits for the server');
});

test('every selection of the made-up video: what the page sends the server takes, and it changes exactly the words he chose', () => {
  for (let a = 0; a < 48; a += 1) {
    for (let b = a; b < 48; b += 1) {
      const step = cut(base, a, b);
      const full = ['hook', 's2', 's3'].some((point) => base.lines.filter((l) => l.id.startsWith(`${point}:`)).every((l) => step.commands.some((c) => (c.lineIds ?? [c.lineId]).includes(l.id))));
      if (full) continue; // the only sentences of a point of a script: its own rule
      const after = longDoc(saved(baseProject().package, step.commands));
      const out = after.words.filter((w) => !w.kept).map((w) => w.i);
      assert.deepEqual(out, Array.from({ length: b - a + 1 }, (_, k) => a + k), `words ${a} to ${b}`);
    }
  }
});

test('stepOf keeps nothing it was given and changes nothing', () => {
  const chosen = Object.freeze([3, 4]);
  assert.deepEqual(stepOf(doc, chosen, true).changed, [3, 4]);
  assert.equal(stepOf(doc, chosen, false), null);
});

test('a web page on a point of a recording goes with the last sentence of that point, and only then; a script video keeps its points', () => {
  const plain = baseProject().package;
  const point = plain.scenes.find((s) => s.id === 's2');
  const pkg = { ...plain, generation: { ...plain.generation, provider: 'recording' }, scenes: plain.scenes.map((s) => (s === point ? { ...s, broll: { kind: 'page', assetId: 'ast_page' } } : s)) };
  const d = longDoc(pkg);
  assert.deepEqual(shotsOf(d, pkg, cut(d, 16, 23)), [], 'its other sentence still stands under it');
  assert.deepEqual(shotsOf(d, pkg, cut(d, 16, 31)), ['page']);
  assert.deepEqual(shotsOf(d, plain, cut(d, 16, 31)), [], 'nothing shows on it');
  const half = predictAll(d, cut(d, 16, 23).commands);
  assert.deepEqual(shotsOf(half, pkg, cut(half, 24, 31)), ['page'], 'one after the other: asked at the last one');
  assert.deepEqual(shotsOf(base, pkg, cut(base, 16, 31)), []);
  const showing = (broll) => ({ ...pkg, scenes: pkg.scenes.map((s) => (s.id === 's2' ? { ...s, broll } : s)) });
  assert.deepEqual(shotsOf(d, showing({ kind: 'motion', motion: { type: 'counter' } }), cut(d, 16, 31)), ['motion'], 'a moving card has no file');
  assert.deepEqual(shotsOf(d, showing({ kind: 'stock' }), cut(d, 16, 31)), [], 'a clip that was not chosen yet does not show');
});
