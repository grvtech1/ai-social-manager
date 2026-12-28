// App v5 P1C (PR C4): the Edit screen's document model (public/v5/features/edit/doc.model.js). Pure and immutable: the
// lines of his recording with cut words, pause chips (information only), inserts, the All / Cuts / Inserts tabs, and the
// editor command a click on a word (or Shift+click range, or a look button) sends.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDoc, visibleLines, lookCommand, summaryOf, isAiPassEntry } from '../public/v5/features/edit/doc.model.js';
import { rangeCommand, toggleWord } from '../public/v5/features/edit/cut.model.js';
import { PKG, TAKE, TAKE_ID, RULES, WORDS, withPlan, deepFreeze } from './v5-edit-fixture.js';

const doc = buildDoc({ pkg: PKG, take: TAKE, rules: RULES });
const sent = (step) => step && step.commands; // what a press sends (cut.model.js stepOf)
const words = (ranges, cut) => ({ type: 'words.cut', takeId: TAKE_ID, ranges: ranges.map(([firstWord, lastWord]) => ({ firstWord, lastWord })), cut });

test('lines in order: line 1, the false start ("retake"), line 2, line 3; each with its word indices', () => {
  assert.deepEqual(doc.lines.map((l) => [l.kind, l.id, l.words]), [
    ['kept', 'l1', [0, 1, 2, 3, 4, 5, 6]],
    ['retake', null, [7, 8]],
    ['kept', 'l2', [9, 10, 11, 12]],
    ['kept', 'l3', [13, 14, 15, 16, 17]],
  ]);
  assert.equal(doc.takeId, TAKE_ID);
});

test('cut words come from takePlan.wordCuts; kept = inside a kept line and not cut; retake words are neither', () => {
  assert.deepEqual(doc.words.filter((w) => w.cut).map((w) => w.i), [0, 1, 2, 16]);
  assert.deepEqual(doc.words.filter((w) => w.kept).map((w) => w.i), [3, 4, 5, 6, 9, 10, 11, 12, 13, 14, 15, 17]);
  assert.equal(doc.words[7].kept, false);
  assert.equal(doc.words[7].cut, false);
  assert.equal(doc.words[4].text, 'se');
});

test('a pause chip shows between two kept words when the gap is at least rules.long (with what the join saves)', () => {
  assert.deepEqual(doc.pauses, [{ afterWord: 5, seconds: 1.2, saved: 0.9 }]);
  const scaled = buildDoc({ pkg: PKG, take: TAKE, rules: { long: 1.12, keep: 0.42 } });
  assert.deepEqual(scaled.pauses, [{ afterWord: 5, seconds: 1.2, saved: 0.78 }], 'pause scale 1.4 changes the saved time');
  assert.deepEqual(buildDoc({ pkg: PKG, take: TAKE, rules: { long: 1.3, keep: 0.3 } }).pauses, [], 'a shorter gap shows no chip');
});

test('inserts are numbered in order, with their words, look, author, reason and text; an all-cut insert is marked', () => {
  assert.deepEqual(doc.inserts.map((i) => [i.n, i.fromWord, i.toWord, i.look, i.by, i.allCut]), [[1, 9, 12, 'text', 'ai', false], [2, 13, 15, '3d', 'owner', false]]);
  assert.equal(doc.inserts[0].why, 'You name a tool here, so a card names it.');
  assert.equal(doc.inserts[0].text, 'Ye galti');
  assert.equal(doc.words[10].insert, 1);
  assert.equal(doc.words[14].insert, 2);
  assert.equal(doc.words[3].insert, 0);
  const allCut = buildDoc({ pkg: withPlan((p) => ({ ...p, wordCuts: [{ takeId: TAKE_ID, ranges: [{ firstWord: 13, lastWord: 15, from: WORDS[13].start, to: WORDS[15].end }] }] })), take: TAKE, rules: RULES });
  assert.equal(allCut.inserts[1].allCut, true);
});

test('tabs: Cuts = cut ranges + pause chips, Inserts = inserts, All = both; the lines each tab shows', () => {
  assert.deepEqual(doc.counts, { all: 5, cuts: 3, inserts: 2 });
  assert.deepEqual(visibleLines(doc, 'all').map((l) => l.k), [0, 1, 2, 3]);
  assert.deepEqual(visibleLines(doc, 'cuts').map((l) => l.id), ['l1', null, 'l3'], 'lines with cuts or pauses, and left-out text');
  assert.deepEqual(visibleLines(doc, 'inserts').map((l) => l.id), ['l2', 'l3']);
  assert.deepEqual(visibleLines(doc, 'nonsense').map((l) => l.k), [0, 1, 2, 3], 'an unknown tab shows all');
});

test('summaryOf: the same numbers as the AI pass summary (cut ranges + pauses, seconds saved, inserts)', () => {
  assert.deepEqual(summaryOf(doc), { cuts: 3, left: 0, seconds: 2.2, inserts: 2 });
});

test('summaryOf counts a sentence he left out, and the seconds it takes out of the video', () => {
  const dropped = buildDoc({ pkg: withPlan((p) => ({ ...p, lines: p.lines.map((l) => (l.id === 'l2' ? { ...l, status: 'dropped', decision: 'drop' } : l)) })), take: TAKE, rules: RULES });
  const span = WORDS[12].end - WORDS[9].start;
  const got = summaryOf(dropped); // 2.2 is already rounded, so the total may differ by one rounding step
  assert.deepEqual({ ...got, seconds: 0 }, { cuts: 3, left: 1, seconds: 0, inserts: 2 });
  assert.ok(Math.abs(got.seconds - (2.2 + span)) <= 0.1 + 1e-9 && got.seconds > 2.2, `${got.seconds} is about ${2.2 + span}`);
});

test('a left-out sentence (line.decision drop) is shown as dropped; its words are not kept', () => {
  const dropped = buildDoc({ pkg: withPlan((p) => ({ ...p, lines: p.lines.map((l) => (l.id === 'l2' ? { ...l, status: 'dropped', decision: 'drop' } : l)) })), take: TAKE, rules: RULES });
  assert.equal(dropped.lines[2].kind, 'dropped');
  assert.equal(dropped.words[9].kept, false);
  assert.deepEqual(sent(toggleWord(dropped, 10)), [{ type: 'line.decision', lineId: 'l2', decision: null }], 'clicking it puts it back');
});

test('toggleWord: a cut word is kept again, a kept word is cut, a retake word does nothing', () => {
  assert.deepEqual(sent(toggleWord(doc, 16)), [words([[16, 16]], false)]);
  assert.deepEqual(sent(toggleWord(doc, 4)), [words([[4, 4]], true)]);
  assert.equal(toggleWord(doc, 7), null);
  assert.equal(toggleWord(doc, 99), null);
});

test('toggleWord: with the last kept word of a sentence the sentence goes, in one press and with no question', () => {
  const most = buildDoc({ pkg: withPlan((p) => ({ ...p, wordCuts: [{ takeId: TAKE_ID, ranges: [{ firstWord: 0, lastWord: 5, from: WORDS[0].start, to: WORDS[5].end }] }] })), take: TAKE, rules: RULES });
  assert.deepEqual(sent(toggleWord(most, 6)), [{ type: 'line.decision', lineId: 'l1', decision: 'drop' }]);
});

test('rangeCommand: Shift+click gives the words up to it the state the first word has now (he just clicked it), never retake words', () => {
  assert.deepEqual(sent(rangeCommand(doc, 16, 14)), [words([[14, 15]], true)], 'the first word is cut: the range is cut');
  assert.deepEqual(sent(rangeCommand(doc, 4, 0)), [words([[0, 2]], false)], 'the first word is kept: the range is kept');
  assert.deepEqual(sent(rangeCommand(doc, 10, 1)), [words([[1, 2]], false)], 'either direction; the false start is skipped');
  assert.equal(rangeCommand(doc, 3, 4), null, 'already as asked: nothing to send');
  assert.equal(rangeCommand(doc, 7, 8), null, 'only retake words: nothing to do');
});

test('estimated words (time not measured): not cuttable, left out of a range, marked est', () => {
  const take = deepFreeze({ ...TAKE, words: WORDS.map((w, i) => (i === 4 ? { ...w, est: true } : w)) });
  const d = buildDoc({ pkg: PKG, take, rules: RULES });
  assert.equal(d.words[4].est, true);
  assert.equal(d.words[3].est, false);
  assert.equal(toggleWord(d, 4), null);
  assert.deepEqual(sent(rangeCommand(d, 2, 5)), [words([[3, 3], [5, 5]], true)], 'from a cut word: word 4 is left out');
});

test('rangeCommand: whole sentences go as sentences, with the card that stood on nothing but them, all in one step', () => {
  assert.deepEqual(sent(rangeCommand(doc, 0, 6)), [{ type: 'line.decision', lineId: 'l1', decision: 'drop' }]);
  assert.deepEqual(sent(rangeCommand(doc, 0, 12)), [{ type: 'insert.clear', takeId: TAKE_ID, fromWord: 9 }, { type: 'lines.decision', lineIds: ['l1', 'l2'], decision: 'drop' }]);
});

test('lookCommand: a look on a chosen insert changes it (its text kept); No insert clears it', () => {
  assert.deepEqual(lookCommand(doc, { insert: 1 }, '3d'), { command: { type: 'insert.set', takeId: TAKE_ID, fromWord: 9, toWord: 12, look: '3d', text: 'Ye galti' } });
  assert.deepEqual(lookCommand(doc, { insert: 2 }, 'paper'), { command: { type: 'insert.set', takeId: TAKE_ID, fromWord: 13, toWord: 15, look: 'paper' } });
  assert.deepEqual(lookCommand(doc, { insert: 1 }, 'none'), { command: { type: 'insert.clear', takeId: TAKE_ID, fromWord: 9 } });
  assert.equal(lookCommand(doc, { insert: 2 }, '3d'), null, 'the same look again: nothing to send');
});

test('lookCommand on a line with no insert: a new insert over its kept words; too short is refused in words', () => {
  assert.deepEqual(lookCommand(doc, { line: 0 }, 'paper'), { command: { type: 'insert.set', takeId: TAKE_ID, fromWord: 3, toWord: 6, look: 'paper' } });
  assert.equal(lookCommand(doc, { line: 0 }, 'none'), null);
  assert.equal(lookCommand(doc, { line: 1 }, 'text'), null, 'a retake line takes no insert');
  const short = buildDoc({ pkg: withPlan((p) => ({ ...p, wordCuts: [{ takeId: TAKE_ID, ranges: [{ firstWord: 0, lastWord: 5, from: WORDS[0].start, to: WORDS[5].end }] }] })), take: TAKE, rules: RULES });
  assert.match(lookCommand(short, { line: 0 }, 'text').error, /too short/);
});

test('a new text card says the words under it as he corrected them, whole words, no more than a card holds', () => {
  const said = (d, sel) => lookCommand(d, sel, 'text').command.text;
  const heard = [3, 4, 5, 6].map((i) => doc.words[i].text);
  assert.equal(said(doc, { line: 0 }), heard.join(' '), 'the words before it are cut');
  const shown = (words) => ({ ...doc, words: doc.words.map((w, i) => (i in words ? { ...w, shown: words[i] } : w)) });
  assert.equal(said(shown({ 3: 'Kubernetes', 5: '' }), { line: 0 }), `Kubernetes ${heard[1]} ${heard[3]}`);
  const long = said(shown({ 3: 'a'.repeat(60), 4: 'b'.repeat(59), 5: 'c'.repeat(10) }), { line: 0 });
  assert.equal(long, `${'a'.repeat(60)} ${'b'.repeat(59)}`);
  assert.equal(said(doc, { insert: 2 }), [13, 14, 15].map((i) => doc.words[i].text).join(' '), 'a card of another look that has no text yet');
});

test('stale: a saved cut whose times no longer match the words marks the doc stale ("Your words changed")', () => {
  assert.equal(doc.stale, false);
  const moved = buildDoc({ pkg: withPlan((p) => ({ ...p, wordCuts: [{ takeId: TAKE_ID, ranges: [{ firstWord: 0, lastWord: 2, from: 3.3, to: 4.4 }] }] })), take: TAKE, rules: RULES });
  assert.equal(moved.stale, true);
});

test('no plan or no words: an empty doc, never a throw', () => {
  const empty = buildDoc({ pkg: { scenes: [] }, take: null, rules: RULES });
  assert.deepEqual([empty.lines.length, empty.words.length, empty.inserts.length, empty.counts.all], [0, 0, 0, 0]);
});

test('isAiPassEntry: an applied history step the server marked kind "ai-pass" (never read from the reason text)', () => {
  assert.equal(isAiPassEntry({ by: 'ai', kind: 'ai-pass', why: 'anything', applied: true }), true);
  assert.equal(isAiPassEntry({ by: 'ai', kind: 'ai-pass', applied: false }), false, 'undone');
  assert.equal(isAiPassEntry({ by: 'owner', kind: 'ai-undo', why: 'Undo AI edit', applied: true }), false);
  assert.equal(isAiPassEntry({ by: 'ai', why: 'AI first pass: 2 fillers or slips cut.', applied: true }), false, 'an older item with no kind');
});

test('the model never changes its input and returns frozen objects', () => {
  const pkg = deepFreeze(structuredClone(PKG));
  const out = buildDoc({ pkg, take: TAKE, rules: RULES });
  assert.ok(Object.isFrozen(out) && Object.isFrozen(out.lines) && Object.isFrozen(out.words[0]) && Object.isFrozen(out.inserts[0]));
  assert.deepEqual(pkg, PKG);
});
