// P1C PR C3: the AI first pass is ONE batch (one Undo) on a recording-first video's draft, and "Undo AI edit" is exact:
// right after the pass it is a plain undo (the project is the base again); after his own changes it is one inverse batch
// by him that takes back only the AI's changes; when the AI entry fell out of the 60-step log it says so. Uses the 60 s
// fixture (test/recording-60s-fixture.js), with two fillers said into it where a test needs cuts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { commandEditorDraft, getEditorDraft, resetEditorDraft } from '../src/content/edit-drafts.js';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { MAX_BATCH, MAX_HISTORY } from '../src/content/edit-history.js';
import { AI_PASS_WHY, MAX_AI_INSERTS, aiFirstPass, undoAiCommands } from '../src/content/ai-edit-batch.js';
import { AI_EDIT_GONE, runAiPass, undoAiPass } from '../src/content/editor-ai-pass.js';
import { scaledRules } from '../src/edit/cut.js';
import { canonicalJson } from '../src/core/util.js';
import { FIXTURE_WORDS } from './recording-60s-fixture.js';
import { FILLED, STEPS, recordingVideo as recording, wordAt as at } from './editor-ai-pass-helpers.js';

const same = (a, b) => canonicalJson(a) === canonicalJson(b);
const cutCommand = (takeId, firstWord, lastWord = firstWord, cut = true) => ({ type: 'words.cut', takeId, ranges: [{ firstWord, lastWord }], cut });
/** The base project with only these commands of his applied: what "base + his changes" must equal. */
const onlyHis = (base, words, commands) => commands.reduce((p, c) => applyEditorCommand(p, c, { takeWords: words, author: 'owner' }).project, base);

test('the pass is one batch by the AI of at most 12 commands: the word cuts, then up to 3 text inserts', () => {
  const f = recording();
  const { draft, summary } = runAiPass(f.db, f.settings, f.id, f.draft.rev);
  assert.equal(draft.history.length, 1);
  const [entry] = draft.history;
  assert.equal(entry.by, 'ai');
  assert.ok(entry.why.startsWith(AI_PASS_WHY), entry.why);
  assert.ok(entry.commandKinds.length <= MAX_BATCH);
  assert.equal(entry.commandKinds[0], 'words.cut');
  assert.ok(entry.commandKinds.slice(1).every((k) => k === 'insert.set'));
  assert.ok(entry.commandKinds.length - 1 <= MAX_AI_INSERTS);
  const pkg = draft.project.package;
  assert.deepEqual(pkg.takePlan.wordCuts[0].ranges.map((r) => f.words.slice(r.firstWord, r.lastWord + 1).map((w) => w.text).join(' ')), ['umm', 'aaa']);
  assert.ok((pkg.editSettings?.inserts ?? []).every((i) => i.look === 'text' && i.by === 'ai' && i.why));
  assert.equal(summary.cuts, 2);
  assert.equal(summary.inserts, (pkg.editSettings?.inserts ?? []).length);
  assert.ok(summary.pauses >= 1);
  assert.match(summary.text, /^\d+ pauses and fillers \(\d+(\.\d)? s\), \d inserts?$/);
});

test('where text cards are not drawn in the video, the pass adds none', () => {
  const f = recording();
  const { draft, summary } = runAiPass(f.db, { ...f.settings, production: { ...f.settings.production, editorCards: false } }, f.id, f.draft.rev);
  assert.equal(summary.cuts, 2);
  assert.equal(summary.inserts, 0);
  assert.equal(draft.project.package.editSettings?.inserts, undefined);
});

test('"Undo AI edit" right after the pass is a plain undo: the project is the base again, exactly', () => {
  const f = recording();
  const passed = runAiPass(f.db, f.settings, f.id, f.draft.rev).draft;
  const { draft, mode } = undoAiPass(f.db, f.id, passed.rev);
  assert.equal(mode, 'undo');
  assert.equal(canonicalJson(draft.project), canonicalJson(f.base));
  assert.equal(draft.dirty, false);
});

test('pass, then his cut elsewhere, then "Undo AI edit": base + his cut, deep-equal to applying only his cut', () => {
  const f = recording();
  const passed = runAiPass(f.db, f.settings, f.id, f.draft.rev).draft;
  const his = cutCommand(f.takeId, at(f.words, 'useful'));
  const after = commandEditorDraft(f.db, f.id, passed.rev, his);
  const { draft, mode } = undoAiPass(f.db, f.id, after.rev);
  assert.equal(mode, 'inverse');
  assert.equal(canonicalJson(draft.project), canonicalJson(onlyHis(f.base, f.words, [his])));
  const last = draft.history.at(-1);
  assert.equal(last.by, 'owner');
  assert.equal(last.why, 'Undo AI edit');
});

test('his cut next to an AI cut and his keep of an AI word stay his after "Undo AI edit"', () => {
  const f = recording();
  const passed = runAiPass(f.db, f.settings, f.id, f.draft.rev).draft;
  const umm = at(f.words, 'umm');
  const aaa = at(f.words, 'aaa');
  const hisCut = cutCommand(f.takeId, umm + 1); // touches the AI's "umm": one merged range now
  const hisKeep = cutCommand(f.takeId, aaa, aaa, false); // he wants "aaa" back himself
  const one = commandEditorDraft(f.db, f.id, passed.rev, hisCut);
  const two = commandEditorDraft(f.db, f.id, one.rev, hisKeep);
  const { draft } = undoAiPass(f.db, f.id, two.rev);
  assert.equal(canonicalJson(draft.project), canonicalJson(onlyHis(f.base, f.words, [hisCut, hisKeep])));
});

test('his later change to an AI insert keeps that insert; the other AI inserts go', () => {
  const f = recording(STEPS);
  const passed = runAiPass(f.db, f.settings, f.id, f.draft.rev).draft;
  const aiInserts = passed.project.package.editSettings?.inserts ?? [];
  assert.ok(aiInserts.length >= 2, `the fixture gives at least 2 inserts (got ${aiInserts.length})`);
  const first = aiInserts[0];
  const his = { type: 'insert.set', takeId: first.takeId, fromWord: first.fromWord, toWord: first.toWord, look: 'text', text: 'My own card' };
  const after = commandEditorDraft(f.db, f.id, passed.rev, his);
  const { draft } = undoAiPass(f.db, f.id, after.rev);
  assert.deepEqual(draft.project.package.editSettings.inserts.map((i) => [i.fromWord, i.by, i.text]), [[first.fromWord, 'owner', 'My own card']]);
  assert.equal(canonicalJson(draft.project), canonicalJson(onlyHis(f.base, f.words, [his])));
});

test('when he took back every AI change himself, "Undo AI edit" says nothing is left (409) and changes nothing', () => {
  const f = recording();
  const passed = runAiPass(f.db, f.settings, f.id, f.draft.rev).draft;
  const mine = [
    cutCommand(f.takeId, at(f.words, 'umm'), at(f.words, 'umm'), false),
    cutCommand(f.takeId, at(f.words, 'aaa'), at(f.words, 'aaa'), false),
    ...(passed.project.package.editSettings?.inserts ?? []).map((i) => ({ type: 'insert.clear', takeId: i.takeId, fromWord: i.fromWord })),
  ];
  const last = mine.reduce((d, c) => commandEditorDraft(f.db, f.id, d.rev, c), passed);
  assert.ok(same(last.project, f.base));
  assert.throws(() => undoAiPass(f.db, f.id, last.rev), (e) => e.status === 409 && /Nothing of the AI edit is left/.test(e.message));
  assert.equal(getEditorDraft(f.db, f.id).rev, last.rev);
});

test('an AI entry trimmed out of the 60-step log is "gone": too old to undo, use Reset', () => {
  const f = recording();
  let rev = runAiPass(f.db, f.settings, f.id, f.draft.rev).draft.rev;
  const word = at(f.words, 'useful');
  for (let k = 0; k < MAX_HISTORY; k += 1) rev = commandEditorDraft(f.db, f.id, rev, cutCommand(f.takeId, word, word, k % 2 === 0)).rev;
  assert.ok(!getEditorDraft(f.db, f.id).history.some((h) => h.by === 'ai'));
  assert.throws(() => undoAiPass(f.db, f.id, rev), (e) => e.status === 409 && e.message === AI_EDIT_GONE && e.details?.mode === 'gone');
  assert.equal(AI_EDIT_GONE, 'This AI edit is too old to undo. Use Reset.');
});

test('a second pass is refused (409); so is a pass on a changed draft, on a base with word edits, on a script video', () => {
  const f = recording();
  const passed = runAiPass(f.db, f.settings, f.id, f.draft.rev).draft;
  assert.throws(() => runAiPass(f.db, f.settings, f.id, passed.rev), (e) => e.status === 409);
  // after "Undo AI edit" the draft is the base again: the pass may run again
  const undone = undoAiPass(f.db, f.id, passed.rev).draft;
  const again = runAiPass(f.db, f.settings, f.id, undone.rev).draft;
  assert.equal(again.history.filter((h) => h.by === 'ai' && h.applied).length, 1);

  const g = recording();
  const changed = commandEditorDraft(g.db, g.id, g.draft.rev, cutCommand(g.takeId, at(g.words, 'useful')));
  assert.throws(() => runAiPass(g.db, g.settings, g.id, changed.rev), (e) => e.status === 409 && /changes/.test(e.message));

  const h = recording();
  const pkg = currentVersion(h.db, h.id).package;
  const cutWord = at(h.words, 'useful');
  const edited = applyEditorCommand({ package: pkg }, cutCommand(h.takeId, cutWord), { takeWords: h.words, author: 'owner' }).project.package;
  addVersion(h.db, h.id, edited, { createdBy: 'owner' });
  const reset = resetEditorDraft(h.db, h.id, h.draft.rev);
  assert.throws(() => runAiPass(h.db, h.settings, h.id, reset.rev), (e) => e.status === 409 && /already/.test(e.message));

  const idea = getIdea('counter-arguments');
  const item = createContentItem(h.db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  addVersion(h.db, item.id, packageFromIdea(idea, h.settings), { createdBy: 'template' });
  const script = getEditorDraft(h.db, item.id);
  assert.throws(() => runAiPass(h.db, h.settings, item.id, script.rev), (e) => e.status === 409 && /started from your recording/.test(e.message));
  assert.throws(() => undoAiPass(h.db, item.id, script.rev), (e) => e.status === 409 && /started from your recording/.test(e.message));
  assert.throws(() => runAiPass(h.db, h.settings, 'cnt_missing', 0), (e) => e.status === 404);
});

test('a stale rev is refused (409) for both the pass and its undo', () => {
  const f = recording();
  assert.throws(() => runAiPass(f.db, f.settings, f.id, f.draft.rev + 5), (e) => e.status === 409);
  const passed = runAiPass(f.db, f.settings, f.id, f.draft.rev).draft;
  assert.throws(() => undoAiPass(f.db, f.id, passed.rev - 1), (e) => e.status === 409);
});

test('the 60 s fixture: "N pauses and fillers (S s), up to 3 inserts" and Undo returns the base exactly', () => {
  const runs = [[FIXTURE_WORDS, 'as recorded'], [FILLED, 'with 2 fillers'], [STEPS, 'how-to (step 1, step 2, a list)']];
  for (const [words, name] of runs) {
    const f = recording(words);
    const { draft, summary } = runAiPass(f.db, f.settings, f.id, f.draft.rev);
    assert.ok(summary.inserts <= MAX_AI_INSERTS);
    if (words !== STEPS) {
      assert.equal(summary.cuts, words === FILLED ? 2 : 0);
      assert.equal(summary.pauses, 11); // every one over 0.36 s between kept words (a recording is joined with the short pauses); the 1.0 s after the false start is not kept
    }
    const cards = (draft.project.package.editSettings?.inserts ?? []).map((i) => `"${i.text}" on ${i.fromWord}-${i.toWord}`).join(', ') || 'none';
    if (summary.cuts + summary.inserts === 0) {
      // nothing to change: no batch is written, the draft stays the base, and there is nothing to undo
      assert.ok(same(draft.project, f.base));
      assert.equal(draft.history.length, 0);
      process.stdout.write(`# fixture ${name}: ${summary.text}; cards ${cards}; draft unchanged\n`);
      continue;
    }
    const undone = undoAiPass(f.db, f.id, draft.rev).draft;
    assert.ok(same(undone.project, f.base));
    process.stdout.write(`# fixture ${name}: ${summary.text}; cards ${cards}; undo exact\n`);
  }
});

// --- pure ---

const LINES = Object.freeze([Object.freeze({ id: 'a', status: 'kept', takeId: 'tk', start: STEPS[0].start, end: STEPS.at(-1).end })]);

test('aiFirstPass: insert texts are cleaned card text, at most 3, never Paper or 3D; pauses only in the summary', () => {
  const step = (wordIdx, n) => ({ move: 'step-card', anchor: { wordIdx, phrase: `step ${n}` }, params: { step: n, total: 2, label: '' }, duration: 2.5 });
  const proposals = [
    step(at(STEPS, 'Step'), 1),
    { move: 'count-up', anchor: { wordIdx: 4 }, params: { to: 2 }, duration: 2.5 },
    step(at(STEPS, 'Step', 13), 2),
    { move: 'info-card', anchor: { wordIdx: 20 }, params: { headline: 'Gemini', bullets: ['free tool'] }, duration: 2.5 },
    { move: 'checklist', anchor: { wordIdx: at(STEPS, 'Pehla') }, params: { items: ['<b>notes</b>,', 'script​,', 'video.'] }, duration: 2.7 },
    step(at(STEPS, 'Bas'), 9),
  ];
  const out = aiFirstPass({ takeId: 'tk', words: STEPS, lines: LINES, proposals, rules: scaledRules(1).face });
  const inserts = out.commands.filter((c) => c.type === 'insert.set');
  assert.equal(inserts.length, MAX_AI_INSERTS);
  assert.deepEqual(inserts.map((c) => c.text), ['Step 1: Document upload karo', 'Step 2: Settings kholo', 'notes, script, video']);
  assert.ok(inserts.every((c) => c.look === 'text' && c.why && c.why.length <= 160));
  assert.ok(inserts.every((c) => STEPS[c.toWord].end - STEPS[c.fromWord].start >= 0.8));
  assert.ok(out.commands.length <= MAX_BATCH);
  assert.ok(!out.commands.some((c) => c.type.startsWith('pause')));
  assert.ok(out.why.startsWith(AI_PASS_WHY));
});

test('undoAiCommands: undo when newest, inverse after his change, none when already undone, gone when trimmed', () => {
  const p = (cuts) => ({ package: { takePlan: { engine: 'lines', ...(cuts ? { wordCuts: [{ takeId: 'tk', ranges: cuts }] } : {}) } } });
  const r = (a, b) => ({ firstWord: a, lastWord: b, from: a, to: b + 0.5 });
  const base = p(null);
  const aiAfter = p([r(1, 1), r(5, 6)]);
  const ai = { command: cutCommand('tk', 1), before: base, after: aiAfter, at: 'x', by: 'ai', why: `${AI_PASS_WHY}: test`, kind: 'ai-pass', batch: { id: 'b', commands: [{ type: 'words.cut', takeId: 'tk', ranges: [{ firstWord: 1, lastWord: 1 }, { firstWord: 5, lastWord: 6 }], cut: true }], kinds: ['words.cut'] } };
  assert.deepEqual(undoAiCommands([ai], 1, aiAfter, base), { mode: 'undo' });
  assert.deepEqual(undoAiCommands([ai], 0, base, base), { mode: 'none' });
  const hisAfter = p([r(1, 1), r(5, 5)]);
  const his = { command: cutCommand('tk', 6, 6, false), before: aiAfter, after: hisAfter, at: 'y' };
  assert.deepEqual(undoAiCommands([ai, his], 2, hisAfter, base), { mode: 'inverse', commands: [{ type: 'words.cut', takeId: 'tk', ranges: [{ firstWord: 1, lastWord: 1 }, { firstWord: 5, lastWord: 5 }], cut: false }] });
  const other = p([r(9, 9)]);
  assert.deepEqual(undoAiCommands([{ command: cutCommand('tk', 9), before: p([r(2, 2)]), after: other, at: 'z' }], 1, other, base), { mode: 'gone' });
});
