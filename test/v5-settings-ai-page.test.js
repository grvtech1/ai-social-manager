// App v5 (UI3 Settings slice B2): the AI group's live part in the page, run on small stand-in elements (no browser, no network, no real AI or key).
// What this proves: the part reads only when it is on screen; a radio pick or a model pick reaches the edit store and tells the page; focus stays on the
// control that was used after the part is drawn again, and focus somewhere else is left alone; a double press sends one request; a phone has no
// control and sends nothing; a page that was left draws nothing and answers no click. What it cannot prove: real focus, layout, a screen reader.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEditStore, buildPatch } from '../public/v5/features/settings/settings.model.js';
import { mountAi } from '../public/v5/features/settings/ai.page.js';

const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 14; i += 1) await tick(); };

const SETTINGS = () => ({
  ai: { provider: 'gemini', gemini: { model: 'g-flash', freeTier: true }, anthropic: { model: 'c-sonnet' }, openaiCompatible: { model: 'gpt-x' }, local: { model: 'llama' }, freeFallbacks: true, fallbackChain: ['gemini'] },
  aiEdit: { ai: 'free', proposals: false, pacingHints: false },
  imagePosts: { designTools: false },
});
const MODELS = { gemini: ['g-flash', 'g-pro'], anthropic: ['c-sonnet', 'c-opus'], openai: ['gpt-x'], local: ['llama'] };

function fakeApp({ hold = null } = {}) {
  const live = SETTINGS();
  const calls = [];
  const request = async (method, path, body) => {
    calls.push([method, path, body]);
    const [route, query = ''] = path.split('?');
    if (route === '/api/ai/models') return { models: (MODELS[new URLSearchParams(query).get('provider')] ?? []).map((id) => ({ id, price: null })), source: 'live', keySet: true };
    if (route === '/api/ai/health') return { legs: [] };
    if (route === '/api/secrets') return [{ name: 'gemini_api_key', configured: true }];
    if (method === 'PUT' && route === '/api/settings') { if (hold) await hold; for (const [k, v] of Object.entries(body)) live[k] = { ...live[k], ...v }; return live; }
    if (route === '/api/settings') return { settings: structuredClone(live) };
    throw new Error(`unexpected ${method} ${path}`);
  };
  return { request, calls, live, writes: () => calls.filter(([m]) => m !== 'GET') };
}

function rig({ phone = false, app = fakeApp(), withSlot = true } = {}) {
  const doc = { activeElement: null, body: { name: 'body' } };
  doc.activeElement = doc.body;
  const make = (props) => {
    const node = { ...props, focused: 0, closest: (sel) => (sel === '[data-ai]' && props.dataset.ai ? node : null), focus() { node.focused += 1; doc.activeElement = node; } };
    return node;
  };
  /** A slot of the page. There are two: the answer with the choice, and the part inside "More options". */
  const makeBox = () => ({
    html: '', nodes: [],
    get innerHTML() { return this.html; },
    set innerHTML(value) {
      if (this.nodes.includes(doc.activeElement)) doc.activeElement = doc.body; // the element that had focus is gone
      this.html = value;
      this.nodes = [];
      for (const m of String(value).matchAll(/<(?:input|select|button)\b[^>]*data-ai="(\w+)"[^>]*>/g)) {
        this.nodes.push(make({ dataset: { ai: m[1], id: m[0].match(/data-id="(\w+)"/)?.[1] }, value: m[0].match(/\svalue="([^"]*)"/)?.[1] ?? '', tag: m[0] }));
      }
    },
    contains(n) { return this.nodes.includes(n); },
    querySelector(sel) {
      const { nodes } = this;
      let m = sel.match(/^\[data-ai="choice"\]\[value="(\w+)"\]$/);
      if (m) return nodes.find((n) => n.dataset.ai === 'choice' && n.value === m[1]) ?? null;
      m = sel.match(/^\[data-ai="flip"\]\[data-id="(\w+)"\]$/);
      if (m) return nodes.find((n) => n.dataset.ai === 'flip' && n.dataset.id === m[1]) ?? null;
      m = sel.match(/^\[data-ai="(model|refresh)"\]$/);
      return m ? nodes.find((n) => n.dataset.ai === m[1]) ?? null : null;
    },
  });
  const slots = [makeBox(), makeBox()];
  const nodesNow = () => slots.flatMap((s) => s.nodes);
  const box = { get innerHTML() { return slots.map((s) => s.html).join(''); } };
  const handlers = { change: [], click: [] };
  const view = { querySelector: (sel) => (!withSlot ? null : sel === '[data-slot="ai"]' ? slots[0] : sel === '[data-slot="ai-more"]' ? slots[1] : null) };
  const store = createEditStore({ settings: app.live, memory: {} });
  const state = { alive: true, phone, phoneSeen: 0, staged: 0, reloads: 0 };
  const ai = mountAi({
    view, doc, request: app.request, store, aiPause: null, isAlive: () => state.alive, reload: () => { state.reloads += 1; },
    listen: (type, fn) => handlers[type].push(fn),
    phone: () => state.phone, onPhone: () => { state.phone = true; state.phoneSeen += 1; }, onStaged: () => { state.staged += 1; },
  });
  const node = (kind, pick) => nodesNow().find((n) => n.dataset?.ai === kind && (pick === undefined || n.value === pick || n.dataset.id === pick));
  return {
    app, doc, box, ai, state, store, node, nodes: nodesNow,
    change: (el, value) => { if (value !== undefined) el.value = value; for (const fn of handlers.change) fn({ target: el }); },
    click: (el) => { el.focus(); for (const fn of handlers.click) fn({ target: el }); },
    fire: (el) => { for (const fn of handlers.click) fn({ target: el }); },
    listeners: () => handlers.change.length + handlers.click.length,
  };
}

test('show() reads the keys, the numbers and the saved AI\'s models and draws the part; looking sends no write', async () => {
  const r = rig();
  r.ai.show();
  await flush();
  assert.match(r.box.innerHTML, /Main AI/);
  assert.match(r.box.innerHTML, /<option value="g-pro">/);
  assert.deepEqual(r.app.calls.map(([m, p]) => `${m} ${p}`).sort(), ['GET /api/ai/health', 'GET /api/ai/models?provider=gemini', 'GET /api/secrets']);
  assert.deepEqual(r.app.writes(), []);
});

test('with no AI slot on the page nothing is requested', async () => {
  const r = rig({ withSlot: false });
  r.ai.show();
  r.ai.redraw();
  await flush();
  assert.deepEqual(r.app.calls, []);
});

test('picking Claude stages the provider in the page\'s store, tells the page, keeps focus on the radio and saves nothing', async () => {
  const r = rig();
  r.ai.show();
  await flush();
  const radio = r.node('choice', 'anthropic');
  radio.focus();
  r.change(radio);
  await flush();
  assert.deepEqual(buildPatch(r.store).settings, { ai: { provider: 'anthropic' } });
  assert.equal(r.state.staged, 1);
  assert.match(r.node('choice', 'anthropic').tag, /\schecked/);
  assert.equal(r.doc.activeElement, r.node('choice', 'anthropic'), 'focus is on the new radio (the old one was replaced by the redraw)');
  assert.match(r.box.innerHTML, /Not saved yet/);
  assert.deepEqual(r.app.writes(), []);
});

test('a model pick of the list is staged; a value that is not in the list is ignored', async () => {
  const r = rig();
  r.ai.show();
  await flush();
  const select = r.node('model');
  r.change(select, 'not-listed');
  assert.equal(r.store.count(), 0);
  r.change(r.node('model'), 'g-pro');
  await flush();
  assert.deepEqual(buildPatch(r.store).settings, { ai: { gemini: { model: 'g-pro' } } });
  assert.equal(r.doc.activeElement, r.doc.body, 'focus was not on it, so it is not taken');
});

test('focus that is somewhere else (another group, a field) is left alone when the part is drawn again', async () => {
  const r = rig();
  r.ai.show();
  await flush();
  const elsewhere = { name: 'a field of another group' };
  r.doc.activeElement = elsewhere;
  r.ai.redraw();
  assert.equal(r.doc.activeElement, elsewhere);
});

test('a switch: one request even when pressed twice, focus stays on the switch, the state shown is the one read back', async () => {
  let release;
  const r = rig({ app: fakeApp({ hold: new Promise((res) => { release = res; }) }) });
  r.ai.show();
  await flush();
  const sw = r.node('flip', 'pacing');
  r.click(sw);
  r.fire(sw); // a second press that reaches the same button before the page has redrawn
  await flush();
  assert.match(r.node('flip', 'pacing').tag, /aria-busy="true"/);
  release();
  await flush();
  assert.deepEqual(r.app.writes(), [['PUT', '/api/settings', { aiEdit: { pacingHints: true } }]]);
  assert.match(r.node('flip', 'pacing').tag, /aria-checked="true"/);
  assert.equal(r.doc.activeElement, r.node('flip', 'pacing'));
  assert.match(r.box.innerHTML, /Pacing hints are on\./);
  assert.equal(r.store.count(), 0);
});

test('Refresh asks for a fresh list once', async () => {
  const r = rig();
  r.ai.show();
  await flush();
  r.click(r.node('refresh'));
  await flush();
  assert.equal(r.app.calls.filter(([, p]) => p.endsWith('&refresh=1')).length, 1);
  assert.equal(r.doc.activeElement, r.node('refresh'));
});

test('a phone draws words only and its clicks and changes send nothing', async () => {
  const r = rig({ phone: true });
  r.ai.show();
  r.ai.redraw();
  await flush();
  assert.doesNotMatch(r.box.innerHTML, /<input|<button|<select|data-ai=/);
  assert.deepEqual(r.app.calls, [], 'a phone reads nothing extra');
  const stale = { dataset: { ai: 'flip', id: 'pacing' }, value: '', closest: () => stale };
  r.fire(stale);
  r.change({ dataset: { ai: 'choice' }, value: 'anthropic', closest() { return this; } });
  await flush();
  assert.deepEqual(r.app.calls, []);
  assert.equal(r.store.count(), 0);
});

test('when the app says "laptop only" the page is told, and the part is drawn as words', async () => {
  const app = fakeApp();
  const real = app.request;
  app.request = async (method, path, body) => { if (method === 'PUT') throw Object.assign(new Error('x'), { code: 'laptop_only', status: 403 }); return real(method, path, body); };
  const r = rig({ app });
  r.ai.show();
  await flush();
  r.click(r.node('flip', 'design'));
  await flush();
  assert.equal(r.state.phoneSeen, 1);
  r.ai.redraw();
  assert.doesNotMatch(r.box.innerHTML, /<button|data-ai=/);
});

test('a page that was left draws nothing and answers no click; leaving removes what the part started', async () => {
  const r = rig();
  r.ai.show();
  await flush();
  assert.equal(r.listeners(), 2, 'two listeners, both through the page\'s own listen (so the page removes them)');
  const before = r.box.innerHTML;
  const sw = r.node('flip', 'design');
  r.state.alive = false;
  r.fire(sw);
  r.change(r.node('choice', 'anthropic'));
  r.ai.redraw();
  await flush();
  assert.equal(r.box.innerHTML, before);
  assert.deepEqual(r.app.writes(), []);
  r.ai.destroy();
  assert.equal(r.store.count(), 0);
});

test('discarding the edits drops a pick that is still waiting for its list', async () => {
  let release;
  const app = fakeApp();
  const real = app.request;
  const slow = new Promise((res) => { release = res; });
  app.request = async (method, path, body) => { if (path === '/api/ai/models?provider=anthropic') await slow; return real(method, path, body); };
  const r = rig({ app });
  r.ai.show();
  await flush();
  r.change(r.node('choice', 'anthropic'));
  await tick();
  assert.match(r.box.innerHTML, /Loading the list of models/);
  r.ai.cancelPick();
  release();
  await flush();
  assert.equal(r.store.count(), 0);
  assert.match(r.node('choice', 'gemini').tag, /\schecked/);
});

test('a page that is out of date offers Reload page and no Try again, and pressing it reloads once', async () => {
  const app = fakeApp();
  const real = app.request;
  app.request = async (method, path, body) => { if (method === 'PUT') throw Object.assign(new Error('x'), { code: 'csrf', status: 403 }); return real(method, path, body); };
  const r = rig({ app });
  r.ai.show();
  await flush();
  r.click(r.node('flip', 'design'));
  await flush();
  assert.match(r.box.innerHTML, /data-ai="reload"[^>]*>Reload page</);
  assert.doesNotMatch(r.box.innerHTML, /Try again/);
  const before = r.app.calls.length;
  r.click(r.node('reload'));
  await flush();
  assert.equal(r.state.reloads, 1);
  assert.equal(r.app.calls.length, before, 'reloading is not a request');
  assert.equal(r.state.phoneSeen, 0, 'a stale page is not a phone');
});
