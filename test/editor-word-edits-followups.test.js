// P1C PR C3: follow-ups from the C2 review. One time tolerance for "the same word times" everywhere; the AI cannot clear
// an insert he made; the carry note names only what was removed (and says when a take is gone); the zero-length message
// when keeping words gives keep advice.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyEditorCommand, createEditProject } from '../src/content/edit-project.js';
import { SAME_TIME, fitsWords } from '../src/content/edit-words.js';
import { clearInsert } from '../src/content/edit-inserts.js';
import { carryWordEdits } from '../src/content/word-edits-carry.js';
import { withWordCuts } from '../src/edit/word-cuts.js';
import { cleanCardText } from '../src/content/clean-text.js';
import { baseProject, deepFreeze, takeWords } from './edit-diff-helpers.js';

const ctx = (extra = {}) => ({ takeWords: takeWords(60), takeLimit: 30, author: 'owner', ...extra });
const cut = (ranges, flag = true) => ({ type: 'words.cut', takeId: 'tk_a', ranges, cut: flag });
const set = (fromWord, toWord, extra = {}) => ({ type: 'insert.set', takeId: 'tk_a', fromWord, toWord, look: 'text', ...extra });
const run = (project, command, context = ctx()) => applyEditorCommand(project, command, context).project;
const start = () => deepFreeze(createEditProject(baseProject().package));
const shifted = (by) => takeWords(60).map((w) => ({ ...w, start: w.start + by, end: w.end + by }));

// --- 1: one tolerance ---

test('one tolerance for the same word times: within it fits everywhere, beyond it nowhere', () => {
  assert.equal(SAME_TIME, 1e-3);
  const words = takeWords(60);
  const near = SAME_TIME / 2;
  const far = SAME_TIME * 2;
  assert.equal(fitsWords(words, 2, 2, words[2].start + near, words[2].end - near), true);
  assert.equal(fitsWords(words, 2, 2, words[2].start + far, words[2].end), false);

  const edited = run(run(start(), cut([{ firstWord: 2, lastWord: 2 }])), set(10, 12));
  // the carry onto a new plan keeps both edits within the tolerance, drops both beyond it
  const kept = carryWordEdits(edited.package, edited.package, { tk_a: shifted(near) });
  assert.equal(kept.note, null);
  assert.equal(kept.package.takePlan.wordCuts.length, 1);
  assert.equal(kept.package.editSettings.inserts.length, 1);
  const dropped = carryWordEdits(edited.package, edited.package, { tk_a: shifted(far) });
  assert.equal(dropped.package.takePlan.wordCuts, undefined);

  // the join applies the cut within the tolerance, not beyond it
  const story = { lines: [], pieces: [{ takeId: 'tk_a', start: 0, end: 10, lineIds: [], cutouts: [] }] };
  const cuts = edited.package.takePlan.wordCuts;
  assert.equal(withWordCuts(story, cuts, { tk_a: shifted(near) }).pieces[0].cutouts.length, 1);
  assert.equal(withWordCuts(story, cuts, { tk_a: shifted(far) }).pieces[0].cutouts.length, 0);

  // a new command sees the saved cut as unchanged within the tolerance
  assert.ok(run(edited, cut([{ firstWord: 20, lastWord: 20 }]), ctx({ takeWords: shifted(near) })));
  assert.throws(() => run(edited, cut([{ firstWord: 20, lastWord: 20 }]), ctx({ takeWords: shifted(far) })), /Your words changed/);
});

// --- 2: the AI never clears his insert ---

test('insert.clear by the AI refuses an insert he made; it can clear its own; he can clear either', () => {
  const owner = run(start(), set(0, 3));
  const clear = { type: 'insert.clear', takeId: 'tk_a', fromWord: 0 };
  assert.throws(() => run(owner, clear, ctx({ author: 'ai' })), /made by you, so the AI cannot remove it/);
  assert.throws(() => clearInsert(owner.package, clear, { author: 'ai' }), /made by you/);
  assert.equal(run(owner, clear).package.editSettings?.inserts, undefined);
  const ai = run(start(), set(0, 3), ctx({ author: 'ai' }));
  assert.equal(run(ai, clear, ctx({ author: 'ai' })).package.editSettings?.inserts, undefined);
  assert.equal(run(ai, clear).package.editSettings?.inserts, undefined);
});

// --- 3: the carry note ---

function edits() {
  const a = run(start(), cut([{ firstWord: 2, lastWord: 2 }]));
  const b = run(a, set(10, 12));
  return run(b, set(20, 22)).package;
}

test('the carry note names only the counts that are not zero', () => {
  const pkg = edits();
  const words = takeWords(60);
  const cutGone = words.map((w, i) => (i === 2 ? { ...w, start: w.start + 0.05 } : w));
  assert.equal(carryWordEdits(pkg, pkg, { tk_a: cutGone }).note, 'Your words changed, so 1 cut was removed. Check the edit.');
  const insertsGone = words.map((w, i) => (i === 10 || i === 20 ? { ...w, start: w.start + 0.05 } : w));
  assert.equal(carryWordEdits(pkg, pkg, { tk_a: insertsGone }).note, 'Your words changed, so 2 inserts were removed. Check the edit.');
  const allGone = shifted(0.05);
  assert.equal(carryWordEdits(pkg, pkg, { tk_a: allGone }).note, 'Your words changed, so 1 cut and 2 inserts were removed. Check the edit.');
});

test('the carry note says the take was removed when it is gone', () => {
  const pkg = edits();
  assert.equal(carryWordEdits(pkg, pkg, {}).note, 'The take was removed, so 1 cut and 2 inserts on it were removed too. Check the edit.');
});

test('a take that is still there but has no words is not "removed": its edits went because its words changed', () => {
  const pkg = edits();
  assert.equal(carryWordEdits(pkg, pkg, {}, ['tk_a']).note, 'Your words changed, so 1 cut and 2 inserts were removed. Check the edit.');
  assert.equal(carryWordEdits(pkg, pkg, {}, []).note, 'The take was removed, so 1 cut and 2 inserts on it were removed too. Check the edit.');
});

test('the word-time check lives in src/edit (word-times.js); edit-words still gives the same one', async () => {
  const times = await import('../src/edit/word-times.js');
  assert.equal(times.SAME_TIME, SAME_TIME);
  assert.equal(times.fitsWords, fitsWords);
});

test('card text is cut by UTF-16 length (the editor schema counts that), never inside an emoji', () => {
  const text = cleanCardText(`${'a'.repeat(119)}\u{1F600}b`);
  assert.equal(text, 'a'.repeat(119));
  assert.ok(text.length <= 120);
  assert.equal(cleanCardText(`${'a'.repeat(118)}\u{1F600}b`).length, 120);
});

// --- 4: keep advice for a zero-length word ---

test('keeping a neighbour that leaves a zero-length word cut alone gives keep advice', () => {
  const words = takeWords(60).map((w, i) => (i === 4 ? { ...w, end: w.start } : w));
  const two = run(start(), cut([{ firstWord: 3, lastWord: 4 }]), ctx({ takeWords: words }));
  assert.throws(() => run(two, cut([{ firstWord: 3, lastWord: 3 }], false), ctx({ takeWords: words })), /has no length.*Keep that word too, or keep the whole cut\./);
  assert.throws(() => run(start(), cut([{ firstWord: 4, lastWord: 4 }]), ctx({ takeWords: words })), /has no length.*Cut it together with a word next to it\./);
});
