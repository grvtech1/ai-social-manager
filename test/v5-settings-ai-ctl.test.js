// App v5 (UI3 Settings slice B2): what the AI group's live part does, run with no DOM and a stand-in app (no network, no real AI, no key). What this
// proves: nothing paid is chosen by default, by a failed list or by a late answer; a pick stages edits only from a real list; the newest pick wins;
// the three switches save with a small patch and are read back, one request at a time, and a refusal leaves them where the app says they are; a phone
// sends nothing; every call is a read or the small settings write (nothing that spends money).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEditStore, buildPatch } from '../public/v5/features/settings/settings.model.js';
import { createAiController } from '../public/v5/features/settings/ai.ctl.js';

const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 12; i += 1) await tick(); };

const SETTINGS = (over = {}) => ({
  ai: { provider: 'gemini', gemini: { model: 'gemini-3.8-flash', freeTier: true }, anthropic: { model: 'claude-sonnet-5-5' }, openaiCompatible: { model: 'gpt-5.5' }, local: { model: 'llama3' }, freeFallbacks: true, fallbackChain: ['gemini', 'groq'] },
  aiEdit: { ai: 'free', proposals: false, pacingHints: false },
  imagePosts: { designTools: false },
  ...over,
});
const MODELS = {
  openai: ['gpt-5.5', 'gpt-5.5-mini'],
  gemini: ['gemini-3.8-flash', 'gemini-3.8-pro'],
  anthropic: ['claude-sonnet-5-5', 'claude-opus-5-1'],
  local: ['llama3', 'qwen3'],
};
const price = { inputPerMTok: 3, outputPerMTok: 15 };

/** A stand-in app. `lists` may hold an id -> 'fail' | 'empty' | 'damaged' | a held promise; `put` may throw for a write. */
function fakeApp({ settings = SETTINGS(), lists = {}, secrets, health, putFails = null, getAfterPutFails = false, keepsChange = true, aiPause = null } = {}) {
  const calls = [];
  const live = structuredClone(settings);
  const merge = (to, from) => { for (const [k, v] of Object.entries(from)) { if (v && typeof v === 'object' && !Array.isArray(v)) { to[k] = to[k] ?? {}; merge(to[k], v); } else to[k] = v; } };
  const request = async (method, path, body) => {
    calls.push([method, path, body]);
    const [route, query = ''] = path.split('?');
    const params = new URLSearchParams(query);
    if (method === 'GET' && route === '/api/ai/models') {
      const id = params.get('provider');
      const rule = lists[id];
      if (rule instanceof Promise) await rule;
      if (rule === 'fail') throw Object.assign(new Error('The AI said no. key=FAKE-SECRET-123'), { code: 'bad_gateway', status: 502 });
      if (rule === 'empty') return { models: [], source: 'live', keySet: true };
      if (rule === 'damaged') return { models: 'nope' };
      return { models: (MODELS[id] ?? []).map((m) => ({ id: m, price })), source: params.get('refresh') ? 'live' : 'cached', note: 'x', keySet: true };
    }
    if (method === 'GET' && route === '/api/ai/health') return health === undefined ? { legs: [{ id: 'groq', calls: 3, callCap: 100, neurons: 0, neuronCap: 0, limitReached: false, secretToken: 'FAKE-SECRET-123' }] } : health;
    if (method === 'GET' && route === '/api/secrets') return secrets === undefined ? [{ name: 'gemini_api_key', label: 'Gemini', configured: true, value: 'FAKE-SECRET-123' }, { name: 'openai_api_key', label: 'OpenAI', configured: false }] : secrets;
    if (method === 'GET' && route === '/api/settings') {
      if (getAfterPutFails && calls.some(([m]) => m === 'PUT')) throw new Error('offline');
      return { settings: structuredClone(live), brandMemory: {}, problems: [], aiPause };
    }
    if (method === 'PUT' && route === '/api/settings') {
      if (putFails) throw putFails;
      if (keepsChange) merge(live, body);
      return structuredClone(live);
    }
    throw new Error(`unexpected call ${method} ${path}`);
  };
  return { request, calls, live, writes: () => calls.filter(([m]) => m !== 'GET') };
}

function setup({ app = fakeApp(), phone = false, saved } = {}) {
  const store = createEditStore({ settings: saved ?? app.live, memory: {} });
  const state = { phone, phoneSeen: 0, staged: 0 };
  const ctl = createAiController({
    request: app.request, store, aiPause: null,
    phone: () => state.phone, onPhone: () => { state.phone = true; state.phoneSeen += 1; }, onStaged: () => { state.staged += 1; },
  });
  return { app, store, ctl, state };
}
const shownId = (ctl) => ctl.view().chooser.choices.find((c) => c.shown).id;
const withoutQuery = (path) => path.split('?')[0];

// ---------- opening ----------
test('load reads the key names, the free AIs\' numbers and the saved AI\'s models; it sends no write and keeps no key value', async () => {
  const { app, ctl } = setup();
  await ctl.load();
  assert.deepEqual(app.calls.map(([m, p]) => `${m} ${p}`).sort(), ['GET /api/ai/health', 'GET /api/ai/models?provider=gemini', 'GET /api/secrets']);
  assert.deepEqual(app.writes(), []);
  const v = ctl.view();
  assert.equal(v.chooser.model.options.length, 2);
  assert.equal(v.chooser.model.source, 'saved', 'the list the app sent was its saved list');
  assert.deepEqual(v.chooser.choices.map((c) => [c.id, c.key]), [['openai', 'missing'], ['gemini', 'saved'], ['anthropic', 'missing'], ['local', 'none'], ['template', 'none']]);
  assert.ok(!JSON.stringify(ctl.state()).includes('FAKE-SECRET-123'), 'a key value, or any other field of the answers, is not kept');
});

test('a saved "No AI" or an unknown provider loads no list; the chooser then shows No AI, never a paid AI', async () => {
  for (const provider of ['template', undefined, 'unknown-ai']) {
    const settings = SETTINGS();
    settings.ai.provider = provider;
    const { app, ctl } = setup({ app: fakeApp({ settings }) });
    await ctl.load();
    assert.ok(!app.calls.some(([, p]) => p.startsWith('/api/ai/models')), String(provider));
    assert.equal(shownId(ctl), 'template');
    assert.equal(ctl.view().chooser.choices.find((c) => c.shown).paid, false);
  }
});

test('keys that cannot be read are unknown, not "missing": the chooser says so and the free-key warning stays silent', async () => {
  const { ctl } = setup({ app: fakeApp({ secrets: null }) });
  await ctl.load();
  assert.ok(ctl.view().chooser.choices.every((c) => c.key === 'unknown' || c.key === 'none'));
  assert.equal(ctl.view().notes.warn, null);
});

test('a failed list for the saved AI is shown as failed, not as "loading" for ever; nothing else is blocked', async () => {
  const { ctl } = setup({ app: fakeApp({ lists: { gemini: 'fail' } }) });
  await ctl.load();
  const v = ctl.view();
  assert.equal(v.chooser.model.failed, true);
  assert.equal(v.chooser.model.loading, false);
  assert.ok(v.legs.some((l) => l.id === 'groq' && l.budget?.calls === 3), 'the free AIs\' numbers still arrived');
});

test('a phone loads nothing and changes nothing', async () => {
  const { app, ctl, store, state } = setup({ phone: true });
  await ctl.load();
  await ctl.pick('anthropic');
  ctl.pickModel('claude-opus-5-1');
  await ctl.refresh();
  await ctl.flip('suggest');
  assert.deepEqual(app.calls, []);
  assert.equal(store.count(), 0);
  assert.equal(state.staged, 0);
});

// ---------- the main AI ----------
test('picking Claude loads its models first, then stages the provider and its model in the page\'s edit store; nothing is saved', async () => {
  const { app, ctl, store, state } = setup();
  await ctl.load();
  await ctl.pick('anthropic');
  assert.deepEqual(buildPatch(store).settings, { ai: { provider: 'anthropic' } }, 'the saved Claude model is listed, so it is kept: only the provider changes');
  assert.equal(store.count(), 1);
  assert.equal(shownId(ctl), 'anthropic');
  assert.equal(ctl.view().chooser.staged, true);
  assert.equal(state.staged, 1);
  assert.ok(app.calls.some(([, p]) => p === '/api/ai/models?provider=anthropic'));
  assert.deepEqual(app.writes(), [], 'picking saves nothing: the Save bar does');
});

test('a saved model that is no longer listed is replaced by the first listed one (the staged edit shows it)', async () => {
  const settings = SETTINGS();
  settings.ai.anthropic.model = 'claude-retired-1';
  const { ctl, store } = setup({ app: fakeApp({ settings }) });
  await ctl.pick('anthropic');
  assert.deepEqual(buildPatch(store).settings, { ai: { provider: 'anthropic', anthropic: { model: 'claude-sonnet-5-5' } } });
});

test('the models of the other AIs hold no edit of their own after a pick, and picking back to the saved AI leaves no change at all', async () => {
  const { ctl, store } = setup();
  await ctl.pick('anthropic');
  ctl.pickModel('claude-opus-5-1');
  assert.deepEqual(buildPatch(store).settings, { ai: { provider: 'anthropic', anthropic: { model: 'claude-opus-5-1' } } });
  await ctl.pick('openai');
  assert.deepEqual(buildPatch(store).settings, { ai: { provider: 'openai_compatible' } }, 'the Claude model edit is gone with the Claude pick');
  await ctl.pick('gemini');
  assert.equal(store.count(), 0, 'back to the saved AI: nothing to save');
  assert.equal(ctl.view().chooser.staged, false);
});

test('"No AI" needs no list; it stages the provider and clears every model edit', async () => {
  const { app, ctl, store } = setup();
  await ctl.pick('anthropic');
  app.calls.length = 0;
  await ctl.pick('template');
  assert.deepEqual(app.calls, [], 'no list is asked for');
  assert.deepEqual(buildPatch(store).settings, { ai: { provider: 'template' } });
});

test('a list that fails stages nothing, the pick reverts to the saved AI with a plain message, and the app\'s own words are not shown', async () => {
  const { ctl, store, state } = setup({ app: fakeApp({ lists: { anthropic: 'fail' } }) });
  await ctl.load();
  await ctl.pick('anthropic');
  assert.equal(store.count(), 0);
  assert.equal(state.staged, 0);
  assert.equal(shownId(ctl), 'gemini', 'the radio went back to the saved AI');
  assert.deepEqual({ tone: ctl.view().message.tone, kind: ctl.view().message.kind }, { tone: 'error', kind: 'listFailed' });
  assert.ok(!JSON.stringify(ctl.view().message).includes('FAKE-SECRET-123'));
});

test('an empty list, a damaged answer and a failure each stage nothing and a paid AI is never the result', async () => {
  for (const [rule, kind] of [['empty', 'noModels'], ['damaged', 'listFailed'], ['fail', 'listFailed']]) {
    const settings = SETTINGS();
    settings.ai.provider = 'template';
    const { ctl, store } = setup({ app: fakeApp({ settings, lists: { openai: rule, anthropic: rule } }) });
    for (const id of ['openai', 'anthropic']) {
      await ctl.pick(id);
      assert.equal(store.count(), 0, `${id} ${rule}`);
      assert.equal(shownId(ctl), 'template', `${id} ${rule}: still No AI`);
      assert.equal(ctl.view().message.kind, kind);
    }
  }
});

test('a list is asked for again after a failure (a retry works), and a good list is kept (no second request)', async () => {
  const lists = { anthropic: 'fail' };
  const app = fakeApp({ lists });
  const { ctl, store } = setup({ app });
  await ctl.pick('anthropic');
  assert.equal(store.count(), 0);
  delete lists.anthropic;
  await ctl.pick('anthropic');
  assert.equal(store.count(), 1);
  const asked = () => app.calls.filter(([, p]) => p === '/api/ai/models?provider=anthropic').length;
  assert.equal(asked(), 2);
  await ctl.pick('openai');
  await ctl.pick('anthropic');
  assert.equal(asked(), 2, 'the list that was read is reused');
});

test('the newest pick wins: a slow answer for an older pick is dropped', async () => {
  let release;
  const slow = new Promise((r) => { release = r; });
  const { ctl, store } = setup({ app: fakeApp({ lists: { openai: slow } }) });
  const first = ctl.pick('openai');
  await tick();
  assert.equal(ctl.view().chooser.model.loading, true);
  assert.equal(shownId(ctl), 'openai', 'while its list loads, the pick is shown');
  await ctl.pick('anthropic');
  release();
  await first;
  await flush();
  assert.equal(shownId(ctl), 'anthropic');
  assert.deepEqual(buildPatch(store).settings, { ai: { provider: 'anthropic' } }, 'only the newer pick was staged');
});

test('a pick still waiting for its list when the edits are thrown away stages nothing afterwards', async () => {
  let release;
  const slow = new Promise((r) => { release = r; });
  const { ctl, store } = setup({ app: fakeApp({ lists: { anthropic: slow } }) });
  const waiting = ctl.pick('anthropic');
  await tick();
  ctl.cancelPick();
  release();
  await waiting;
  await flush();
  assert.equal(store.count(), 0);
  assert.equal(shownId(ctl), 'gemini');
});

test('only a model of the list can be staged; anything else is ignored', async () => {
  const { ctl, store } = setup();
  await ctl.load();
  ctl.pickModel('not-in-the-list');
  ctl.pickModel('__proto__');
  ctl.pickModel('');
  assert.equal(store.count(), 0);
  ctl.pickModel('gemini-3.8-pro');
  assert.deepEqual(buildPatch(store).settings, { ai: { gemini: { model: 'gemini-3.8-pro' } } });
});

test('Refresh asks for a fresh list (refresh=1); a failed refresh keeps the list that was there', async () => {
  const lists = {};
  const app = fakeApp({ lists });
  const { ctl } = setup({ app });
  await ctl.load();
  await ctl.refresh();
  assert.ok(app.calls.some(([, p]) => p === '/api/ai/models?provider=gemini&refresh=1'));
  assert.equal(ctl.view().chooser.model.source, 'live');
  assert.equal(ctl.view().message.kind, 'refreshed');
  lists.gemini = 'fail';
  await ctl.refresh();
  assert.equal(ctl.view().chooser.model.options.length, 2, 'the list stays');
  assert.equal(ctl.view().message.kind, 'listFailed');
  assert.equal(ctl.view().refreshing, null);
});

test('which AIs cost money, as the screen will say it: ChatGPT and Claude always, Gemini unless its key is on the free plan', async () => {
  const { ctl, store } = setup();
  const paid = () => Object.fromEntries(ctl.view().chooser.choices.map((c) => [c.id, c.paid]));
  assert.deepEqual(paid(), { openai: true, gemini: false, anthropic: true, local: false, template: false });
  store.apply('ai.gemini.freeTier', false);
  assert.equal(paid().gemini, true, 'a field edit of the page counts at once');
});

// ---------- the three instant switches ----------
test('a switch saves with its own small patch, reads the setting back, shows what the app reports and never touches the edit store', async () => {
  const { app, ctl, store } = setup();
  await ctl.flip('pacing');
  assert.deepEqual(app.writes(), [['PUT', '/api/settings', { aiEdit: { pacingHints: true } }]]);
  assert.deepEqual(app.calls.map(([m, p]) => `${m} ${p}`), ['PUT /api/settings', 'GET /api/settings'], 'read again after the change');
  assert.equal(ctl.view().switches.pacing.on, true);
  assert.deepEqual({ tone: ctl.view().switchMessage.tone, kind: ctl.view().switchMessage.kind, on: ctl.view().switchMessage.on }, { tone: 'ok', kind: 'saved', on: true });
  assert.equal(store.count(), 0, 'it is not a change of the Save bar');
  await ctl.flip('pacing');
  assert.deepEqual(app.writes()[1], ['PUT', '/api/settings', { aiEdit: { pacingHints: false } }]);
  assert.equal(ctl.view().switches.pacing.on, false);
});

test('the three switches send exactly their own paths', async () => {
  const { app, ctl } = setup();
  await ctl.flip('suggest');
  await ctl.flip('design');
  assert.deepEqual(app.writes(), [['PUT', '/api/settings', { aiEdit: { proposals: true } }], ['PUT', '/api/settings', { imagePosts: { designTools: true } }]]);
});

test('a double press sends one request (one at a time), and another switch waits too', async () => {
  let release;
  const app = fakeApp();
  const slowRequest = app.request;
  const gate = new Promise((r) => { release = r; });
  app.request = async (method, path, body) => { if (method === 'PUT') await gate; return slowRequest(method, path, body); };
  const { ctl } = setup({ app });
  const a = ctl.flip('pacing');
  ctl.flip('pacing');
  ctl.flip('design');
  await tick();
  assert.equal(ctl.view().busy, 'pacing');
  release();
  await a;
  assert.equal(app.writes().length, 1);
  assert.equal(ctl.view().busy, null);
});

test('a refusal leaves the switch where the app says it is, with a plain reason from the code (not the app\'s words)', async () => {
  const { ctl } = setup({ app: fakeApp({ putFails: Object.assign(new Error('Settings are invalid: secret path C:/private'), { code: 'validation_failed', status: 400 }) }) });
  await ctl.flip('design');
  assert.equal(ctl.view().switches.design.on, false);
  assert.deepEqual({ tone: ctl.view().switchMessage.tone, kind: ctl.view().switchMessage.kind }, { tone: 'error', kind: 'other' });
  assert.ok(!JSON.stringify(ctl.view().switchMessage).includes('private'));
  assert.equal(ctl.view().busy, null);
});

test('"laptop only" from the app is said, the switch stays, and the page is told to limit itself to a phone\'s rights', async () => {
  const { ctl, state } = setup({ app: fakeApp({ putFails: Object.assign(new Error('only on the laptop'), { code: 'laptop_only', status: 403 }) }) });
  await ctl.flip('suggest');
  assert.equal(ctl.view().switchMessage.kind, 'laptop');
  assert.equal(ctl.view().switches.suggest.on, false);
  assert.equal(state.phoneSeen, 1);
});

test('a page opened before the app restarted is told to reload, an offline app is said to be offline', async () => {
  for (const [code, kind] of [['csrf', 'stale'], ['bad_origin', 'stale'], ['offline', 'offline'], ['timeout', 'offline']]) {
    const { ctl } = setup({ app: fakeApp({ putFails: Object.assign(new Error('x'), { code }) }) });
    await ctl.flip('pacing');
    assert.equal(ctl.view().switchMessage.kind, kind, code);
  }
});

test('the change went through but the read back fails: the switch is not drawn as changed and the page says it cannot read it', async () => {
  const { ctl } = setup({ app: fakeApp({ getAfterPutFails: true }) });
  await ctl.flip('pacing');
  assert.equal(ctl.view().switches.pacing.on, false, 'the pressed value is never trusted');
  assert.equal(ctl.view().switchMessage.kind, 'unread');
});

test('the app answers ok but does not keep the change: what the read back shows wins, and it is said', async () => {
  const { ctl } = setup({ app: fakeApp({ keepsChange: false }) });
  await ctl.flip('pacing');
  assert.equal(ctl.view().switches.pacing.on, false);
  assert.equal(ctl.view().switchMessage.kind, 'differs');
});

test('Suggest edits cannot be turned on while AI Edit uses the main AI (nothing is sent), but it can always be turned off', async () => {
  const settings = SETTINGS();
  settings.aiEdit = { ai: 'main', proposals: false, pacingHints: false };
  const off = setup({ app: fakeApp({ settings }) });
  assert.deepEqual(off.ctl.view().switches.suggest, { on: false, disabled: true, needsFree: true });
  await off.ctl.flip('suggest');
  assert.deepEqual(off.app.calls, []);
  settings.aiEdit.proposals = true;
  const on = setup({ app: fakeApp({ settings }) });
  await on.ctl.flip('suggest');
  assert.deepEqual(on.app.writes(), [['PUT', '/api/settings', { aiEdit: { proposals: false } }]]);
});

test('an unknown switch or a hostile id sends nothing', async () => {
  const { app, ctl } = setup();
  for (const id of ['', '__proto__', 'constructor', 'aiEdit.proposals', 7, null, undefined]) await ctl.flip(id);
  assert.deepEqual(app.calls, []);
});

// ---------- money and leaving ----------
test('across a whole session every call is a read or the small settings write: nothing is a test call, a generation or a POST', async () => {
  const app = fakeApp({ lists: { openai: 'fail' } });
  const { ctl } = setup({ app });
  await ctl.load();
  await ctl.pick('anthropic');
  await ctl.pick('openai');
  await ctl.pick('local');
  await ctl.pick('template');
  await ctl.refresh();
  await ctl.flip('suggest');
  await ctl.flip('design');
  const kinds = new Set(app.calls.map(([m, p]) => `${m} ${withoutQuery(p)}`));
  assert.deepEqual([...kinds].sort(), ['GET /api/ai/health', 'GET /api/ai/models', 'GET /api/secrets', 'GET /api/settings', 'PUT /api/settings']);
});

test('a page that was left: a late answer draws nothing and stages nothing', async () => {
  let release;
  const slow = new Promise((r) => { release = r; });
  const { ctl, store, state } = setup({ app: fakeApp({ lists: { anthropic: slow } }) });
  let draws = 0;
  ctl.subscribe(() => { draws += 1; });
  const waiting = ctl.pick('anthropic');
  await tick();
  const before = draws;
  ctl.destroy();
  release();
  await waiting;
  await flush();
  assert.equal(draws, before);
  assert.equal(store.count(), 0);
  assert.equal(state.staged, 0);
});

// ---------- the review round ----------
test('while the Save bar is saving, a switch sends nothing (and works again when the save is done)', async () => {
  const app = fakeApp();
  const flags = { saving: true };
  const store = createEditStore({ settings: app.live, memory: {} });
  const ctl = createAiController({ request: app.request, store, saving: () => flags.saving });
  assert.equal(ctl.view().saving, true);
  await ctl.flip('pacing');
  await ctl.flip('design');
  assert.deepEqual(app.calls, []);
  flags.saving = false;
  await ctl.flip('pacing');
  assert.deepEqual(app.writes(), [['PUT', '/api/settings', { aiEdit: { pacingHints: true } }]]);
});

test('the controller tells whether a switch is being saved (the page holds Save back meanwhile)', async () => {
  let release;
  const app = fakeApp();
  const real = app.request;
  const gate = new Promise((r) => { release = r; });
  app.request = async (m, p, b) => { if (m === 'PUT') await gate; return real(m, p, b); };
  const { ctl } = setup({ app });
  assert.equal(ctl.switching(), false);
  const pending = ctl.flip('design');
  await tick();
  assert.equal(ctl.switching(), true);
  release();
  await pending;
  assert.equal(ctl.switching(), false);
});

test('a "laptop only" answer to a switch that comes after the controller was destroyed does not tell the page', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const app = fakeApp({ putFails: Object.assign(new Error('x'), { code: 'laptop_only', status: 403 }) });
  const real = app.request;
  app.request = async (m, p, b) => { if (m === 'PUT') await gate; return real(m, p, b); };
  const { ctl, state } = setup({ app });
  const pending = ctl.flip('suggest');
  await tick();
  ctl.destroy();
  release();
  await pending;
  assert.equal(state.phoneSeen, 0);
});

// ---------- a newer free model ----------
const withHelium = ({ source = 'live', settings } = {}) => {
  const app = fakeApp(settings ? { settings } : {});
  const base = app.request;
  const free = { inputPerMTok: 0, outputPerMTok: 0, freeTier: true };
  app.request = async (method, path, body) => (path.startsWith('/api/ai/models')
    ? { models: [{ id: 'gemini-helium', price: free, newest: true }, { id: 'gemini-3.8-flash', price: free }], source, keySet: true }
    : base(method, path, body));
  return app;
};

test('a newer free model in his key\'s own list is said, and his press stages it without saving', async () => {
  const { app, ctl, store, state } = setup({ app: withHelium() });
  await ctl.load();
  await flush();
  assert.equal(ctl.view().chooser.model.current, 'gemini-3.8-flash', 'nothing changes by itself');
  assert.equal(ctl.view().chooser.model.newer, 'gemini-helium');
  assert.equal(ctl.view().chooser.staged, false);
  ctl.pickModel(ctl.view().chooser.model.newer);
  assert.equal(ctl.view().chooser.model.current, 'gemini-helium');
  assert.equal(ctl.view().chooser.model.newer, null);
  assert.equal(ctl.view().chooser.staged, true);
  assert.equal(state.staged, 1);
  assert.deepEqual(buildPatch(store).settings, { ai: { gemini: { model: 'gemini-helium' } } });
  assert.deepEqual(app.writes(), []);
});

test('nothing is said for the app\'s own offline list, nor when his key has billing on', async () => {
  const offline = setup({ app: withHelium({ source: 'built-in' }) });
  await offline.ctl.load();
  await flush();
  assert.equal(offline.ctl.view().chooser.model.newer, null);
  const billed = setup({ app: withHelium({ settings: SETTINGS({ ai: { ...SETTINGS().ai, gemini: { model: 'gemini-3.8-flash', freeTier: false } } }) }) });
  await billed.ctl.load();
  await flush();
  assert.equal(billed.ctl.view().chooser.model.newer, null);
});
