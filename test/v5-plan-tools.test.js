// UI3 step 11 (D, E): what can change on one scene, what each change sends (always with the version the screen showed), the
// words of a card, the questions before a scene is taken out or the plan is made again, and the line that names what changed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { toolsOf, cardFrom } from '../public/v5/features/plan/plan.tools.model.js';
import { planOf, changedWords } from '../public/v5/features/plan/plan.model.js';
import { planBodyView } from '../public/v5/features/plan/plan.view.js';
import { createPlanActions } from '../public/v5/features/plan/plan.actions.js';
import { PLAN } from '../public/v5/strings/en.plan.js';
import { answer, point, page } from './v5-plan-fixture.mjs';

const big = { type: 'big', value: '18 July', sub: 'The last day', word: 'July' };
const SPEC = { sourceId: 's1', marks: [{ text: 'the proving line', word: 'line' }], stamps: [{ text: 'careful', kind: 'warn' }], type: { field: 0, text: 'hi' }, blurImages: false };
// SPEC without the spoken words: they belong to the scene the page was timed to.
const UNTIMED = { ...SPEC, marks: [{ text: 'the proving line' }], stamps: [{ text: 'careful', kind: 'warn' }] };
const shot = () => ({ ...page(true), marks: ['the proving line'], stamps: ['careful'], click: null, spec: SPEC });
const ASKS = { versionId: 'ver_1', draftRev: 3, reader: 'google', files: [{ id: 'ast_t', rev: 1 }] };
const plan = (o = {}) => planOf(answer({
  splitOrder: { presenter: 'camera' },
  points: [
    point(1),
    point(2, { kind: 'page', show: 'half', page: shot() }),
    point(3, { kind: 'big', show: 'full', motion: big }),
    point(4, { role: 'demo' }),
    point(5, { role: 'cta' }),
  ],
  recordings: [{ assetId: 'ast_rec', name: 'screen.mp4' }],
  asks: ASKS,
  ...o,
}));
const tools = (n, model = plan()) => toolsOf(model.scenes[n - 1], model);

test('half and full screen need a page or a card; a demo keeps a real screen', () => {
  assert.deepEqual(tools(1).places.options.map((p) => [p.id, p.off]), [['face', false], ['half', true], ['full', true]]);
  assert.deepEqual(tools(2).places.options.map((p) => [p.id, p.off, p.on]), [['face', false, false], ['half', false, true], ['full', false, false]]);
  assert.equal(tools(4).places.options[0].off, true);
  assert.equal(tools(4).words, null);
  assert.equal(tools(1, plan({ splitOrder: { presenter: 'none' } })).places, null);
});

test('only pictures already saved are offered, never an AI clip', () => {
  assert.deepEqual(tools(1).pictures.map((p) => p.key), ['page:ast_1', 'rec:ast_rec']);
  assert.deepEqual(tools(1, plan({ splitOrder: { presenter: 'none' } })).pictures.map((p) => p.key), ['card', 'page:ast_1', 'rec:ast_rec']);
});

test('scene 1 stays first, the closing call stays last, and three scenes stay', () => {
  assert.deepEqual(tools(1).order, { earlier: false, later: false, takeOut: false });
  assert.deepEqual(tools(2).order, { earlier: false, later: true, takeOut: true });
  assert.deepEqual(tools(4).order, { earlier: true, later: false, takeOut: true });
  assert.deepEqual(tools(5).order, { earlier: false, later: false, takeOut: true });
  const three = plan({ points: [point(1), point(2), point(3)] });
  assert.equal(tools(2, three).order.takeOut, false);
});

test('typed words change the card and keep the rest of it; an emptied optional line comes off', () => {
  const scene = plan().scenes[2];
  const words = tools(3).words;
  assert.deepEqual(cardFrom(scene, words, { value: '  19   July ', sub: '' }).motion, { type: 'big', value: '19 July', word: 'July' });
  assert.equal(cardFrom(scene, words, { value: ' ' }).missing, PLAN.tools.big);
  assert.equal(big.value, '18 July', 'the card on screen is not edited');
  const list = { motion: { type: 'rules', title: 'Rules', items: [{ text: 'one rule', missing: false }, { text: 'two rule', missing: true }] } };
  const boxes = toolsOf({ ...plan().scenes[2], ...list }, plan()).words;
  assert.deepEqual(cardFrom(list, boxes, { 'items.1.text': 'new rule' }).motion.items, [{ text: 'one rule', missing: false }, { text: 'new rule', missing: true }]);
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
  return { sent, press, ui: () => state.ui, type: (drafts) => { state = { ...state, ui: { ...state.ui, drafts } }; } };
}

test('every change names the version the screen showed', async () => {
  for (const [open, dataset, want] of [
    ['s2', { tool: 'place', value: 'full' }, ['place', 'c1', 's2', 'full', 'ver_1']],
    ['s2', { tool: 'down' }, ['move', 'c1', 's2', 'down', 'ver_1']],
    ['s1', { tool: 'picture', value: 'rec:ast_rec' }, ['clip', 'c1', { sceneId: 's1', kind: 'recording', assetId: 'ast_rec', versionId: 'ver_1' }]],
    ['s1', { tool: 'picture', value: 'page:ast_1' }, ['page', 'c1', { sceneId: 's1', assetId: 'ast_1', page: UNTIMED, show: null, versionId: 'ver_1' }]],
  ]) {
    const s = screen(open);
    await s.press(dataset);
    assert.deepEqual(s.sent, [want], `${dataset.tool} ${dataset.value ?? ''}`);
    assert.equal(s.ui().said.text, PLAN.saved);
  }
});

test('the picture already shown is not sent again; a saved page is used with all it was saved with', async () => {
  const s = screen('s2');
  await s.press({ tool: 'picture', value: 'page:ast_1' });
  assert.deepEqual(s.sent, []);
});

test('the buttons of a question can take the focus', () => {
  for (const ask of [{ kind: 'approve', busy: false }, { kind: 'again', busy: false }, { kind: 'out', sceneId: 's2', busy: false }]) {
    const out = String(planBodyView(plan(), { id: 'c1', open: 's2', drafts: {}, ask }));
    assert.match(out, /data-plan-ask="no" data-focus="ask-no"/, ask.kind);
    assert.match(out, /data-plan-ask="go" data-focus="ask-go"/, ask.kind);
  }
});

test('saving card words sends the card; taking a scene out asks first', async () => {
  const s = screen('s3');
  s.type({ s3: { value: '19 July' } });
  await s.press({ tool: 'save' });
  assert.deepEqual(s.sent, [['card', 'c1', { sceneId: 's3', motion: { ...big, value: '19 July' }, show: 'full', versionId: 'ver_1' }]]);
  const out = screen('s2');
  await out.press({ tool: 'out' });
  assert.deepEqual([out.sent.length, out.ui().ask.kind], [0, 'out']);
  await out.press({ planAsk: 'go' });
  assert.deepEqual(out.sent, [['takeOut', 'c1', 's2', 'ver_1']]);
  assert.equal(out.ui().open, null);
});

test('making the plan again asks and says how many of his own picks stay', async () => {
  const points = [point(1, { storyboard: { by: 'owner', why: 'x' } }), point(2, { storyboard: { by: 'owner', why: 'x' } }), point(3)];
  const model = planOf(answer({ points }));
  assert.equal(model.ownPicks, 2);
  const out = String(planBodyView(model, { id: 'c1', open: null, ask: { kind: 'again', busy: false } }));
  assert.match(out, /Your own picks for scenes 1 and 2 stay\./);
  const s = screen(null);
  await s.press({ plan: 'ask-again' });
  assert.equal(s.sent.length, 0);
  await s.press({ planAsk: 'go' });
  assert.deepEqual(s.sent, [['make', 'c1', 'ver_1', ASKS]], 'with the edit and the files that the page showed');
});

test('the open sheet has the tools; a video that is not from an AI voice says why it has none', () => {
  const on = String(planBodyView(plan(), { id: 'c1', open: 's2', drafts: {} }));
  assert.match(on, /data-tool="place" data-value="full"/);
  assert.match(on, /data-tool="out"/);
  const other = plan({ video: { locked: null, working: false, finished: false, aiVoice: false } });
  const off = String(planBodyView(other, { id: 'c1', open: 's2', drafts: {} }));
  assert.doesNotMatch(off, /data-tool=/);
  assert.match(off, /not made from an AI voice/);
});

test('an approved plan can still change; then the line says which scene changed and the stamp is gone', () => {
  assert.equal(plan({ plan: { ...answer().plan, approved: true } }).tools.on, true);
  const changed = planOf(answer({ plan: { ...answer().plan, outdated: true, changed: { scenes: [3], removed: 0, moved: false } } }));
  assert.equal(changed.note, 'Scene 3 changed. Look again.');
  assert.doesNotMatch(String(planBodyView(changed, { id: 'c1', open: null })), /pl-stamp/);
  assert.equal(changedWords({ scenes: [2, 3], removed: 1, moved: false }), 'Scenes 2 and 3 changed. A scene was taken out. Look again.');
  assert.equal(changedWords({ scenes: [], removed: 0, moved: true }), 'The order of the scenes changed. Look again.');
  assert.equal(changedWords(null), PLAN.note.changed);
});
