// "Your lines" on the Takes screen: the model, the view and the presses, with made-up data. No DOM, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LINES } from '../public/v5/strings/en.takes-lines.js';
import { likeliestTake, linesModel, needsDraft, pressWord, startChoosing } from '../public/v5/features/takes/lines.model.js';
import { linesView } from '../public/v5/features/takes/lines.view.js';
import { createLinesActions } from '../public/v5/features/takes/lines.actions.js';

const strips = [{ id: 't1', label: 'Take 1' }, { id: 't2', label: 'Take 2' }];
const line = (id, text, more = {}) => ({ id, sceneId: id.split(':')[0], text, status: 'kept', takeId: 't1', start: 41, end: 46, ...more });
const MISSING = line('cta:1', 'Tell me what you do', { status: 'missing', takeId: null, start: 0, end: 0 });
const PLAN = { engine: 'lines', lines: [line('hook:1', 'A made up first line'), line('ctx:1', 'A second line', { status: 'dropped', decision: 'drop' }), MISSING] };
const SCENES = ['hook', 'ctx', 'cta'].map((sceneId, i) => ({ n: i + 1, sceneId, narration: 'A made up first line' }));
const answer = (plan = PLAN) => ({ plan, lines: SCENES });
const words = (text) => text.split(' ').map((t, index) => ({ index, text: t, start: index, end: index + 0.5 }));
const draft = (plan = PLAN, more = {}) => ({
  rev: 3, stale: false, dirty: false, project: { package: { takePlan: plan } },
  takes: [{ id: 't1', name: 'a.mp4', words: words('A made up first line') }, { id: 't2', name: 'b.mp4', words: words('so tell me what you do today') }], ...more,
});
const model = (more = {}) => linesModel({ answer: answer(), strips, ...more });
const view = (m, ui = {}) => String(linesView(m, { id: 'v1', busy: false, ...ui }));

test('the lines no take holds stand first, and each other line says where it comes from', () => {
  const m = model();
  assert.deepEqual(m.rows.map((r) => [r.n, r.state, r.from]), [[3, 'missing', LINES.noTake], [1, 'used', 'Take 1, 0:41 to 0:46'], [2, 'left', LINES.leftOut]]);
  assert.equal(m.summary, LINES.missingOne);
});

test('no choice of takes yet: no sheet', () => {
  assert.equal(linesModel({ answer: { plan: null, lines: [] }, strips }), null);
  assert.equal(linesView(null, {}), '');
});

test('what he changed in Edit shows over the saved choice and says it is not saved; a stale draft is not shown', () => {
  const changed = { ...PLAN, lines: [PLAN.lines[0], PLAN.lines[1], { ...MISSING, status: 'kept', takeId: 't2', start: 1, end: 5.5 }] };
  const row = model({ draft: draft(changed) }).rows.find((r) => r.id === 'cta:1');
  assert.deepEqual([row.state, row.from, row.inEdit], ['used', 'Take 2, 0:01 to 0:06', true]);
  const stale = model({ draft: draft(changed, { stale: true }) });
  assert.equal(stale.rows[0].state, 'missing');
  assert.match(view(stale), new RegExp(LINES.toEdit));
  assert.match(view(stale), /data-act="line-choose"[^>]*disabled/);
});

test('a choice made point by point is read only, with the way to record again', () => {
  const plan = { points: [{ sceneId: 'hook', takeId: null, start: 0, end: 0 }] };
  const m = linesModel({ answer: { plan, lines: [SCENES[0]] }, strips });
  assert.equal(m.pointOnly, true);
  const html = view(m);
  assert.doesNotMatch(html, /data-act="line-choose"/);
  assert.match(html, /#\/record\/v1\?line=hook/);
});

test('the draft is needed only when a line is not in the video', () => {
  assert.equal(needsDraft(PLAN), true);
  assert.equal(needsDraft({ engine: 'lines', lines: [PLAN.lines[0]] }), false);
  assert.equal(needsDraft({ points: [] }), false);
  assert.equal(needsDraft(null), false);
});

test('the first word, then the last; an earlier word or a third press starts over', () => {
  let c = startChoosing('cta:1', 't2');
  c = pressWord(c, 3);
  assert.deepEqual([c.first, c.last], [3, null]);
  assert.deepEqual([pressWord(c, 1).first, pressWord(c, 1).last], [1, null]);
  c = pressWord(c, 5);
  assert.deepEqual([c.first, c.last], [3, 5]);
  assert.deepEqual([pressWord(c, 4).first, pressWord(c, 4).last], [4, null]);
});

test('the take that shares the most words with the line is offered first', () => {
  const takes = draft().takes;
  assert.equal(likeliestTake(takes, 'Tell me what you do'), 't2');
  assert.equal(likeliestTake(takes, 'A made up first line'), 't1');
  assert.equal(likeliestTake([], 'x'), null);
});

test('before the press the words of the line that his choice does not hold stand out, and Use waits', () => {
  const choosing = { lineId: 'cta:1', takeId: 't2', first: 1, last: 3, check: { holds: false, measured: true, notHeard: [3, 4] } };
  const m = model({ draft: draft(), choosing });
  assert.deepEqual(m.chooser.verdict.missing, ['you', 'do']);
  assert.deepEqual(m.chooser.span, { start: 1, end: 3.5 });
  const html = view(m);
  assert.match(html, /<mark>you<\/mark>/);
  assert.match(html, /data-act="line-use"[^>]*disabled/);
  const good = model({ draft: draft(), choosing: { ...choosing, check: { holds: true, measured: true, notHeard: [] } } });
  assert.equal(good.chooser.canUse, true);
  assert.doesNotMatch(view(good), /data-act="line-use"[^>]*disabled/);
});

test('words and line text are escaped', () => {
  const nasty = { engine: 'lines', lines: [{ ...MISSING, text: '<img src=x>' }] };
  assert.doesNotMatch(view(linesModel({ answer: answer(nasty), strips })), /<img/);
});

/** The actions over a small screen state, with calls that only write down what was asked. */
function screen({ commandFails = null, stale = false } = {}) {
  const sent = [];
  let current = draft(PLAN, { stale });
  const calls = {
    editor: async () => current,
    draftReset: async () => { throw new Error('not expected'); },
    command: async (id, rev, command) => {
      sent.push({ rev, command });
      if (commandFails) { const err = new Error(commandFails.message); err.status = commandFails.status; throw err; }
      current = { ...current, rev: rev + 1 };
      return { rev: rev + 1, stale: false, dirty: true, project: current.project };
    },
    lineWords: async () => ({ holds: true, measured: true, notHeard: [] }),
  };
  let ui = { id: 'v1', busy: false, draft: null, choosing: null, lineSaid: null, draftFailed: '' };
  const data = { key: 'k', answer: answer() };
  const heard = [];
  const get = () => ({ data, ui, model: { strips, lines: linesModel({ answer: data.answer, strips, draft: ui.draft, choosing: ui.choosing }) } });
  const actions = createLinesActions({ id: 'v1', calls, get, setUi: (patch) => { ui = { ...ui, ...patch }; }, focus: () => {}, hear: (a, b) => heard.push([a, b]) });
  return { actions, sent, heard, ui: () => ui };
}

test('choose, hear and use: one line.take into the draft, with the word numbers of the take', async () => {
  const s = screen();
  await s.actions.run('line-choose', { line: 'cta:1' });
  assert.equal(s.ui().choosing.takeId, 't2');
  await s.actions.run('line-word', { i: '1' });
  await s.actions.run('line-word', { i: '5' });
  s.actions.run('line-hear', {});
  assert.deepEqual(s.heard, [[1, 5.5]]);
  await s.actions.run('line-use', {});
  assert.deepEqual(s.sent, [{ rev: 3, command: { type: 'line.take', lineId: 'cta:1', takeId: 't2', firstWord: 1, lastWord: 5 } }]);
  assert.equal(s.ui().choosing, null);
  assert.deepEqual([s.ui().lineSaid.text, s.ui().lineSaid.edit, s.ui().draft.takes.length], [LINES.kept, true, 2]);
});

test('Leave it out sends "leave"; when Edit moved meanwhile his two words are kept', async () => {
  const left = screen();
  await left.actions.run('line-leave', { line: 'cta:1' });
  assert.deepEqual(left.sent[0].command, { type: 'line.decision', lineId: 'cta:1', decision: 'leave' });

  const moved = screen({ commandFails: { status: 409, message: 'changed' } });
  await moved.actions.run('line-choose', { line: 'cta:1' });
  await moved.actions.run('line-word', { i: '1' });
  await moved.actions.run('line-word', { i: '5' });
  await moved.actions.run('line-use', {});
  assert.deepEqual([moved.ui().choosing.first, moved.ui().choosing.last, moved.ui().lineSaid.text], [1, 5, LINES.moved]);
});

test('a draft of an older script with his changes is left alone: nothing is sent', async () => {
  const sent = [];
  const s = screen({ stale: true });
  const current = draft(PLAN, { stale: true, dirty: true });
  const actions = createLinesActions({ id: 'v1', calls: { editor: async () => current, command: async (...a) => sent.push(a) }, get: () => ({ data: {}, ui: s.ui(), model: {} }), setUi: () => {}, focus: () => {}, hear: () => {} });
  await actions.run('line-leave', { line: 'cta:1' });
  assert.deepEqual(sent, []);
});
