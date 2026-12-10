// P1C PR C3 review fixes: Text cards that read well (only "step N" cards with a label and spoken lists of three or more);
// "Undo AI edit" after an inverse does not mislead; the AI pass is known by a marker the server sets, never by its reason
// text; an inverse too big for one batch is "too old"; word indices above the editor's cap are never sent; long
// recordings are refused; plain summary grammar; an inverse the zero-length rule refuses says "Use Reset".
import test from 'node:test';
import assert from 'node:assert/strict';
import { commandEditorDraft, commandsEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { MAX_BATCH } from '../src/content/edit-history.js';
import { aiFirstPass, isAiPassEntry, undoAiCommands } from '../src/content/ai-edit-batch.js';
import { assertPassSize, runAiPass, undoAiPass } from '../src/content/editor-ai-pass.js';
import { scaledRules } from '../src/edit/cut.js';
import { canonicalJson } from '../src/core/util.js';
import { FIXTURE_WORDS } from './recording-60s-fixture.js';
import { FILLED, STEPS, recordingVideo, wordAt } from './editor-ai-pass-helpers.js';

const cutCommand = (takeId, firstWord, lastWord = firstWord, cut = true) => ({ type: 'words.cut', takeId, ranges: [{ firstWord, lastWord }], cut });
const RULES = scaledRules(1).face;
const insertTexts = (draft) => (draft.project.package.editSettings?.inserts ?? []).map((i) => i.text);

// --- M5: Text cards that read well ---

test('real director output: the 60 s fixture gets no card (no "step N", no list of three); the how-to gets step cards and its list', () => {
  const plain = recordingVideo(FIXTURE_WORDS);
  const none = runAiPass(plain.db, plain.settings, plain.id, plain.draft.rev);
  assert.equal(none.summary.inserts, 0);
  const howTo = recordingVideo(STEPS);
  const { draft, summary } = runAiPass(howTo.db, howTo.settings, howTo.id, howTo.draft.rev);
  assert.deepEqual(insertTexts(draft), ['Step 1: Document upload karo', 'Step 2: Settings kholo', 'notes, script, video']);
  assert.ok(insertTexts(draft).every((t) => t.length <= 120));
  assert.ok(insertTexts(draft).slice(0, 2).every((t) => t.length <= 28));
  assert.equal(summary.inserts, 3);
});

const line = (words) => [{ id: 'l', status: 'kept', takeId: 'tk', start: words[0].start, end: words.at(-1).end }];
const pass = (words, proposals) => aiFirstPass({ takeId: 'tk', words, lines: line(words), proposals, rules: RULES }).commands.filter((c) => c.type === 'insert.set');
const said = (text) => text.split(' ').map((t, i) => ({ text: t, start: i * 0.36, end: i * 0.36 + 0.28 }));

test('a step card needs the literal "step N" and a label from the next words; info cards are never made', () => {
  const words = said('Ab step 3 to pehle iss video ko share karo. Phir dekho.');
  const step = (phrase, extra = {}) => ({ move: 'step-card', anchor: { wordIdx: 1, phrase }, params: { step: 3 }, duration: 2.5, ...extra });
  assert.deepEqual(pass(words, [step('step 3')]).map((c) => c.text), ['Step 3: Pehle iss video']);
  assert.deepEqual(pass(words, [step('teesra')]), []);
  assert.deepEqual(pass(words, [step('pehle step')]), []);
  assert.deepEqual(pass(words, [{ move: 'info-card', anchor: { wordIdx: 1, phrase: 'x' }, params: { headline: 'Gemini', bullets: ['free'] }, duration: 2.5 }]), []);
  // nothing left after the particles: no card
  const bare = said('Step 4 ye hai. Aur kuch nahi.');
  assert.deepEqual(pass(bare, [{ move: 'step-card', anchor: { wordIdx: 0, phrase: 'step 4' }, params: { step: 4 }, duration: 2.5 }]), []);
  // a gap of 0.3 s or more ends the label
  const gap = said('Step 5 settings kholo phir save karo.').map((w, i) => (i >= 4 ? { ...w, start: w.start + 0.4, end: w.end + 0.4 } : w));
  assert.deepEqual(pass(gap, [{ move: 'step-card', anchor: { wordIdx: 0, phrase: 'step 5' }, params: { step: 5 }, duration: 2.5 }]).map((c) => c.text), ['Step 5: Settings kholo']);
});

test('no step card when the "N" word ends the phrase (, . ! ?) or a pause of 0.3 s follows it', () => {
  const card = (words, n) => pass(words, [{ move: 'step-card', anchor: { wordIdx: 0, phrase: `step ${n}` }, params: { step: n }, duration: 2.5 }]);
  assert.deepEqual(card(said('Step 4. Ab settings kholo phir.'), 4), []);
  assert.deepEqual(card(said('Step 4, settings kholo phir.'), 4), []);
  const paused = said('Step 6 settings kholo phir save.').map((w, i) => (i >= 2 ? { ...w, start: w.start + 0.3, end: w.end + 0.3 } : w));
  assert.deepEqual(card(paused, 6), []);
});

test('a step card over 28 characters is not made (never clipped)', () => {
  const words = said('Step 2 settings mein jaake save karo.');
  assert.deepEqual(pass(words, [{ move: 'step-card', anchor: { wordIdx: 0, phrase: 'step 2' }, params: { step: 2 }, duration: 2.5 }]), []);
});

test('a list card needs three items or more, skips an item that is only its ordinal word, and keeps items of up to 3 words', () => {
  const words = said('Pehla notes, doosra script, teesra video, chautha teesra.');
  const list = (items) => ({ move: 'checklist', anchor: { wordIdx: 0, phrase: 'pehla' }, params: { items }, duration: 2.5 });
  assert.deepEqual(pass(words, [list(['notes,', 'script,', 'video,', 'chautha'])]).map((c) => c.text), ['notes, script, video']);
  assert.deepEqual(pass(words, [list(['notes,', 'script'])]), []);
  assert.deepEqual(pass(words, [list(['notes,', 'script', 'a long item of words'])]), []);
  // one item over 3 words refuses the card (never dropped quietly)
  assert.deepEqual(pass(words, [list(['notes,', 'script,', 'video,', 'a long item of words'])]), []);
  // a joined text over the card limit gives no card (never cut mid-word)
  const long = Array.from({ length: 8 }, (_, k) => `item${k} abcdefghij abcdefghij`);
  assert.deepEqual(pass(words, [list(long)]), []);
});

// --- M6: after an inverse "Undo AI edit" ---

test('after "Undo AI edit" was an inverse, a second Undo says it was taken back, and the pass does not say "already ran"', () => {
  const f = recordingVideo();
  const passed = runAiPass(f.db, f.settings, f.id, f.draft.rev).draft;
  const mine = commandEditorDraft(f.db, f.id, passed.rev, cutCommand(f.takeId, wordAt(f.words, 'useful')));
  const undone = undoAiPass(f.db, f.id, mine.rev);
  assert.equal(undone.mode, 'inverse');
  assert.throws(() => undoAiPass(f.db, f.id, undone.draft.rev), (e) => e.status === 409 && e.message === 'You already took back the AI edit. Undo your steps or Reset to run it again.');
  assert.throws(() => runAiPass(f.db, f.settings, f.id, undone.draft.rev), (e) => e.status === 409 && !/already ran/.test(e.message));
});

test('an inverse that leaves the base exactly lets the pass run again', () => {
  const f = recordingVideo();
  const passed = runAiPass(f.db, f.settings, f.id, f.draft.rev).draft;
  const word = wordAt(f.words, 'useful');
  const one = commandEditorDraft(f.db, f.id, passed.rev, cutCommand(f.takeId, word));
  const two = commandEditorDraft(f.db, f.id, one.rev, cutCommand(f.takeId, word, word, false));
  const undone = undoAiPass(f.db, f.id, two.rev).draft;
  assert.equal(canonicalJson(undone.project), canonicalJson(f.base));
  const again = runAiPass(f.db, f.settings, f.id, undone.rev);
  assert.equal(again.summary.cuts, 2);
});

// --- S1: a marker set by the server ---

test('a batch whose reason starts "AI first pass" but was not made by the pass is not the pass', () => {
  const f = recordingVideo();
  const fake = commandsEditorDraft(f.db, f.id, { commands: [cutCommand(f.takeId, wordAt(f.words, 'umm'))], by: 'ai', why: 'AI first pass: from a proposal', expectedRev: f.draft.rev });
  assert.equal(fake.history.at(-1).kind, undefined);
  assert.throws(() => undoAiPass(f.db, f.id, fake.rev), (e) => e.status === 409 && /no AI edit to undo/.test(e.message));
  assert.throws(() => runAiPass(f.db, f.settings, f.id, fake.rev), (e) => e.status === 409 && /changes/.test(e.message));
  assert.equal(isAiPassEntry({ by: 'ai', why: 'AI first pass: x' }), false);
  assert.equal(isAiPassEntry({ by: 'ai', why: 'anything', kind: 'ai-pass' }), true);
  // the server refuses any other kind
  assert.throws(() => commandsEditorDraft(f.db, f.id, { commands: [cutCommand(f.takeId, 1)], by: 'ai', expectedRev: fake.rev }, { kind: 'other' }), /kind/);
  // a kind inside the request input (as Suggest edits or a client could send) is never read
  const posed = commandsEditorDraft(f.db, f.id, { commands: [cutCommand(f.takeId, wordAt(f.words, 'aaa'))], by: 'ai', why: 'x', kind: 'ai-pass', expectedRev: fake.rev });
  assert.equal(posed.history.at(-1).kind, undefined);
});

test('the real pass is marked in the history; its inverse undo is marked too', () => {
  const f = recordingVideo();
  const passed = runAiPass(f.db, f.settings, f.id, f.draft.rev).draft;
  assert.equal(passed.history.at(-1).kind, 'ai-pass');
  const mine = commandEditorDraft(f.db, f.id, passed.rev, cutCommand(f.takeId, wordAt(f.words, 'useful')));
  assert.equal(undoAiPass(f.db, f.id, mine.rev).draft.history.at(-1).kind, 'ai-undo');
});

// --- S2: an inverse too big for one batch ---

test('an inverse that would need more than 12 commands is "too old to undo"', () => {
  const N = 2600;
  const evens = Array.from({ length: N / 2 + 1 }, (_, k) => 2 * k);
  const plan = (ranges) => ({ package: { takePlan: { engine: 'lines', ...(ranges.length ? { wordCuts: [{ takeId: 'tk', ranges }] } : {}) } } });
  const r = (i) => ({ firstWord: i, lastWord: i, from: i, to: i + 0.5 });
  const base = plan([]);
  const aiAfter = plan([{ firstWord: 0, lastWord: N, from: 0, to: N + 0.5 }]);
  const ai = { command: cutCommand('tk', 0, N), before: base, after: aiAfter, at: 'x', by: 'ai', kind: 'ai-pass', batch: { id: 'b', commands: [cutCommand('tk', 0, N)], kinds: ['words.cut'] } };
  const odds = Array.from({ length: N / 2 }, (_, k) => 2 * k + 1);
  const later = Array.from({ length: 13 }, (_, c) => ({ command: { type: 'words.cut', takeId: 'tk', ranges: odds.slice(c * 100, (c + 1) * 100).map((i) => ({ firstWord: i, lastWord: i })), cut: false }, before: aiAfter, after: aiAfter, at: 'y' }));
  const now = plan(evens.map(r));
  assert.deepEqual(undoAiCommands([ai, ...later], 14, now, base), { mode: 'gone' });
  assert.ok(MAX_BATCH === 12);
});

// --- S3, S4: word index cap and long recordings ---

test('cuts and cards on words above index 12000 are never sent', () => {
  const words = Array.from({ length: 12005 }, (_, i) => ({ text: i === 5 || i === 12002 ? 'umm' : `w${i}`, start: i * 0.36, end: i * 0.36 + 0.28 }));
  const out = aiFirstPass({ takeId: 'tk', words, lines: line(words), proposals: [{ move: 'step-card', anchor: { wordIdx: 12001, phrase: 'step 1' }, params: { step: 1 }, duration: 2.5 }], rules: RULES });
  assert.deepEqual(out.commands, [{ type: 'words.cut', takeId: 'tk', ranges: [{ firstWord: 5, lastWord: 5 }], cut: true }]);
});

test('a recording of more than 12000 words is refused with a plain message (a saved transcript holds at most 3000 today)', () => {
  const many = (n) => Array.from({ length: n }, (_, i) => ({ text: `w${i}`, start: i * 0.36, end: i * 0.36 + 0.28 }));
  assert.throws(() => assertPassSize(many(12001)), (e) => e.status === 422 && e.message === 'Your recording has more than 12000 words: the AI first pass works on shorter recordings.');
  assert.doesNotThrow(() => assertPassSize(many(12000)));
});

// --- LOW: grammar, the 20% note, zero-length inverse ---

test('summary and reason say "1 pause or filler", "2 fillers or slips", "1 insert", and when the 20% stop was reached', () => {
  const one = said('Ye tool bahut accha hai aur free bhi hai.').map((w, i) => (i >= 4 ? { ...w, start: w.start + 1, end: w.end + 1 } : w));
  const a = aiFirstPass({ takeId: 'tk', words: one, lines: line(one), proposals: [], rules: RULES });
  assert.match(a.summary.text, /^1 pause or filler \(\d+(\.\d)? s\), 0 inserts$/);
  const two = said('Ye umm tool aaa free hai aur bahut tez chalta hai sabke liye.');
  const b = aiFirstPass({ takeId: 'tk', words: two, lines: line(two), proposals: [], rules: RULES });
  assert.match(b.why, /2 fillers or slips cut, 0 text cards added/);
  const many = said('Ye umm tool umm free umm hai umm.');
  const c = aiFirstPass({ takeId: 'tk', words: many, lines: line(many), proposals: [], rules: RULES });
  assert.equal(c.summary.stopped, true);
  assert.match(c.summary.text, /; stopped at 20% of your words$/);
});

test('an inverse the zero-length rule refuses is a plain 409 that says to use Reset', () => {
  const umm = wordAt(FILLED, 'umm');
  const words = FILLED.map((w, i) => (i === umm + 1 ? { ...w, end: w.start } : w));
  const f = recordingVideo(words);
  const passed = runAiPass(f.db, f.settings, f.id, f.draft.rev).draft;
  const mine = commandEditorDraft(f.db, f.id, passed.rev, cutCommand(f.takeId, umm + 1));
  assert.throws(() => undoAiPass(f.db, f.id, mine.rev), (e) => e.status === 409 && /Use Reset/.test(e.message));
  assert.equal(getEditorDraft(f.db, f.id).rev, mine.rev);
});
