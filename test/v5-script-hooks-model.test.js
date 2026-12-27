// App v5 P1B (PR B4): the hooks panel's rules. Pure: "3 of 4 checks" (there is no score number yet), which card is on, the AI PICK note
// (Undo only when there is something to undo), and the "needs a new OK" strip when the video is approved.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromLooks } from '../public/v5/features/script/script.data.js';
import { hookAdvice, hookCards, hookNext, hookNote, needsOk, hookUndoNeedsOk, hookConfirm, hookResult } from '../public/v5/features/script/hooks.model.js';

const DATA = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-script-looks.json', import.meta.url), 'utf8')).data;
const state = (over = {}, approval) => fromLooks({ ...DATA, ...over }, approval);

test('hookCards: the 3 hooks with their words, one reason line and "N of M checks" where the mock has a score', () => {
  const cards = hookCards(state());
  assert.equal(cards.length, 3);
  assert.deepEqual(cards.map((c) => c.checks), ['4 of 4 checks', '3 of 4 checks', '2 of 4 checks']);
  assert.equal(cards[0].text, 'Gemini ab aapka kaam khud karega? Free mein.');
  assert.equal(cards[1].why, 'Good, but "assistant" is vague.');
});

test('hookCards: the card that is on follows `chosen`, and only one is on', () => {
  assert.deepEqual(hookCards(state()).map((c) => c.on), [true, false, false]);
  const hooks = DATA.hooks.map((h, i) => ({ ...h, chosen: i === 2 }));
  assert.deepEqual(hookCards(state({ hooks })).map((c) => c.on), [false, false, true]);
});

test('hookCards: no check numbers from the server gives no check line; the over-time flag is carried with a plain sentence', () => {
  const hooks = DATA.hooks.map((h) => ({ ...h, checksPassed: null, checksTotal: null }));
  assert.deepEqual(hookCards(state({ hooks })).map((c) => c.checks), ['', '', '']);
  const cards = hookCards(state());
  assert.deepEqual(cards.map((c) => c.overTime), [false, false, true]);
  assert.equal(cards[2].overTimeText, 'Too long for the first 3 seconds');
  assert.equal(cards[0].overTimeText, '');
});

test('hookCards: each card says whether picking it asks first (any card but the one in use, when the video is approved)', () => {
  assert.deepEqual(hookCards(state()).map((c) => c.asks), [false, false, false]);
  assert.deepEqual(hookCards(state({}, { approved: true })).map((c) => c.asks), [false, true, true]);
});

test('hookNote: the AI PICK reason; an Undo id only when the server gave one', () => {
  assert.deepEqual(hookNote(state()), { reason: 'Famous name first, then a promise. Same shape as your best video.', undoId: null });
  const withUndo = state({ hookPick: { reason: 'The AI swapped to a hook that passes the checks.', undoId: 'pck_hookpick0001' } });
  assert.deepEqual(hookNote(withUndo), { reason: 'The AI swapped to a hook that passes the checks.', undoId: 'pck_hookpick0001' });
  assert.equal(hookNote(state({ hookPick: null })), null, 'he chose it himself: no note');
  assert.equal(hookNote(state({ hookPick: { reason: '', undoId: null } })), null, 'no reason, no note');
});

test('needsOk: only another hook than the one in use, and only when the video is approved', () => {
  assert.equal(needsOk(state(), 1), false);
  assert.equal(needsOk(state({}, { approved: true }), 1), true);
  assert.equal(needsOk(state({}, { approved: true }), 0), false, 'the hook in use: nothing is saved');
});

test('hookUndoNeedsOk: Undo of an AI hook pick is a new version too (approval revoked, render queued), so it asks first when the video is approved', () => {
  const pick = { reason: 'The AI swapped the hook.', undoId: 'pck_hookpick0001' };
  assert.equal(hookUndoNeedsOk(state({ hookPick: pick }, { approved: true })), true);
  assert.equal(hookUndoNeedsOk(state({ hookPick: pick }, { approved: true, scheduled: true })), true);
  assert.equal(hookUndoNeedsOk(state({ hookPick: pick })), false, 'not approved: nothing is taken away');
  assert.equal(hookUndoNeedsOk(state({}, { approved: true })), false, 'no Undo id, no Undo');
  assert.equal(hookUndoNeedsOk(state({ hookPick: null }, { approved: true })), false);
});

test('hookConfirm: approved -> "needs a new OK"; scheduled adds "Your scheduled post will stop."; not approved -> no strip', () => {
  assert.equal(hookConfirm(state()), null);
  const ok = hookConfirm(state({}, { approved: true }));
  assert.equal(ok.title, 'Changing the hook needs a new OK');
  assert.equal(ok.why, 'Saving this hook needs a new OK.');
  assert.deepEqual([ok.yes, ok.no], ['Change the hook', 'Keep this hook']);
  const scheduled = hookConfirm(state({}, { approved: true, scheduled: true }));
  assert.equal(scheduled.why, 'Saving this hook needs a new OK. Your scheduled post will stop.');
});

test('hookResult: what the screen says after hooks/choose answers', () => {
  assert.equal(hookResult({ unchanged: true }), 'This hook is in use already.');
  assert.equal(hookResult({ unchanged: false, approvalRevoked: true, waitingFor: null }), 'Hook changed. The video needs a new OK and is being made again.');
  assert.equal(hookResult({ unchanged: false, approvalRevoked: false, waitingFor: null }), 'Hook changed. The video is being made again.');
  assert.equal(hookResult({ unchanged: false, approvalRevoked: false, waitingFor: 'your recording' }), 'Hook changed. The video is made once your recording is there.');
  assert.equal(hookResult({ unchanged: false, approvalRevoked: true, waitingFor: 'your recording' }), 'Hook changed. The video needs a new OK and is made once your recording is there.');
  assert.equal(hookResult(null), 'Hook changed.');
});

test('the models are frozen and leave the state alone', () => {
  const s = state();
  const cards = hookCards(s);
  assert.ok(Object.isFrozen(cards) && Object.isFrozen(cards[0]));
  assert.equal(s.hooks[0].chosen, true);
});

// ---- A6: a hook card shows the line that answers it; an option with no evidence says so, and when none has any, what to do next ----
const WHY = { true: null, false: 'figure_unsupported' };
const withAnswers = (flags, whys = []) => DATA.hooks.map((h, i) => ({ ...h, answer: flags[i] ? `Line ${i + 1} answers it.` : null, supported: flags[i], why: flags[i] ? null : whys[i] ?? WHY.false }));
const OLD = (hooks) => hooks.map(({ answer, supported, why, ...old }) => old);

test('hookCards: a card carries its answer line and whether it is supported; data from before this check counts as supported', () => {
  const cards = hookCards(state({ hooks: withAnswers([true, false, true]) }));
  assert.deepEqual(cards.map((c) => c.supported), [true, false, true]);
  assert.equal(cards[0].answer, 'Line 1 answers it.');
  assert.equal(cards[1].answer, '');
  assert.deepEqual(cards.map((c) => c.nextAction), [null, 'capture_evidence', null]);
  assert.equal(cards[1].unsupportedText, 'No source backs the number in this hook yet.');
  assert.equal(cards[0].unsupportedText, '');
  assert.deepEqual(hookCards(state({ hooks: OLD(DATA.hooks) })).map((c) => c.supported), [true, true, true], 'old answers have no field: nothing is flagged');
});

test('hookCards: a hook no line answers is not blamed on the source: its own plain note and no "add the source" action', () => {
  const cards = hookCards(state({ hooks: withAnswers([false, false, true], ['no_answer', 'figure_unsupported']) }));
  assert.equal(cards[0].unsupportedText, 'No line of the script answers this hook yet.');
  assert.equal(cards[0].nextAction, null);
  assert.equal(cards[1].unsupportedText, 'No source backs the number in this hook yet.');
  assert.equal(cards[1].nextAction, 'capture_evidence');
});

test('hookNext: the "add the source" step only when no hook is supported and a figure has no source', () => {
  const none = 'None of these hooks has a source line behind it. Add the source, then pick again.';
  assert.deepEqual(hookNext(state({ hooks: withAnswers([false, false, false]) })), { action: 'capture_evidence', line: none });
  assert.deepEqual(hookNext(state({ hooks: withAnswers([false, false, false], ['no_answer', 'figure_unsupported', 'no_answer']) })), { action: 'capture_evidence', line: none });
  assert.deepEqual(hookNext(state({ hooks: withAnswers([false, false, false], ['no_answer', 'no_answer', 'no_answer']) })), { action: null, line: 'Add a line that answers the hook, or pick another hook.' });
  assert.equal(hookNext(state({ hooks: withAnswers([false, true, false]) })), null);
  assert.equal(hookNext(state({ hooks: OLD(DATA.hooks) })), null, 'no field from the server: no next step');
  assert.equal(hookNext(state()), null, 'the fixture has two supported hooks');
  assert.equal(hookNext(state({ hooks: [] })), null, 'no hooks: the empty line is shown instead');
});

// Release 11: the writer picks a hook by judgment, the app's checks are rules. When they disagree one line says which to take and why.
const marks = (passed, over = {}) => DATA.hooks.map((h, i) => ({ ...h, chosen: i === 0, checksPassed: passed[i], checksTotal: 4, supported: true, why: null, misses: i === 0 ? ['hook.formula', 'hook.early_value'] : [], ...over[i] }));
const PICKED = Object.freeze({ reason: 'It starts with the viewer.', undoId: null });

test('the AI pick passes fewer checks than another: the line says which to take and what the pick misses, and that card is marked', () => {
  const s = state({ hooks: marks([2, 3, 4]), hookPick: PICKED });
  const advice = hookAdvice(s);
  assert.equal(advice.take, 2);
  assert.equal(advice.text, 'Take the one marked Better take: it passes 4 checks, this one 2. Missing here: a known opening, something useful early.');
  assert.deepEqual(hookCards(s).map((c) => c.take), [false, false, true]);
});

test('the ones that pass more are not answered by the script: the line says keep the pick', () => {
  const unanswered = { supported: false, why: 'no_answer' };
  const s = state({ hooks: marks([2, 2, 4], { 2: unanswered }), hookPick: PICKED });
  assert.equal(hookAdvice(s).take, null);
  assert.match(hookAdvice(s).text, /^Keep this hook: your script answers it, not the ones with more checks\. This one passes 2 of 4\. Missing here: /);
  assert.deepEqual(hookCards(s).map((c) => c.take), [false, false, false]);
});

test('"your script answers it" is only said when that is so', () => {
  const figure = { supported: false, why: 'figure_unsupported' };
  const noSource = hookAdvice(state({ hooks: marks([2, 2, 4], { 2: figure }), hookPick: PICKED }));
  assert.equal(noSource.take, null);
  assert.match(noSource.text, /^Keep this hook: the ones with more checks have a number without a source, or no answer in your script\. This one passes 2 of 4\./);
  assert.equal(hookAdvice(state({ hooks: marks([2, 2, 4], { 0: { supported: false, why: 'no_answer' }, 2: figure }), hookPick: PICKED })), null, 'the pick is not supported either: nothing says to keep it');
});

test('no line when the two marks agree, when he chose the hook himself, or with no check numbers', () => {
  assert.equal(hookAdvice(state({ hooks: marks([4, 4, 2]), hookPick: PICKED })), null);
  assert.equal(hookAdvice(state({ hooks: marks([2, 3, 4]), hookPick: null })), null);
  assert.equal(hookAdvice(state({ hooks: DATA.hooks.map((h) => ({ ...h, checksPassed: null, checksTotal: null })), hookPick: PICKED })), null);
});
