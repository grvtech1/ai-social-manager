// R5 P5a: the pure model behind the suggestions panel (public/js/editor-suggest-model.js): no browser, no network.
// It turns the API shapes (GET /proposal, the P1 diff items) into card view-models, formats times, and maps error codes to
// plain messages. The diff items come from the real diffProjects on a real project, so the shapes cannot drift apart.
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/editor-suggest-model.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { diffProjects } from '../src/content/edit-diff/index.js';
import { EDITOR_SUGGEST as S } from '../public/js/strings.js';
import {
  SUGGEST_LIMITS, checkRequest, commandSummary, diffSummary, errorMessage, formatClock, formatDelta, formatRange, suggestionModel,
} from '../public/js/editor-suggest-model.js';
import * as model from '../public/js/editor-suggest-model.js';
const { POLL_LIMITS, pollDelay } = model; // the polling rule is read from the namespace so a missing export fails this test only
import { afterCommands, baseContext, baseProject, takeWords } from './edit-diff-helpers.js';

const drop = (lineId) => ({ type: 'line.decision', lineId, decision: 'drop' });
const itemOf = (index, extra = {}) => ({ index, kind: 'pace.set', why: 'A little faster', flags: [], command: { type: 'pace.set', speed: 1.03 }, ...extra });
const readyView = (items, extra = {}, state = 'ready') => ({
  id: 'job_1', status: 'succeeded', request: 'tighten it', at: '2026-11-25T10:00:00.000Z', state,
  proposal: { baseVersionId: 'v1', draftRev: 3, request: 'tighten it', items, skipped: [], reply: 'Here you go.', by: 'gemini', model: 'm', truncated: {}, ...extra },
});

test('limits: 3 to 400 characters, poll every 2 s, "taking longer" after 15 s', () => {
  assert.deepEqual({ ...SUGGEST_LIMITS }, { ASK_MIN: 3, ASK_MAX: 400, POLL_MS: 2000, SLOW_MS: 15000 });
});

test('checkRequest: trims, needs 3 to 400 characters, plain messages', () => {
  assert.deepEqual(checkRequest('  cut the slips  '), { ok: true, text: 'cut the slips' });
  for (const bad of ['', '  ', 'ab', '  a ', undefined, null, 42]) {
    const r = checkRequest(bad);
    assert.equal(r.ok, false, String(bad));
    assert.equal(r.message, S.requestShort);
  }
  assert.equal(checkRequest('abc').ok, true);
  assert.equal(checkRequest('x'.repeat(400)).ok, true);
  const long = checkRequest('x'.repeat(401));
  assert.deepEqual(long, { ok: false, message: S.requestLong });
});

test('formatClock: minutes, seconds and one decimal, never 0:60.0', () => {
  assert.equal(formatClock(12.4), '0:12.4');
  assert.equal(formatClock(0), '0:00.0');
  assert.equal(formatClock(65), '1:05.0');
  assert.equal(formatClock(59.96), '1:00.0');
  assert.equal(formatClock(-3), '0:00.0');
  assert.equal(formatClock(null), '');
  assert.equal(formatClock(Number.NaN), '');
});

test('formatRange: "about" only for estimated numbers, empty without a range', () => {
  assert.equal(formatRange({ from: 12.4, to: 13.1 }, false), '0:12.4 to 0:13.1');
  assert.equal(formatRange({ from: 12.4, to: 13.1 }, true), 'about 0:12.4 to 0:13.1');
  assert.equal(formatRange(null, true), '');
  assert.equal(formatRange({ from: 'x', to: 2 }, false), '');
});

test('formatDelta: signed seconds, "about" when estimated, empty when unknown', () => {
  assert.equal(formatDelta(-0.7, false), '-0.7 s');
  assert.equal(formatDelta(1.5, false), '+1.5 s');
  assert.equal(formatDelta(-0.7, true), 'about -0.7 s');
  assert.equal(formatDelta(0, true), '');
  assert.equal(formatDelta(null, true), '');
});

test('errorMessage: every server code has its own plain message, none says "undefined"', () => {
  const codes = ['suggest_not_enabled', 'suggest_refused', 'suggest_rate_limited', 'suggest_stale', 'suggest_used', 'suggest_unreadable', 'suggest_not_ready', 'suggest_no_longer_fits', 'suggest_no_ai', 'suggest_ai_failed'];
  const seen = new Set();
  for (const code of codes) {
    const m = errorMessage({ code, message: 'server words', details: {} });
    assert.ok(typeof m.text === 'string' && m.text.length > 10, code);
    assert.doesNotMatch(m.text, /undefined|null|\[object/, code);
    seen.add(m.text);
  }
  assert.equal(seen.size, codes.length, 'each code reads differently');
  assert.equal(errorMessage({ code: 'suggest_stale' }).text, S.errors.suggest_stale);
  assert.equal(errorMessage({ code: 'suggest_rate_limited' }).text, S.errors.suggest_rate_limited);
});

test('errorMessage: a refusal keeps the server sentence (it names the reason), others fall back to plain text', () => {
  assert.equal(errorMessage({ code: 'suggest_refused', message: 'Made in Stage/3D: change it there and import again' }).text, 'Made in Stage/3D: change it there and import again');
  assert.equal(errorMessage({ code: 'laptop_only', message: 'Only on the laptop.' }).text, 'Only on the laptop.');
  assert.equal(errorMessage({ code: 'weird', message: 'Choose the changes to use' }).text, 'Choose the changes to use');
  assert.equal(errorMessage({ code: 'weird' }).text, S.errors.fallback);
  assert.equal(errorMessage(null).text, S.errors.fallback);
  assert.equal(errorMessage({ status: 500, message: 'boom' }).text, 'boom'); // an API error with a message (a plain Error has none to trust: see the review test below)
});

test('errorMessage: what to do next per code', () => {
  assert.equal(errorMessage({ code: 'suggest_stale' }).next, 'ask');
  assert.equal(errorMessage({ code: 'suggest_used' }).next, 'ask');
  assert.equal(errorMessage({ code: 'suggest_unreadable' }).next, 'ask');
  assert.equal(errorMessage({ code: 'suggest_not_ready' }).next, 'wait');
  assert.equal(errorMessage({ code: 'suggest_ai_failed' }).next, 'retry');
  assert.equal(errorMessage({ code: 'suggest_rate_limited' }).next, 'none');
  assert.equal(errorMessage({ code: 'suggest_no_longer_fits' }).next, 'untick');
});

test('errorMessage: "no longer fits" lists each item with its reason, bad entries dropped', () => {
  const m = errorMessage({ code: 'suggest_no_longer_fits', details: { items: [{ index: 2, reason: 'Point 9 does not exist' }, { index: null, reason: 'Cuts the hook' }, { index: 'x', reason: 5 }, null] } });
  assert.deepEqual(m.items, [{ index: 2, reason: 'Point 9 does not exist' }, { index: null, reason: 'Cuts the hook' }]);
  assert.deepEqual(errorMessage({ code: 'suggest_no_longer_fits' }).items, []);
});

test('suggestionModel: no proposal, asking, failed', () => {
  assert.equal(suggestionModel(null).phase, 'none');
  assert.equal(suggestionModel({ status: 'none' }).phase, 'none');
  for (const status of ['queued', 'running', 'paused']) assert.equal(suggestionModel({ id: 'j', status }).phase, 'asking', status);
  const failed = suggestionModel({ id: 'j', status: 'failed', error: 'The AI said no' });
  assert.equal(failed.phase, 'failed');
  assert.equal(failed.detail, 'The AI said no');
  assert.equal(suggestionModel({ id: 'j', status: 'cancelled' }).phase, 'failed');
  assert.equal(suggestionModel({ id: 'j', status: 'succeeded', state: 'ready' }).phase, 'failed', 'a ready proposal without a body is unreadable');
});

test('suggestionModel: stale, accepted and skipped carry no cards', () => {
  for (const state of ['stale', 'accepted', 'skipped']) {
    const m = suggestionModel(readyView([itemOf(0)], {}, state));
    assert.equal(m.phase, state);
    assert.deepEqual(m.cards, []);
  }
});

test('suggestionModel: a ready proposal is cards in index order, none ticked, a summary with counts', () => {
  const m = suggestionModel(readyView([itemOf(2, { why: 'third' }), itemOf(0, { why: 'first' }), itemOf(1, { why: 'second' })], { skipped: [{ index: 3, reason: 'Point 9 does not exist', kind: 'scene.layout', target: 'P9' }] }));
  assert.equal(m.phase, 'ready');
  assert.deepEqual(m.cards.map((c) => c.index), [0, 1, 2]);
  assert.deepEqual(m.cards.map((c) => c.why), ['first', 'second', 'third']);
  assert.ok(m.cards.every((c) => !('checked' in c)), 'nothing is ticked by default');
  assert.equal(m.summary, '3 changes suggested, 1 skipped');
  assert.deepEqual(m.skipped, [{ label: 'Layout', reason: 'Point 9 does not exist' }]);
  assert.equal(m.request, 'tighten it');
});

test('suggestionModel: summary wording for one, none, and only skipped', () => {
  assert.equal(suggestionModel(readyView([itemOf(0)])).summary, '1 change suggested');
  const none = suggestionModel(readyView([], { skipped: [{ index: null, reason: 'Not a change I can make', kind: null, target: null }] }));
  assert.equal(none.summary, 'No changes suggested, 1 skipped');
  assert.deepEqual(none.skipped, [{ label: '', reason: 'Not a change I can make' }]);
  assert.equal(none.reply, 'Here you go.');
  assert.equal(suggestionModel(readyView([])).summary, 'No changes suggested');
});

test('suggestionModel: items with a bad index are dropped, why is plain text and capped', () => {
  const m = suggestionModel(readyView([itemOf(0), itemOf(-1), itemOf(1.5), itemOf('2'), { ...itemOf(5), why: 'w'.repeat(500) }, { ...itemOf(6), why: 42 }]));
  assert.deepEqual(m.cards.map((c) => c.index), [0, 5, 6]);
  assert.equal(m.cards[1].why.length, 200);
  assert.equal(m.cards[2].why, '42');
});

test('suggestionModel: a note appears when the AI saw only part of a long video', () => {
  assert.equal(suggestionModel(readyView([itemOf(0)])).notes.length, 0);
  assert.deepEqual(suggestionModel(readyView([itemOf(0)], { truncated: { words: true } })).notes, [S.truncatedNote]);
});

test('commandSummary: all ten kinds the AI may use read as plain English with real numbers', () => {
  const cases = [
    [{ type: 'line.decision', lineId: 's2:1', decision: 'drop' }, /Leave this line out/],
    [{ type: 'line.decision', lineId: 's2:1', decision: 'leave' }, /Go on without this line/],
    [{ type: 'take.exclude', takeId: 't1', firstWord: 25, lastWord: 26 }, /Cut words 26 to 27/],
    [{ type: 'trim.atWord', sceneIndex: 1, wordIndex: 4, side: 'end' }, /Trim point 2.*end.*word 5/],
    [{ type: 'caption.override', cueIndex: 0, text: 'Gemini is the free AI' }, /Caption 1 .*Gemini is the free AI/],
    [{ type: 'scene.layout', sceneId: 'p4', layout: 'split' }, /layout.*Half screen/i],
    [{ type: 'pace.set', speed: 1.03 }, /Pace.*1\.03x/],
    [{ type: 'pauses.set', face: 1.1, broll: 0.9 }, /Pauses.*1\.10x.*0\.90x/],
    [{ type: 'music.set', volumeDb: -20 }, /Music level.*10%/],
    [{ type: 'sfx.set', enabled: false }, /Sound effects.*off/i],
    [{ type: 'point.move', sceneId: 'p3', toIndex: 1 }, /Move a point to position 2/],
  ];
  for (const [command, pattern] of cases) assert.match(commandSummary(command), pattern, command.type);
  assert.equal(commandSummary({ type: 'something.else' }), S.changeFallback);
  assert.equal(commandSummary(null), S.changeFallback);
});

test('a caption text edit always carries the "check against voice" flag, once', () => {
  const m = suggestionModel(readyView([
    itemOf(0, { kind: 'caption.override', command: { type: 'caption.override', cueIndex: 0, text: 'Hi' }, flags: [] }),
    itemOf(1, { kind: 'caption.override', command: { type: 'caption.override', cueIndex: 1, text: 'Hi' }, flags: ['check against voice'] }),
    itemOf(2),
  ]));
  assert.deepEqual(m.cards.map((c) => c.flags), [[S.checkVoice], [S.checkVoice], []]);
});

// ---- real P1 diff items -------------------------------------------------------------------------------------------------
const before = baseProject();
const after = afterCommands(
  before,
  drop('s2:1'),
  { type: 'scene.layout', sceneId: 's4', layout: 'split' },
  { type: 'music.set', volumeDb: -26 },
  { type: 'pace.set', speed: 1.03 },
  { type: 'pauses.set', face: 1.1 },
  [{ type: 'take.exclude', takeId: 'tk_b', firstWord: 4, lastWord: 7 }, { takeWords: takeWords(48), takeLimit: 24 }],
);
const real = diffProjects(before, after, baseContext());
const byKind = (kind) => real.filter((i) => i.kind === kind);

test('diffSummary on real diff items: every kind gives a title and lines, no raw keys, no "undefined"', () => {
  assert.ok(real.length >= 6, 'the fixture changes enough kinds');
  for (const item of real) {
    const s = diffSummary(item);
    assert.ok(s.title && s.title.length > 2, item.id);
    assert.ok(s.lines.length >= 1, item.id);
    for (const line of s.lines) assert.doesNotMatch(line, /undefined|null|\[object|labelKey|diff\./, `${item.id}: ${line}`);
  }
});

test('diffSummary: a cut shows the take clock, the old video range, the length change, and marks new-clock numbers "about"', () => {
  const cut = byKind('cut').find((i) => i.takeRange);
  const s = diffSummary(cut);
  assert.match(s.lines.join(' | '), /take/i);
  assert.match(s.lines.join(' | '), /\d:\d\d\.\d/);
  if (cut.deltaSeconds) assert.match(s.lines.join(' | '), new RegExp(`${cut.estimated ? 'about ' : ''}[-+]\\d`));
  assert.equal(s.estimated, cut.estimated);
});

test('diffSummary: the old range is kept for "Play old" only when there is one', () => {
  const withRange = real.find((i) => i.oldRange && ['cut', 'layout'].includes(i.kind));
  assert.ok(withRange, 'the fixture has a render clock');
  for (const whole of ['audio', 'timing', 'length']) assert.equal(diffSummary(byKind(whole)[0]).oldRange, null, `${whole} covers the whole video: nothing to play`);
  assert.deepEqual(diffSummary(withRange).oldRange, withRange.oldRange);
  assert.equal(diffSummary({ ...withRange, oldRange: null }).oldRange, null);
  assert.equal(diffSummary({ ...withRange, oldRange: { from: 5, to: 4 } }).oldRange, null, 'a backwards range is not played');
});

test('diffSummary: layout, audio, timing and length lines say before and after', () => {
  assert.match(diffSummary(byKind('layout')[0]).lines.join(' '), /Face.*Half screen|Half screen/);
  assert.match(diffSummary(byKind('audio')[0]).lines.join(' '), /Music level.*%.*to.*%/);
  const timing = byKind('timing').map((i) => diffSummary(i).lines.join(' ')).join(' | ');
  assert.match(timing, /Pace.*1\.00x.*1\.03x/);
  const length = diffSummary(byKind('length')[0]).lines.join(' ');
  assert.match(length, /Video length.*about/);
});

test('diffSummary: caption text words come as removed / added and the item asks for a voice check', () => {
  const item = {
    id: 'c', kind: 'captions_text', labelKey: 'diff.captions.text', cueIndex: 4, command: 'caption.override', before: { text: 'Gemni is free', startMs: 21000, endMs: 22000 }, after: { text: 'Gemini is free', startMs: 21000, endMs: 22000 },
    words: [{ op: 'removed', text: 'Gemni' }, { op: 'added', text: 'Gemini' }, { op: 'same', text: 'is' }, { op: 'same', text: 'free' }], checkAgainstVoice: true, oldRange: { from: 21, to: 22 }, newRange: null, estimated: false,
  };
  const s = diffSummary(item);
  assert.deepEqual(s.words, item.words);
  assert.equal(s.checkAgainstVoice, true);
  assert.match(s.lines.join(' '), /Caption 5/);
});

test('diffSummary: unknown kinds and broken input never throw', () => {
  for (const bad of [null, undefined, 5, {}, { kind: 'zzz' }, { kind: 'cut', words: 'no', before: 7 }]) {
    const s = diffSummary(bad);
    assert.ok(Array.isArray(s.lines) && typeof s.title === 'string');
  }
});

test('a card with a diff uses it (old range, voice flag); a card without one falls back to the command', () => {
  const diff = real.filter((i) => i.kind === 'cut' && i.oldRange);
  const m = suggestionModel(readyView([itemOf(0, { diff }), itemOf(1)]));
  assert.deepEqual(m.cards[0].oldRange, diff[0].oldRange);
  assert.ok(m.cards[0].lines.length >= 1);
  assert.equal(m.cards[1].oldRange, null);
  assert.match(m.cards[1].title, /Pace.*1\.03x/);
});

test('the model never changes what it is given', () => {
  const view = readyView([itemOf(1, { diff: real.slice(0, 3) }), itemOf(0)], { skipped: [{ index: 2, reason: 'r', kind: 'pace.set', target: null }] });
  const copy = structuredClone(view);
  suggestionModel(view);
  diffSummary(real[0]);
  assert.deepEqual(view, copy);
});

test('strings: plain English only (ASCII, no Hinglish words)', () => {
  const all = JSON.stringify(S);
  assert.doesNotMatch(all, /[^\x20-\x7e]/, 'ASCII only');
  assert.doesNotMatch(all, /\b(haan|nahi|karo|hatao|jaari|kya|kaise|ab|abhi)\b/i);
  assert.equal(S.appliedMessage, 'Applied to your draft. Nothing is rendered or published.');
  assert.equal(S.freeLabel, 'Uses free Gemini');
});

// ---- the panel can only reach the four proposal routes (read from its source) ----------------------------------------
test('the panel source calls only the four proposal routes and never apply, render, approve or publish', async () => {
  const { readFileSync } = await import('node:fs');
  const files = ['../public/js/views/editor-suggest.js', '../public/js/views/editor-diff-card.js', '../public/js/editor-suggest-model.js', '../public/js/editor-diff-lines.js'];
  const sources = files.map((f) => readFileSync(new URL(f, import.meta.url), 'utf8'));
  const routes = [...sources[0].matchAll(/api\('(GET|POST)', this\.url\('([^']+)'\)/g)].map((m) => `${m[1]} ${m[2]}`).sort();
  assert.deepEqual(routes, ['GET proposal', 'GET proposal', 'GET proposal', 'POST proposal/accept', 'POST proposal/skip', 'POST propose']);
  assert.equal([...sources[0].matchAll(/\bapi\(/g)].length, routes.length, 'every api() call is one of those');
  for (const source of sources) assert.doesNotMatch(source.replace(/\/\/.*$/gm, ''), /fetch\(|regenerate|\/apply|approv|publish|addVersion|XMLHttpRequest|innerHTML\s*=|insertAdjacentHTML|document\.write/);
});

// ---- lead's review requirements: word-level caption edits, the heading word ------------------------------------------
test('the panel heading says "Suggestions", the word the chat reply uses', () => {
  assert.equal(S.heading, 'Suggestions');
});

test('a caption text edit shows the whole old and new wording as well as the changed words', () => {
  const item = {
    id: 'c', kind: 'captions_text', labelKey: 'diff.captions.text', cueIndex: 4, command: 'caption.override', before: { text: 'We are hiring now', startMs: 21000, endMs: 22000 }, after: { text: 'We are firing now', startMs: 21000, endMs: 22000 },
    words: [{ op: 'same', text: 'We' }, { op: 'same', text: 'are' }, { op: 'removed', text: 'hiring' }, { op: 'added', text: 'firing' }, { op: 'same', text: 'now' }], checkAgainstVoice: true, oldRange: null, newRange: null, estimated: false,
  };
  const s = diffSummary(item);
  assert.ok(s.lines.includes('Before: "We are hiring now"'), s.lines.join(' | '));
  assert.ok(s.lines.includes('After: "We are firing now"'), s.lines.join(' | '));
  assert.deepEqual(s.words.filter((w) => w.op !== 'same').map((w) => `${w.op}:${w.text}`), ['removed:hiring', 'added:firing']);
  assert.equal(s.checkAgainstVoice, true);
});

test('a caption edit with no old wording from the server says so and keeps the voice flag', () => {
  const m = suggestionModel(readyView([itemOf(0, { kind: 'caption.override', command: { type: 'caption.override', cueIndex: 0, text: 'We are firing now' }, flags: ['check against voice'] })]));
  assert.ok(m.cards[0].lines.includes(S.captionNoOld));
  assert.match(m.cards[0].title, /Caption 1 reads: "We are firing now"/);
  assert.deepEqual(m.cards[0].flags, [S.checkVoice]);
});

// ---- review fixes: only the API's own errors speak, server strings are looked up safely, long word lists say so -----------
test('errorMessage: only an API error (it has a status or a code) may use its own message; a network error gets the plain sentence', () => {
  assert.equal(errorMessage(new TypeError('Failed to fetch')).text, S.errors.fallback);
  assert.equal(errorMessage(new Error('boom')).text, S.errors.fallback);
  assert.equal(errorMessage({ message: 'x' }).text, S.errors.fallback);
  assert.equal(errorMessage({ status: 500, message: 'The server said no' }).text, 'The server said no');
  assert.equal(errorMessage({ status: 0, message: 'Upload failed' }).text, 'Upload failed');
});

test('server strings that are names of Object.prototype members print the fallback, never a function or "[object Object]"', () => {
  for (const key of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    const s = diffSummary({ kind: key, labelKey: key, field: 'x' });
    assert.equal(s.kind, 'other', key);
    assert.equal(s.title, S.diffTitles.other, key);
    assert.ok(s.lines.every((l) => typeof l === 'string' && !/function|\[object/.test(l)), `${key}: ${s.lines}`);
    assert.equal(commandSummary({ type: key }), S.changeFallback, key);
    const card = suggestionModel(readyView([itemOf(0, { kind: key, command: { type: key }, diff: undefined })])).cards[0];
    assert.equal(card.kindLabel, S.kinds.other, key);
    assert.equal(card.title, S.changeFallback, key);
    const skipped = suggestionModel(readyView([itemOf(0)], { skipped: [{ index: 1, reason: 'r', kind: key }] })).skipped[0];
    assert.equal(skipped.label, '', key);
  }
  assert.equal(diffSummary({ kind: 'layout', labelKey: 'diff.layout.scene', field: 'layout', before: { layout: 'constructor' }, after: { layout: 'face' } }).lines.join(' ').includes('function'), false);
});

test('more than 40 words: the summary counts the rest (moreWords), exactly 40 shows none', () => {
  const words = (n) => Array.from({ length: n }, (_, i) => ({ text: `w${i}`, op: 'same' }));
  const item = (n) => ({ kind: 'captions_text', labelKey: 'diff.captions.text', cueIndex: 0, words: words(n) });
  assert.equal(diffSummary(item(45)).words.length, 40);
  assert.equal(diffSummary(item(45)).moreWords, 5);
  assert.equal(diffSummary(item(40)).moreWords, 0);
  assert.equal(diffSummary({}).moreWords, 0);
  assert.equal(suggestionModel(readyView([itemOf(0, { diff: [item(45)] })])).cards[0].moreWords, 5);
  assert.equal(S.moreWords.replace('{n}', 5), '+5 more words');
});

test('pollDelay: every 2 s, then every 5 s once 30 s have passed; the cap is 5 minutes', () => {
  assert.deepEqual({ ...POLL_LIMITS }, { CAP_MS: 300000, BACKOFF_AFTER_MS: 30000, SLOW_POLL_MS: 5000 });
  assert.equal(pollDelay(0), 2000);
  assert.equal(pollDelay(29999), 2000);
  assert.equal(pollDelay(30000), 5000);
  assert.equal(pollDelay(200000), 5000);
  assert.equal(pollDelay(10, { pollMs: 50, backoffAfterMs: 100, slowPollMs: 400 }), 50);
  assert.equal(pollDelay(100, { pollMs: 50, backoffAfterMs: 100, slowPollMs: 400 }), 400);
});
