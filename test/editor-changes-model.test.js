// R5 P5b: the pure model behind the Changes log (public/js/editor-changes-model.js): labels, who, order, the lazy step detail,
// the stale (409) rule, the go-back loop (against a mock API, with a conflict), and the step ticks. No DOM, no network.
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/editor-changes-model.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { EDITOR_CHANGES as C, EDITOR_SUGGEST as S } from '../public/js/strings.js';
import {
  actionLabel, changesModel, detailModel, errorText, goBackCount, isStale, relativeTime, runGoBack, stepDone, whoOf,
} from '../public/js/editor-changes-model.js';

const NOW = Date.parse('2026-11-25T12:00:00Z');
const step = (over = {}) => ({ type: 'caption.override', at: '2026-11-25T11:50:00Z', applied: true, by: 'owner', why: null, commandKinds: ['caption.override'], ...over });
const draftOf = (history, over = {}) => ({ rev: 7, canUndo: history.some((h) => h?.applied), canRedo: history.some((h) => h && !h.applied), history, ...over });

test('actionLabel: one kind, several kinds, repeats, unknown and empty', () => {
  assert.equal(actionLabel(['caption.override']), C.actions['caption.override']);
  assert.equal(actionLabel(['caption.override', 'caption.override', 'caption.override']), `3 changes: ${C.actions['caption.override']}`);
  assert.equal(actionLabel(['line.decision', 'music.set']), `2 changes: ${C.actions['line.decision']}, ${C.actions['music.set']}`);
  assert.equal(actionLabel(['zzz.unknown']), S.changeFallback);
  assert.equal(actionLabel([]), S.changeFallback);
  assert.equal(actionLabel(undefined), S.changeFallback);
  assert.equal(actionLabel('caption.override'), S.changeFallback, 'a string is not a list');
});

test('actionLabel: a long batch names at most three actions', () => {
  const kinds = ['line.decision', 'music.set', 'pace.set', 'sfx.set', 'point.move'];
  const label = actionLabel(kinds);
  assert.match(label, /^5 changes: /);
  assert.equal(label.split(', ').length, 3);
  assert.ok(label.endsWith('…'));
});

test('whoOf: owner, rules, ai; anything else is the owner (old rows)', () => {
  assert.deepEqual(whoOf('owner'), { key: 'owner', text: 'You' });
  assert.deepEqual(whoOf('rules'), { key: 'rules', text: 'Rules' });
  assert.deepEqual(whoOf('ai'), { key: 'ai', text: 'AI suggestion' });
  assert.deepEqual(whoOf(undefined), { key: 'owner', text: 'You' });
  assert.deepEqual(whoOf('system'), { key: 'owner', text: 'You' });
});

test('relativeTime: just now, minutes, hours, the date after two days, empty when unreadable', () => {
  assert.equal(relativeTime('2026-11-25T11:59:40Z', NOW), C.time.now);
  assert.equal(relativeTime('2026-11-25T12:30:00Z', NOW), C.time.now, 'a clock a little ahead is "just now"');
  assert.equal(relativeTime('2026-11-25T11:50:00Z', NOW), '10 min ago');
  assert.equal(relativeTime('2026-11-25T09:00:00Z', NOW), '3 h ago');
  assert.equal(relativeTime('2026-11-20T09:00:00Z', NOW), '2026-11-20');
  assert.equal(relativeTime('not a date', NOW), '');
  assert.equal(relativeTime(undefined, NOW), '');
});

test('changesModel: newest first, each row keeps its server index, who, why and the applied flag', () => {
  const history = [
    step({ by: 'ai', why: 'The word matlab is said twice', commandKinds: ['line.decision', 'line.decision'], at: '2026-11-25T09:00:00Z' }),
    step({ commandKinds: ['music.set'], at: '2026-11-25T11:00:00Z' }),
    step({ applied: false, commandKinds: ['pace.set'], by: 'rules', why: 'Pace: 1.03x', at: '2026-11-25T11:50:00Z' }),
  ];
  const model = changesModel(draftOf(history), { now: NOW });
  assert.deepEqual(model.rows.map((r) => r.index), [2, 1, 0], 'newest first');
  assert.equal(model.total, 3);
  assert.equal(model.canRedo, true);
  assert.equal(model.rev, 7);
  const [undone, mine, ai] = model.rows;
  assert.equal(undone.applied, false);
  assert.equal(undone.who, 'Rules');
  assert.equal(undone.why, 'Pace: 1.03x');
  assert.equal(undone.label, C.actions['pace.set']);
  assert.equal(mine.who, 'You');
  assert.equal(mine.why, '', 'an old row has no why');
  assert.equal(mine.timeText, '1 h ago');
  assert.equal(ai.who, 'AI suggestion');
  assert.equal(ai.whoKey, 'ai');
  assert.equal(ai.label, `2 changes: ${C.actions['line.decision']}`);
});

test('changesModel: old rows (no commandKinds, no by, no why) fall back to the type and to You', () => {
  const model = changesModel(draftOf([{ type: 'music.set', at: '2026-11-25T11:00:00Z', applied: true }]), { now: NOW });
  assert.equal(model.rows[0].label, C.actions['music.set']);
  assert.equal(model.rows[0].who, 'You');
  assert.equal(model.rows[0].why, '');
});

test('changesModel: empty log is an empty list; a draft without a history list is "not there" (null)', () => {
  assert.deepEqual(changesModel(draftOf([]), { now: NOW }).rows, []);
  assert.equal(changesModel(draftOf([]), { now: NOW }).total, 0);
  for (const bad of [null, undefined, {}, { rev: 1 }, { rev: 'x', history: [] }, { rev: 1, history: 'no' }, []]) assert.equal(changesModel(bad), null);
});

test('changesModel: why is cut to 200 characters and is returned as plain text (never markup)', () => {
  const hostile = `<img src=x onerror=alert(1)>${'a'.repeat(400)}`;
  const row = changesModel(draftOf([step({ why: hostile })]), { now: NOW }).rows[0];
  assert.equal(row.why.length, 200);
  assert.ok(row.why.startsWith('<img'), 'the model does not rewrite it: the view sets it as text');
});

test('changesModel: rows with a bad shape are skipped, and it never mutates its input', () => {
  const history = Object.freeze([Object.freeze(step()), null, 'x', Object.freeze(step({ commandKinds: ['music.set'] }))]);
  const input = Object.freeze(draftOf(history));
  const model = changesModel(input, { now: NOW });
  assert.deepEqual(model.rows.map((r) => r.index), [3, 0]);
  assert.equal(model.total, 2);
});

test('goBackCount: the applied steps from that step on; zero for an undone step', () => {
  const history = [step(), step(), step(), step({ applied: false }), step({ applied: false })];
  assert.equal(goBackCount(history, 0), 3);
  assert.equal(goBackCount(history, 1), 2);
  assert.equal(goBackCount(history, 2), 1);
  assert.equal(goBackCount(history, 3), 0);
  assert.equal(goBackCount(history, 9), 0);
  const rows = changesModel(draftOf(history), { now: NOW }).rows;
  assert.deepEqual(rows.map((r) => r.goBackCount), [0, 0, 1, 2, 3]);
  assert.equal(rows.find((r) => r.index === 2).goBackNote, C.goBackOne);
  assert.equal(rows.find((r) => r.index === 0).goBackNote, C.goBackMany.replace('{a}', '2'));
  assert.equal(rows.find((r) => r.index === 4).goBackNote, '', 'an undone step offers no go back');
});

test('stepDone: a step tick reads commandKinds (the whole batch), else the type of an old row', () => {
  const history = [step({ type: 'music.set', commandKinds: ['music.set', 'captions.set'], applied: true })];
  assert.equal(stepDone(history, 'captions'), true, 'a later command of a batch counts');
  assert.equal(stepDone(history, 'cut'), false);
  assert.equal(stepDone([{ type: 'captions.set', applied: true }], 'captions'), true, 'an old row has no commandKinds');
  assert.equal(stepDone([step({ type: 'captions.set', commandKinds: ['captions.set'], applied: false })], 'captions'), false, 'an undone step is not done');
  assert.equal(stepDone(undefined, 'captions'), false);
  assert.equal(stepDone([null, 'x'], 'captions'), false);
});

const cutItem = { id: 'a', kind: 'cut', labelKey: 'diff.cut.drop_line', sceneId: 's2', before: { text: 'x' }, after: { text: 'toh matlab matlab yeh' }, words: [{ text: 'matlab' }], deltaSeconds: -0.7, oldRange: { from: 9, to: 9.7 }, newRange: { from: 9, to: 9.1 }, estimated: true };
const capItem = { id: 'b', kind: 'captions_text', labelKey: 'diff.captions.text', cueIndex: 4, before: { text: 'Gemni', startMs: 21000 }, after: { text: 'Gemini', startMs: 21000 }, words: [{ op: 'removed', text: 'Gemni' }, { op: 'added', text: 'Gemini' }], oldRange: { from: 21, to: 22 }, newRange: null, estimated: false };

test('detailModel: one entry per diff item with plain lines, word runs, the estimate marker and a preview scene only with a new range', () => {
  const model = detailModel({ index: 1, rev: 7, summary: { total: 2, kinds: { cut: 1, captions_text: 1 }, items: [cutItem, capItem] } });
  assert.equal(model.items.length, 2);
  assert.equal(model.more, 0);
  assert.equal(model.estimated, true);
  assert.equal(model.empty, false);
  const [cut, cap] = model.items;
  assert.equal(cut.title, S.diffTitles['diff.cut.drop_line']);
  assert.ok(cut.lines.some((l) => /about/.test(l)), 'new-clock numbers say "about"');
  assert.deepEqual(cut.words, [{ op: 'removed', text: 'matlab' }]);
  assert.equal(cut.previewSceneId, 's2');
  assert.equal(cap.previewSceneId, null, 'no new range: no preview hook');
  assert.deepEqual(cap.words.map((w) => w.op), ['removed', 'added']);
});

test('detailModel: a step with no items says so; more than 20 items show 20 and a count; bad detail is null', () => {
  assert.equal(detailModel({ summary: { total: 0, kinds: {}, items: [] } }).empty, true);
  const many = Array.from({ length: 27 }, (_, i) => ({ ...capItem, id: `c${i}`, cueIndex: i }));
  const model = detailModel({ summary: { total: 27, kinds: {}, items: many } });
  assert.equal(model.items.length, 20);
  assert.equal(model.more, 7);
  for (const bad of [null, undefined, {}, { summary: null }, { summary: { items: 'x' } }]) assert.equal(detailModel(bad), null);
});

test('detailModel: an unknown video length is said plainly instead of "not set to ..."', () => {
  const unknown = { id: 'l', kind: 'length', labelKey: 'diff.length.total', lengthBefore: null, lengthAfter: null, lengthComplete: false, estimated: true };
  const known = { id: 'm', kind: 'length', labelKey: 'diff.length.total', lengthBefore: 52.1, lengthAfter: 49.9, lengthComplete: true, estimated: true };
  const model = detailModel({ summary: { total: 2, kinds: {}, items: [unknown, known] } });
  assert.deepEqual(model.items[0].lines, [C.lengthUnknown]);
  assert.ok(model.items[1].lines.some((l) => /52\.1 s/.test(l) && /about 49\.9 s/.test(l)));
});

test('detailModel: hostile strings stay plain strings (the view escapes them), and the input is not changed', () => {
  const hostile = { ...capItem, after: { text: '<img src=x onerror=alert(1)>', startMs: 1 }, words: [{ op: 'added', text: '<script>alert(1)</script>' }] };
  const detail = Object.freeze({ summary: Object.freeze({ total: 1, kinds: {}, items: Object.freeze([Object.freeze(hostile)]) }) });
  const model = detailModel(detail);
  assert.ok(model.items[0].lines.join(' ').includes('<img src=x onerror=alert(1)>'));
  assert.equal(model.items[0].words[0].text, '<script>alert(1)</script>');
});

test('isStale is true only for a 409; errorText is plain English by status', () => {
  assert.equal(isStale({ status: 409 }), true);
  assert.equal(isStale({ status: 500 }), false);
  assert.equal(isStale(null), false);
  assert.equal(errorText({ status: 409, message: 'This draft changed in another window' }), C.conflict);
  assert.equal(errorText({ status: 400, message: ' Send the revision of the draft you opened ' }), 'Send the revision of the draft you opened');
  assert.equal(errorText({}), C.failed);
  assert.equal(errorText(null), C.failed);
  assert.equal(errorText({ status: 500, message: 'x'.repeat(500) }).length, 300);
});

test('errorText: only an API error (a status or a code) may use its own message; a network error gets the plain sentence', () => {
  assert.equal(errorText(new TypeError('Failed to fetch')), C.failed);
  assert.equal(errorText(new Error('Load failed')), C.failed);
  assert.equal(errorText({ message: 'x' }), C.failed);
  assert.equal(errorText({ code: 'bad_rev', message: 'Send the revision' }), 'Send the revision');
});

test('actionLabel: a server string that is a name of Object.prototype ("constructor", "toString") is unknown, not a label', () => {
  for (const key of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    assert.equal(actionLabel([key]), S.changeFallback, key);
    assert.equal(actionLabel(['music.set', key]), `2 changes: ${C.actions['music.set']}`, key);
  }
  const row = changesModel({ rev: 1, history: [step({ type: 'toString', commandKinds: undefined })] }, { now: NOW }).rows[0];
  assert.equal(row.label, S.changeFallback);
  assert.equal(whoOf('constructor').key, 'owner');
});

/** A stand-in for POST /undo: the draft moves one step back each call; `failAt` (1-based call number) throws that error. */
function mockUndo({ rev = 7, steps = 3, failAt = 0, failWith = { status: 409 }, stuck = false } = {}) {
  const calls = [];
  const undo = async (sent) => {
    calls.push(sent);
    if (calls.length === failAt) throw failWith;
    const left = steps - calls.length;
    return { rev: stuck ? sent : sent + 1, canUndo: left > 0, history: [] };
  };
  return { undo, calls };
}

test('runGoBack: undoes `count` steps, each with the rev the last answer gave, and reports every step', async () => {
  const { undo, calls } = mockUndo();
  const seen = [];
  const out = await runGoBack({ undo, rev: 7, count: 3, onStep: (done, total) => seen.push([done, total]) });
  assert.deepEqual(calls, [7, 8, 9]);
  assert.deepEqual(seen, [[1, 3], [2, 3], [3, 3]]);
  assert.equal(out.done, 3);
  assert.equal(out.stopped, null);
  assert.equal(out.draft.rev, 10);
});

test('runGoBack: a conflict on the second call stops there, keeps what was done and names the error', async () => {
  const { undo, calls } = mockUndo({ failAt: 2, failWith: { status: 409, message: 'This draft changed in another window' } });
  const out = await runGoBack({ undo, rev: 7, count: 3 });
  assert.deepEqual(calls, [7, 8], 'no third call after a conflict');
  assert.equal(out.done, 1);
  assert.equal(out.stopped.status, 409);
  assert.equal(out.draft.rev, 8, 'the last good answer');
});

test('runGoBack: a conflict on the first call does nothing; a draft that does not move stops the loop', async () => {
  const first = await runGoBack({ ...mockUndo({ failAt: 1 }), rev: 7, count: 3 });
  assert.equal(first.done, 0);
  assert.equal(first.draft, null);
  assert.ok(first.stopped);
  const stuck = await runGoBack({ ...mockUndo({ stuck: true }), rev: 7, count: 3 });
  assert.equal(stuck.done, 0, 'the same rev back means nothing was undone');
  assert.ok(stuck.stopped);
});

test('runGoBack: a count of zero (or less) calls nothing', async () => {
  const { undo, calls } = mockUndo();
  const out = await runGoBack({ undo, rev: 7, count: 0 });
  assert.deepEqual(calls, []);
  assert.equal(out.done, 0);
  assert.equal(out.stopped, null);
});

test('actionLabel: the sound levels and the caption place buttons have their own plain names (not the generic line)', () => {
  assert.equal(actionLabel(['mix.set']), 'Change the sound levels');
  assert.equal(actionLabel(['caption.place']), 'Move the captions');
  assert.equal(actionLabel(['mix.set', 'caption.place']), '2 changes: Change the sound levels, Move the captions');
  assert.equal(S.kinds['mix.set'], 'Sound');
  assert.equal(S.kinds['caption.place'], 'Captions');
});
