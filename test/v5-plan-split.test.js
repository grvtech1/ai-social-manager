// "Split in two" and "Say it again" on a scene of the picture plan: offered only when the server says so, asked before anything is
// sent, both halves shown before his yes, and what it costs said in one line.
import test from 'node:test';
import assert from 'node:assert/strict';
import { splitPoints, toolsOf } from '../public/v5/features/plan/plan.tools.model.js';
import { toolsView } from '../public/v5/features/plan/plan.tools.view.js';
import { planOf } from '../public/v5/features/plan/plan.model.js';
import { createPlanActions } from '../public/v5/features/plan/plan.actions.js';
import { planApi } from '../public/v5/features/plan/plan.api.js';
import { PLAN } from '../public/v5/strings/en.plan.js';
import { answer, point } from './v5-plan-fixture.mjs';

const plan = (o = {}) => planOf(answer({
  points: [point(1), point(2, { narration: 'Open the app, then press share.' }), point(3, { narration: 'Done.' }), point(4, { role: 'cta' })],
  lineTools: { again: 'kaggle' },
  ...o,
}));
const view = (model, n, ask = null) => String(toolsView(model.scenes[n - 1], model, { ask, busy: false, drafts: {} }));

test('where a line can be split: between two words that both say something', () => {
  assert.deepEqual(splitPoints('Open the app, then press share.'), [1, 2, 3, 4, 5]);
  assert.deepEqual(splitPoints('Wait — now go'), [3], 'a dash alone is no word');
  assert.deepEqual(splitPoints('Done.'), []);
});

test('the two stand with Earlier, Later and Take out; a recording, a full plan or a one word line does not offer them', () => {
  const model = plan();
  assert.deepEqual([1, 2, 3].map((n) => [toolsOf(model.scenes[n - 1], model).order.split, toolsOf(model.scenes[n - 1], model).order.twice]), [[true, true], [true, true], [false, true]]);
  assert.match(view(model, 2), /data-tool="split"[^>]*>Split in two</);
  assert.match(view(model, 2), /data-tool="twice"[^>]*>Say it again</);
  assert.doesNotMatch(view(plan({ lineTools: null }), 2), /Split in two|Say it again/);
  const full = plan({ points: Array.from({ length: 10 }, (_x, i) => point(i + 1)) });
  assert.match(view(full, 2), /data-tool="split"[^>]*aria-disabled="true"/);
});

test('split: the words to press, then both halves before the yes, and what it costs', () => {
  const model = plan();
  const open = view(model, 2, { kind: 'split', sceneId: 's2', at: null });
  assert.match(open, /Press the word where the second line starts\./);
  assert.equal(open.match(/data-tool="word"/g).length, 5);
  assert.match(open, new RegExp(PLAN.voiceAgain.kaggle));
  assert.match(open, /data-plan-ask="go"[^>]*aria-disabled="true"/, 'nothing to say yes to yet');
  assert.doesNotMatch(open, /Second line/);
  const chosen = view(model, 2, { kind: 'split', sceneId: 's2', at: 3 });
  assert.match(chosen, /<dt>First line<\/dt><dd>Open the app,<\/dd>/);
  assert.match(chosen, /<dt>Second line<\/dt><dd>then press share\.<\/dd>/);
  assert.doesNotMatch(chosen, /data-plan-ask="go"[^>]*aria-disabled/);
});

test('say it again: asked first, and it says where the copy goes', () => {
  const model = plan();
  const middle = view(model, 2, { kind: 'twice', sceneId: 's2' });
  assert.match(middle, /Say scene 2 again\?/);
  assert.match(middle, /right after it/);
  assert.match(view(model, 4, { kind: 'twice', sceneId: 's4' }), /right before it, so your ending stays last/);
});

function screen(open) {
  const sent = [];
  let state = { model: plan(), ui: { open, ask: null, busy: false, said: null, drafts: {} } };
  const calls = new Proxy({}, { get: (_t, name) => async (...args) => { sent.push([name, ...args]); return {}; } });
  const actions = createPlanActions({ id: 'c1', calls, load: async () => true, setUi: (p) => { state = { ...state, ui: { ...state.ui, ...p } }; }, focus: () => {}, get: () => state, gone: () => false });
  const press = async (dataset) => {
    actions.click({ target: { closest: () => ({ dataset, getAttribute: () => null }) } });
    await new Promise((resolve) => setImmediate(resolve));
  };
  return { sent, press, ui: () => state.ui };
}

test('nothing is sent before the yes; the yes names the word and the version he saw', async () => {
  const s = screen('s2');
  await s.press({ tool: 'split', value: '' });
  assert.equal(s.ui().ask.kind, 'split');
  await s.press({ planAsk: 'go' });
  await s.press({ tool: 'word', value: '3' });
  assert.equal(s.ui().ask.at, 3);
  assert.deepEqual(s.sent, []);
  await s.press({ planAsk: 'go' });
  assert.deepEqual(s.sent, [['split', 'c1', 's2', 3, 'ver_1']]);
  assert.equal(s.ui().open, null);

  const t = screen('s2');
  await t.press({ tool: 'twice', value: '' });
  assert.deepEqual(t.sent, []);
  await t.press({ planAsk: 'go' });
  assert.deepEqual(t.sent, [['twice', 'c1', 's2', 'ver_1']]);
});

test('the two calls', async () => {
  const calls = [];
  const api = planApi(async (...args) => { calls.push(args); return {}; });
  await api.split('con 1', 's2', 3, 'ver_1');
  await api.twice('con 1', 's2', 'ver_1');
  assert.deepEqual(calls, [
    ['POST', '/api/content/con%201/points/s2/split', { wordIndex: 3, versionId: 'ver_1' }],
    ['POST', '/api/content/con%201/points/s2/again', { versionId: 'ver_1' }],
  ]);
});
