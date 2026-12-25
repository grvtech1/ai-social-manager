// UI3 step 11 (C): approving. It asks first, one press sends one approve for the version he saw, a second press sends nothing,
// a lost reply reads the plan again before a button comes back and is never sent again, and a changed plan says "look again".
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlanActions } from '../public/v5/features/plan/plan.actions.js';
import { planOf } from '../public/v5/features/plan/plan.model.js';
import { PLAN } from '../public/v5/strings/en.plan.js';
import { answer, point, page } from './v5-plan-fixture.mjs';

/** A screen without a page: the calls made, the state, and the focus moves. `replies.approve` answers the approve. */
function screen({ replies = {}, start = answer(), after = answer(), reads = true } = {}) {
  const sent = [];
  const focused = [];
  const order = [];
  let state = { model: planOf(start), ui: { open: null, ask: null, busy: false, said: null, drafts: {} } };
  const calls = new Proxy({}, { get: (_t, name) => (...args) => {
    sent.push([name, ...args]);
    order.push(name);
    const reply = replies[name];
    return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply ?? {});
  } });
  const actions = createPlanActions({
    id: 'c1', calls,
    load: async () => { order.push('read'); if (reads) state = { ...state, model: planOf(after) }; return reads; },
    setUi: (patch) => { state = { ...state, ui: { ...state.ui, ...patch } }; if (patch.busy === false) order.push('buttons back'); },
    focus: (name) => focused.push(name),
    get: () => state,
    gone: () => false,
  });
  const press = async (dataset) => {
    const button = { dataset, getAttribute: () => null };
    actions.click({ target: { closest: () => button } });
    await new Promise((resolve) => setImmediate(resolve));
  };
  return { actions, press, sent, focused, order, state: () => state, ui: () => state.ui };
}
const approvedAnswer = () => answer({ plan: { ...answer().plan, approved: true } });
const names = (s) => s.sent.map((c) => c[0]);

test('the first press only asks, with the focus on the safe answer', async () => {
  const s = screen();
  await s.press({ plan: 'approve' });
  assert.deepEqual(names(s), []);
  assert.deepEqual([s.ui().ask.kind, s.ui().ask.versionId], ['approve', 'ver_1']);
  assert.deepEqual(s.focused, ['ask-no']);
  await s.press({ planAsk: 'no' });
  assert.equal(s.ui().ask, null);
  assert.equal(s.focused.at(-1), 'main');
  assert.deepEqual(names(s), []);
});

test('yes sends one approve for the version he saw; a second yes sends nothing', async () => {
  const s = screen({ replies: { approve: { queued: 'content.render' } }, after: approvedAnswer() });
  await s.press({ plan: 'approve' });
  s.press({ planAsk: 'go' });
  await s.press({ planAsk: 'go' });
  await s.press({ plan: 'approve' });
  assert.deepEqual(s.sent, [['approve', 'c1', 'ver_1']]);
  assert.equal(s.ui().said.text, PLAN.done.made);
});

test('a lost reply reads the plan again before a button comes back, and nothing is sent again', async () => {
  const lost = Object.assign(new Error('No reply'), { code: 'timeout' });
  const s = screen({ replies: { approve: lost }, after: approvedAnswer() });
  await s.press({ plan: 'approve' });
  await s.press({ planAsk: 'go' });
  assert.deepEqual(s.order, ['approve', 'read', 'buttons back']);
  assert.deepEqual(names(s), ['approve']);
  assert.equal(s.ui().said.text, PLAN.lost);
});

test('a plan that changed while he looked says look again', async () => {
  const stale = Object.assign(new Error('This page shows an older version of the script. Reload.'), { status: 409, code: 'plan_outdated' });
  const s = screen({ replies: { approve: stale } });
  await s.press({ plan: 'approve' });
  await s.press({ planAsk: 'go' });
  assert.equal(s.ui().said.text, PLAN.outdated);
  assert.deepEqual(names(s), ['approve']);
});

test('no approve while a page is not looked at; his look is sent for that picture', async () => {
  const unlooked = answer({ points: [point(1, { kind: 'page', page: page(false) })] });
  const s = screen({ start: unlooked });
  await s.press({ plan: 'approve' });
  assert.equal(s.ui().ask, null);
  await s.press({ plan: 'looked', asset: 'ast_1' });
  assert.deepEqual(s.sent, [['looked', 'ast_1']]);
});

test('make the plan is one press and one call', async () => {
  const s = screen({ start: answer({ storyboard: null }) });
  s.press({ plan: 'make' });
  await s.press({ plan: 'make' });
  assert.deepEqual(names(s), ['make']);
});
