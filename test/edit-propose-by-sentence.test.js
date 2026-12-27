// Release 11, "Ask for changes": on a video cut sentence by sentence a suggested word cut is the cut he makes himself
// (`words.cut`), never `take.exclude`: an excluded range makes the join drop the whole telling of that sentence
// (src/content/edit-words.js), and the Edit screen does not draw it. A point trim works the same old way, so the model is not told of it.
// A caption belongs to its sentence there too (caption-lines.js), so a spelling fix is the change he makes himself and needs no render.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildInputs } from '../src/content/edit-propose/inputs.js';
import { buildPrompt } from '../src/content/edit-propose/prompt.js';
import { validateProposal } from '../src/content/edit-propose/validate.js';
import { proposalContext } from '../src/content/edit-propose/context.js';
import { acceptProposal, proposalView } from '../src/content/edit-propose/accept.js';
import { getEditorDraft } from '../src/content/edit-drafts.js';
import { captionLinesFor } from '../src/content/caption-lines.js';
import { TAKE_ID, item, makeCtx, makeProject, makeWords, proposal } from './edit-propose-fixture.js';
import { jobFixture, storeProposal } from './edit-propose-job-helpers.js';

const cut = (firstWord, lastWord) => item({ type: 'take.exclude', takeId: 't1', firstWord, lastWord });

test('words the AI cuts become the same cut he makes by hand, and the sentence stays', () => {
  const { accepted, rejected } = validateProposal(proposal(cut(25, 26)), makeProject(), makeCtx());
  assert.deepEqual(rejected, []);
  assert.deepEqual(accepted[0].command, { type: 'words.cut', takeId: TAKE_ID, ranges: [{ firstWord: 25, lastWord: 26 }], cut: true });
});

test('all the words of a sentence are not a word cut: it says to leave the sentence out', () => {
  const { accepted, rejected } = validateProposal(proposal(cut(20, 29)), makeProject(), makeCtx());
  assert.equal(accepted.length, 0);
  assert.match(rejected[0].reason, /Leave out the whole sentence/);
});

test('the model never hears of a trim, and hears how to leave a whole sentence out', () => {
  const { system } = buildPrompt(buildInputs(makeProject(), makeCtx(), 'cut what I say twice'));
  assert.doesNotMatch(system, /trim\.atWord/);
  assert.match(system, /to leave a whole sentence out use line\.decision "drop"/);
});

/** The fixture's video with a real sentence, spelled wrong, in place of "Line 2 of point 2". */
const misspelled = (pkg) => ({ ...pkg, takePlan: { ...pkg.takePlan, lines: pkg.takePlan.lines.map((l) => (l.id === 's1:2' ? { ...l, text: 'Gemni is the free AI.' } : l)) } });

test('the captions the model reads are the sentences, with no render needed', () => {
  const f = jobFixture({ withCues: false, patch: misspelled });
  const { project } = getEditorDraft(f.db, f.contentId);
  const { cues, captionSource } = proposalContext(f.db, f.settings, f.contentId, project);
  assert.equal(captionSource, 'sentences');
  assert.equal(cues.length, 12);
  assert.deepEqual(cues[3], { start: 15, end: 20, text: 'Gemni is the free AI.', lineId: 's1:2' });
});

test('a caption he hid is not shown to the model, and a list made by hand keeps its own way', () => {
  const hidden = jobFixture({ withCues: false, patch: (pkg) => ({ ...pkg, editSettings: { ...pkg.editSettings, captions: { lines: [{ lineId: 's1:2', was: 'Line 2 of point 2.', hide: true }] } } }) });
  const of = (f) => proposalContext(f.db, f.settings, f.contentId, getEditorDraft(f.db, f.contentId).project);
  assert.ok(!of(hidden).cues.some((c) => c.lineId === 's1:2'));
  assert.equal(of(jobFixture()).captionSource, 'project');
});

test('a spelling fix changes the caption of its sentence, asks to check the voice, and stands in the edit once he takes it', async () => {
  const f = jobFixture({ withCues: false, patch: misspelled });
  const { jobId } = await storeProposal(f, [item({ type: 'caption.override', cueIndex: 3, text: 'Gemini is the free AI.' }, 'Spelling of Gemini')]);
  const [fix] = proposalView(f.db, f.contentId, f.settings).proposal.items;
  assert.deepEqual(fix.command, { type: 'caption.line', lineId: 's1:2', text: 'Gemini is the free AI.' });
  assert.deepEqual(fix.flags, ['check against voice']);
  assert.deepEqual([fix.diff[0].before.text, fix.diff[0].after.text], ['Gemni is the free AI.', 'Gemini is the free AI.']);
  const draft = acceptProposal({ db: f.db, settings: f.settings, contentId: f.contentId, proposalId: jobId, pick: [0] });
  assert.deepEqual(draft.project.package.editSettings.captions.lines.map((l) => [l.lineId, l.text]), [['s1:2', 'Gemini is the free AI.']]);
});

test('still spelling only: other words, a number or a second fix of the same sentence are refused', () => {
  const f = jobFixture({ withCues: false, patch: misspelled });
  const { project } = getEditorDraft(f.db, f.contentId);
  const ctx = proposalContext(f.db, f.settings, f.contentId, project);
  const fix = (text) => item({ type: 'caption.override', cueIndex: 3, text });
  assert.match(validateProposal(proposal(fix('Claude is the paid AI.')), project, ctx).rejected[0].reason, /only fix spelling/);
  const twice = validateProposal(proposal(fix('Gemini is the free AI.'), fix('Gemni is the free Al.')), project, ctx);
  assert.deepEqual([twice.accepted.length, twice.rejected.length], [1, 1]);
});

/** The take's words with these five at 30 to 34, where the sentence s1:2 starts (second 15). */
const TWICE = ['Gemni', 'matlab', 'matlab', 'free', 'AI'];
const twiceWords = () => makeWords().map((w, k) => (k >= 30 && k < 35 ? { ...w, text: TWICE[k - 30] } : w));
const saveWords = (f, words) => f.db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({ takeLook: { seconds: 60 }, transcript: { source: 'fixture', method: 'manual', clock: 'file', words } }), TAKE_ID);
function twiceFixture() {
  const f = jobFixture({ withCues: false, patch: (pkg) => ({ ...pkg, takePlan: { ...pkg.takePlan, lines: pkg.takePlan.lines.map((l) => (l.id === 's1:2' ? { ...l, text: `${TWICE.join(' ')}.` } : l)) } }) });
  saveWords(f, twiceWords());
  return f;
}
const accept = (f, proposalId, pick) => acceptProposal({ db: f.db, settings: f.settings, contentId: f.contentId, proposalId, pick });

test('a word cut and a spelling fix of one sentence: the cut words stay off the caption, whichever the AI wrote first', async () => {
  const cutTwice = cut(31, 32);
  const fix = item({ type: 'caption.override', cueIndex: 3, text: 'Gemini matlab matlab free AI.' }, 'Spelling of Gemini');
  for (const items of [[fix, cutTwice], [cutTwice, fix]]) {
    const f = twiceFixture();
    const { jobId } = await storeProposal(f, items);
    const { project } = accept(f, jobId, [0, 1]);
    assert.equal(captionLinesFor(project.package, { [TAKE_ID]: twiceWords() }).lines.find((l) => l.id === 's1:2').text, 'Gemini free AI.');
  }
});

/** The fixture where the closing point was told in a second take: the points keep one window each, in the first take. */
const SECOND = 'ast_take_real_2';
function twoTakes() {
  const project = makeProject();
  const plan = project.package.takePlan;
  const lines = plan.lines.map((l) => (l.sceneId === 'cta' ? { ...l, takeId: SECOND, start: l.start - 50, end: l.end - 50 } : l));
  return { ...project, package: { ...project.package, takePlan: { ...plan, lines, points: plan.points.map((p) => (p.sceneId === 'cta' ? { ...p, start: 55, end: 56 } : p)) } } };
}
const twoTakesCtx = () => makeCtx({ takes: { ...makeCtx().takes, [SECOND]: { words: makeWords().slice(0, 20), limitS: 10 } } });

test('the closing told in another take is guarded there, and a quarter is counted of all that he says', () => {
  const guarded = validateProposal(proposal(item({ type: 'take.exclude', takeId: 't2', firstWord: 3, lastWord: 4 })), twoTakes(), twoTakesCtx());
  assert.match(guarded.rejected[0]?.reason ?? '', /touches the call to action/);
  // 60 seconds are said, so 15 may go: three sentences of 5 seconds, not a fourth
  const drops = ['l3', 'l5', 'l7', 'l9'].map((lineId) => item({ type: 'line.decision', lineId, decision: 'drop' }));
  const { accepted, rejected } = validateProposal(proposal(...drops), twoTakes(), twoTakesCtx());
  assert.equal(accepted.length, 3);
  assert.match(rejected[0].reason, /at most a quarter/);
});

test('"leave" on a sentence he says takes it out like "drop", so it counts as a cut', () => {
  const leave = ['l3', 'l5', 'l7', 'l9'].map((lineId) => item({ type: 'line.decision', lineId, decision: 'leave' }));
  const { accepted, rejected } = validateProposal(proposal(...leave), makeProject(), makeCtx());
  assert.deepEqual(accepted.map((a) => a.command.decision), ['drop', 'drop', 'drop']);
  assert.match(rejected[0].reason, /at most a quarter/);
});

test('words cut by number are not cut when "Transcribe again" gave those numbers to other words', async () => {
  const f = twiceFixture();
  const { jobId } = await storeProposal(f, [cut(31, 32)]);
  saveWords(f, twiceWords().map((w, k) => (k === 32 ? { ...w, text: 'free' } : k === 33 ? { ...w, text: 'AI' } : w)));
  const state = () => proposalView(f.db, f.contentId, f.settings).state;
  assert.throws(() => accept(f, jobId, [0]), (err) => err.status === 409);
  assert.equal(state(), 'stale', 'after a reload the list does not say "ready" either');
  saveWords(f, []);
  assert.equal(state(), 'stale', 'nor when the words are gone');
  saveWords(f, twiceWords());
  assert.equal(state(), 'ready');
  assert.equal(accept(f, jobId, [0]).project.package.takePlan.wordCuts.length, 1);
});
