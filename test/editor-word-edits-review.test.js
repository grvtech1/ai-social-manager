// P1C PR C2 review fixes: stale word edits, insert text cleaning, AI vs owner inserts, plain messages, take order, limits.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyEditorCommand, createEditProject, sameProject } from '../src/content/edit-project.js';
import { cleanCardText } from '../src/content/clean-text.js';
import { baseProject, deepFreeze, takeWords } from './edit-diff-helpers.js';

const ctx = (extra = {}) => ({ takeWords: takeWords(60), takeLimit: 30, author: 'owner', ...extra });
const cut = (ranges, flag = true, takeId = 'tk_a') => ({ type: 'words.cut', takeId, ranges, cut: flag });
const set = (fromWord, toWord, extra = {}) => ({ type: 'insert.set', takeId: 'tk_a', fromWord, toWord, look: 'text', ...extra });
const run = (project, command, context = ctx()) => applyEditorCommand(project, command, context).project;
const start = () => deepFreeze(createEditProject(baseProject().package));
/** The same take heard again: every word 0.2 s later (indices the same, times not). */
const moved = () => takeWords(60).map((w) => ({ ...w, start: w.start + 0.2, end: w.end + 0.2 }));

// --- MEDIUM 1: a stale range is refused, never applied silently ---

test('words.cut refuses when the saved cuts of this take no longer match its words', () => {
  const cutOnce = run(start(), cut([{ firstWord: 2, lastWord: 2 }]));
  assert.throws(() => run(cutOnce, cut([{ firstWord: 10, lastWord: 10 }]), ctx({ takeWords: moved() })), /Your words changed\. Reset the edit\./);
  assert.throws(() => run(cutOnce, cut([{ firstWord: 2, lastWord: 2 }], false), ctx({ takeWords: moved() })), /Your words changed\. Reset the edit\./);
});

test('insert.set refuses when an insert or a cut of the same take no longer matches its words', () => {
  const withInsert = run(start(), set(0, 3));
  assert.throws(() => run(withInsert, set(10, 12), ctx({ takeWords: moved() })), /Your words changed\. Reset the edit\./);
  const withCut = run(start(), cut([{ firstWord: 20, lastWord: 20 }]));
  assert.throws(() => run(withCut, set(10, 12), ctx({ takeWords: moved() })), /Your words changed\. Reset the edit\./);
  // the other take's words are not this take's
  assert.ok(run(withInsert, set(0, 3, { takeId: 'tk_b' })).package.editSettings.inserts.length === 2);
});

// --- MEDIUM 3: insert text is cleaned ---

test('cleanCardText strips control and format characters (not ZWJ/ZWNJ), tags and line breaks; max 120', () => {
  assert.equal(cleanCardText('  Step\n1:\t<b>save</b>‮  <script>x</script> it​ '), 'Step 1: save x it');
  assert.equal(cleanCardText('क्‍ष and ‌x'), 'क्‍ष and ‌x');
  assert.equal([...cleanCardText('é'.repeat(130))].length, 120);
  assert.equal(cleanCardText('<i></i>​\n'), null);
  assert.equal(cleanCardText(undefined), null);
});

test('insert.set stores the cleaned text and refuses text that is empty after cleaning', () => {
  const next = run(start(), set(0, 3, { text: 'Save <b>it</b>\nnow' }));
  assert.equal(next.package.editSettings.inserts[0].text, 'Save it now');
  assert.throws(() => run(start(), set(0, 3, { text: '<b></b>​' })), /The insert text is empty/);
});

// --- LOW 2: a zero-length word ---

test('a word with no length cut on its own is refused in plain words', () => {
  const words = takeWords(60).map((w, i) => (i === 4 ? { ...w, end: w.start } : w));
  assert.throws(() => run(start(), cut([{ firstWord: 4, lastWord: 4 }]), ctx({ takeWords: words })), /has no length/);
  // with a neighbour it is fine, and keeping the neighbour again is refused with keep advice
  const two = run(start(), cut([{ firstWord: 3, lastWord: 4 }]), ctx({ takeWords: words }));
  assert.equal(two.package.takePlan.wordCuts[0].ranges.length, 1);
  assert.throws(() => run(two, cut([{ firstWord: 3, lastWord: 3 }], false), ctx({ takeWords: words })), /has no length.*Keep that word too, or keep the whole cut/);
});

// --- LOW 3: a changed take keeps its place ---

test('cut A, cut B, cut A, keep A gives back the same project and the same take order', () => {
  const a = run(start(), cut([{ firstWord: 2, lastWord: 2 }]));
  const ab = run(a, cut([{ firstWord: 2, lastWord: 2 }], true, 'tk_b'));
  const aba = run(ab, cut([{ firstWord: 10, lastWord: 10 }]));
  assert.deepEqual(aba.package.takePlan.wordCuts.map((x) => x.takeId), ['tk_a', 'tk_b']);
  const back = run(aba, cut([{ firstWord: 10, lastWord: 10 }], false));
  assert.deepEqual(back.package.takePlan.wordCuts, ab.package.takePlan.wordCuts);
  assert.ok(sameProject(back, ab));
});

// --- LOW 4: at 100 ranges ---

test('at 100 cuts, keeping a middle word is refused in plain words; cutting a 101st is refused too', () => {
  const words = takeWords(240);
  const project = createEditProject(baseProject().package);
  const lines = Array.from({ length: 30 }, (_, k) => ({ id: `x:${k}`, sceneId: 'hook', text: `line ${k}`, status: 'kept', takeId: 'tk_a', start: k * 4, end: k * 4 + 4, coverage: 1, why: 'fixture' }));
  const { lineChoices: _pins, ...plan } = project.package.takePlan;
  const wide = { ...project, package: { ...project.package, takePlan: { ...plan, lines: [...plan.lines.filter((l) => l.takeId !== 'tk_a'), ...lines] } } };
  const hundred = Array.from({ length: 100 }, (_, k) => ({ firstWord: 2 * k, lastWord: 2 * k }));
  const full = run(wide, cut(hundred.slice(0, 99).concat([{ firstWord: 198, lastWord: 200 }])), ctx({ takeWords: words }));
  assert.equal(full.package.takePlan.wordCuts[0].ranges.length, 100);
  assert.throws(() => run(full, cut([{ firstWord: 199, lastWord: 199 }], false), ctx({ takeWords: words })), /would make 101 separate cuts/);
  assert.throws(() => run(full, cut([{ firstWord: 230, lastWord: 230 }]), ctx({ takeWords: words })), /at most 100 word cuts/);
  // keeping a whole cut is fine
  assert.equal(run(full, cut([{ firstWord: 198, lastWord: 200 }], false), ctx({ takeWords: words })).package.takePlan.wordCuts[0].ranges.length, 99);
});

// --- LOW 6: the AI never replaces his insert ---

test('an AI insert.set with the same fromWord does not replace an owner-made insert', () => {
  const owner = run(start(), set(0, 3));
  assert.throws(() => run(owner, set(0, 5), ctx({ author: 'ai' })), /made by you/);
  const ai = run(start(), set(0, 3), ctx({ author: 'ai' }));
  assert.equal(run(ai, set(0, 5), ctx({ author: 'ai' })).package.editSettings.inserts[0].toWord, 5);
  assert.equal(run(ai, set(0, 5)).package.editSettings.inserts[0].by, 'owner');
});
