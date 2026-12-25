// App v5 Calendar: the "Leave without saving?" question must always be settled. Every path that takes the form away answers it, exactly once.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { askLeave, mergeUi } from '../public/v5/features/calendar/draft.js';
import { cancelForm, openEdit, saveEdit, saveTopic } from '../public/v5/features/calendar/slot.actions.js';
import { planItem } from '../public/v5/features/calendar/plan.model.js';
import { CAL } from '../public/v5/strings/en.calendar.js';

const slotRow = (id) => ({ id, date: '2026-12-25', slot_index: 0, title: `Plan ${id}`, topic_id: 't1', content_id: null, status: 'planned' });
const FRESH = Object.freeze({ editing: '', picking: '', topics: null, values: null, problems: null, busy: '', formSay: '', slotSay: null, asking: false });
const GOOD = Object.freeze({ title: 'New title', hook: '', date: '2026-12-25', status: 'planned', notes: '' });

/** The page as the route builds it: ui changes go through mergeUi with the one asker. */
function page(api) {
  const asker = askLeave();
  let ui = Object.freeze({ ...FRESH });
  const ctx = {
    api, asker, ui: () => ui, set: (patch) => { ui = mergeUi(ui, patch, asker); }, say() {}, reload: async () => true, item: (id) => planItem(slotRow(id), []),
  };
  return ctx;
}
/** Opens the form on s1, asks the question the way the route does, and counts the answers it gets. */
function asking(ctx) {
  openEdit(ctx, 's1');
  ctx.set({ asking: true });
  const answers = [];
  const p = ctx.asker.ask('s1').then((yes) => { answers.push(yes); return yes; });
  return { p, answers };
}

test('Cancel while the question shows settles it: stay, once', async () => {
  const ctx = page(async () => ({}));
  const q = asking(ctx);
  assert.equal(ctx.asker.pending(), true);
  cancelForm(ctx);
  assert.equal(await q.p, false, 'Cancel is not a yes to leaving');
  assert.equal(ctx.asker.pending(), false);
  assert.deepEqual(q.answers, [false]);
});

test('a saved form settles the question: stay, once', async () => {
  const ctx = page(async () => ({}));
  const q = asking(ctx);
  assert.equal(await saveEdit(ctx, 's1', GOOD), true);
  assert.equal(await q.p, false);
  assert.deepEqual(q.answers, [false]);
  assert.equal(ctx.asker.pending(), false);
});

test('a save that fails keeps the form and the question', async () => {
  const ctx = page(async () => { throw new Error('nope'); });
  const q = asking(ctx);
  assert.equal(await saveEdit(ctx, 's1', GOOD), false);
  assert.equal(ctx.asker.pending(), true, 'the form is still there, so is the question');
  ctx.asker.answer(true);
  assert.equal(await q.p, true);
});

test('the plan going away settles the question; another plan opening does too', async () => {
  const gone = page(async () => ({}));
  const a = asking(gone);
  gone.set({ ...FRESH }); // what the route does when the plan he was editing is gone
  assert.equal(await a.p, false);
  const other = page(async () => ({}));
  const b = asking(other);
  openEdit(other, 's2');
  assert.equal(await b.p, false, 'the question was about s1; its form is no longer there');
});

test('an answer from the buttons still works, and a patch that keeps the form leaves the question alone', async () => {
  const ctx = page(async () => ({}));
  const q = asking(ctx);
  ctx.set({ formSay: 'x' });
  assert.equal(ctx.asker.pending(), true);
  ctx.asker.answer(true);
  assert.equal(await q.p, true);
  assert.deepEqual(q.answers, [true]);
});

test('the route builds every ui change with mergeUi, and says in words what it does', () => {
  const src = fs.readFileSync(new URL('../public/v5/features/calendar/calendar.route.js', import.meta.url), 'utf8');
  const raw = src.split('\n').filter((l) => /\bui = /.test(l) && !/mergeUi|let ui = Object\.freeze\(\{ \.\.\.FRESH, change: null \}\)/.test(l));
  assert.deepEqual(raw, [], 'no ui change may skip the question settling');
});

test('Save and Use this topic say why when another plan is being made', async () => {
  const ctx = page(async () => ({}));
  ctx.set({ busy: 's9', editing: 's1' });
  assert.equal(await saveEdit(ctx, 's1', GOOD), false);
  assert.equal(ctx.ui().formSay, CAL.form.waiting);
  ctx.set({ formSay: '', picking: 's1' });
  await saveTopic(ctx, 's1', 't2');
  assert.equal(ctx.ui().formSay, CAL.form.waiting);
  assert.match(CAL.form.waiting, /another plan/i);
});

test('the same plan being saved already is not scolded: a second press is ignored', async () => {
  let release; const gate = new Promise((r) => { release = r; });
  const calls = [];
  const ctx = page(async (m, p) => { calls.push(p); await gate; return {}; });
  openEdit(ctx, 's1');
  const first = saveEdit(ctx, 's1', GOOD);
  assert.equal(await saveEdit(ctx, 's1', GOOD), false);
  assert.equal(ctx.ui().formSay, '');
  release();
  await first;
  assert.equal(calls.length, 1);
});
