// App v5 (UI3 Settings slice B2): the AI group inside the Settings screen (settings.route.js -> settings.page.js), on stand-in elements and a
// stand-in app (no browser, no network, no real AI, no key, no paid call). What this proves: the group opens by its address and by the menu and reads
// (a list, never a write) only when it is on screen; a pick is staged in the SAME edit store and saved by the same Save bar with a small nested
// patch; a failed list stages nothing; Discard and the leave question cover the pick; the three switches are their own small requests and are read
// back; typing an AI field and saving it names a wrong value in words; a phone reads and sends nothing extra; leaving removes every listener.
// What it cannot prove: real focus, real layout, a real screen reader.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLeaveRegistry } from '../public/v2/core/leave-guard.js';

globalThis.document ??= { querySelector: () => null }; // the shared request code reads the page's token when it loads
const { mount } = await import('../public/v5/features/settings/settings.route.js');
const { settings: W } = await import('../public/v5/strings/en.settings.js');

const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 16; i += 1) await tick(); };

const SETTINGS = () => ({
  ai: { provider: 'gemini', gemini: { model: 'g-flash', freeTier: true }, anthropic: { model: 'c-sonnet' }, openaiCompatible: { model: 'gpt-x' }, local: { model: 'llama', threads: 2 }, freeFallbacks: true, fallbackChain: ['gemini'] },
  budget: { dailyUsd: 2 },
  aiEdit: { ai: 'free', proposals: false, pacingHints: false },
  imagePosts: { designTools: false },
});
const MODELS = { gemini: ['g-flash', 'g-pro'], anthropic: ['c-sonnet', 'c-opus'], openai: ['gpt-x'], local: ['llama'] };
const merge = (to, from) => { for (const [k, v] of Object.entries(from)) { if (v && typeof v === 'object' && !Array.isArray(v)) { to[k] = to[k] ?? {}; merge(to[k], v); } else to[k] = v; } };

function rig({ hostname = 'localhost', route = { rest: ['ai'], params: {} }, lists = {}, putRule = null } = {}) {
  const doc = { activeElement: null, body: { name: 'body' }, addEventListener() {}, removeEventListener() {} };
  doc.activeElement = doc.body;
  const live = SETTINGS();
  const calls = [];
  const api = async (method, path, body) => {
    calls.push([method, path, body]);
    const [base, query = ''] = path.split('?');
    if (base === '/api/ai/models') {
      const id = new URLSearchParams(query).get('provider');
      if (lists[id] instanceof Promise) await lists[id];
      if (lists[id] === 'fail') throw Object.assign(new Error('provider down: key=FAKE-SECRET-123'), { code: 'bad_gateway', status: 502 });
      return { models: (MODELS[id] ?? []).map((m) => ({ id: m, price: null })), source: 'live', keySet: true };
    }
    if (base === '/api/ai/health') return { legs: [] };
    if (base === '/api/secrets') return [{ name: 'gemini_api_key', configured: true }];
    if (method === 'PUT' && base === '/api/settings') { if (putRule) putRule(body); merge(live, body); return structuredClone(live); }
    if (method === 'GET' && base === '/api/settings') return { settings: structuredClone(live), brandMemory: {}, problems: [], aiPause: null };
    throw new Error(`unexpected call ${method} ${path}`);
  };

  // the AI slot: its elements are made from the markup it is given
  let nodes = [];
  const slot = {
    html: '',
    get innerHTML() { return this.html; },
    set innerHTML(v) {
      if (nodes.includes(doc.activeElement)) doc.activeElement = doc.body;
      this.html = v;
      nodes = [...String(v).matchAll(/<(?:input|select|button)\b[^>]*data-ai="(\w+)"[^>]*>/g)].map((m) => {
        const n = { dataset: { ai: m[1], id: m[0].match(/data-id="(\w+)"/)?.[1] }, value: m[0].match(/\svalue="([^"]*)"/)?.[1] ?? '', tag: m[0], focus() { doc.activeElement = n; }, closest: (sel) => (sel === '[data-ai]' ? n : null) };
        return n;
      });
    },
    contains: (n) => nodes.includes(n),
    querySelector(sel) {
      let m = sel.match(/^\[data-ai="choice"\]\[value="(\w+)"\]$/);
      if (m) return nodes.find((n) => n.dataset.ai === 'choice' && n.value === m[1]) ?? null;
      m = sel.match(/^\[data-ai="flip"\]\[data-id="(\w+)"\]$/);
      if (m) return nodes.find((n) => n.dataset.ai === 'flip' && n.dataset.id === m[1]) ?? null;
      m = sel.match(/^\[data-ai="(model|refresh)"\]$/);
      return m ? nodes.find((n) => n.dataset.ai === m[1]) ?? null : null;
    },
  };
  // one number field of the cards (a stand-in box), so typing and saving an AI field can be driven
  const attrs = new Map();
  const input = { value: '2', hidden: false, setAttribute: (k, v) => attrs.set(k, String(v)), getAttribute: (k) => attrs.get(k) ?? null, removeAttribute: (k) => attrs.delete(k), focus() { doc.activeElement = input; } };
  const err = { textContent: '', hidden: true, id: 'e' };
  const threadsBox = {
    dataset: { path: 'ai.local.threads', kind: 'number' }, hidden: false,
    querySelector: (sel) => (sel === '.set-err' ? err : sel.startsWith('input:not') ? input : null),
    querySelectorAll: () => [], closest: (sel) => (sel === '.set-panel' ? null : null),
  };
  input.closest = (sel) => (sel === '.set-ctl' ? threadsBox : null);

  const handlers = new Map();
  const counts = { added: 0, removed: 0 };
  let barHtml = '';
  const bar = { set innerHTML(v) { barHtml = v; }, get innerHTML() { return barHtml; } };
  const status = { focus() {} };
  const view = {
    innerHTML: '', ownerDocument: doc,
    addEventListener(type, fn) { counts.added += 1; handlers.set(type, [...(handlers.get(type) ?? []), fn]); },
    removeEventListener(type, fn) { counts.removed += 1; handlers.set(type, (handlers.get(type) ?? []).filter((f) => f !== fn)); },
    removeAttribute() {}, setAttribute() {}, contains: () => false,
    querySelector(sel) {
      if (sel === '[data-slot="ai"]') return slot;
      if (sel === '#set-bar') return bar;
      if (sel === '#set-status') return /id="set-status"/.test(barHtml) ? status : null;
      return null;
    },
    querySelectorAll: (sel) => (sel === '.set-ctl, .set-ro' ? [threadsBox] : []),
  };
  const win = { location: { hostname, hash: '#/settings' }, confirmAsked: [], confirmAnswer: false, CustomEvent, dispatchEvent() {}, confirm(t) { win.confirmAsked.push(t); return win.confirmAnswer; }, addEventListener() {}, removeEventListener() {} };
  const leave = createLeaveRegistry();
  const stop = mount(view, route, { win, api, leave: leave.set });
  const fire = (type, target, extra = {}) => { for (const fn of handlers.get(type) ?? []) fn({ target, preventDefault() {}, ...extra }); };
  const node = (kind, pick) => nodes.find((n) => n.dataset?.ai === kind && (pick === undefined || n.value === pick || n.dataset.id === pick));
  const goGroup = (id) => fire('click', { closest: (sel) => (sel === '[data-go]' ? { dataset: { go: id } } : null) });
  const actNode = (name) => ({ closest: (sel) => (sel === '[data-act]' ? { dataset: { act: name } } : null) });
  return {
    view, slot, win, calls, live, stop, counts, node, fire, goGroup, leave, threadsBox, input, err, barText: () => barHtml.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(),
    pick: (id) => fire('change', node('choice', id)),
    press: (n) => { n.focus(); fire('click', n); },
    save: async () => { fire('keydown', view, { key: 's', ctrlKey: true }); await flush(); },
    discard: async () => { fire('click', actNode('discard')); await flush(); },
    puts: () => calls.filter(([m]) => m === 'PUT'),
    nonGets: () => calls.filter(([m]) => m !== 'GET'),
    where: () => calls.map(([m, p]) => `${m} ${p}`),
  };
}

test('#/settings/ai opens the AI group and reads the keys, the numbers and the saved AI\'s models once; it sends no write and no refresh', async () => {
  const r = rig();
  await flush();
  assert.deepEqual(r.where().sort(), ['GET /api/ai/health', 'GET /api/ai/models?provider=gemini', 'GET /api/secrets', 'GET /api/settings']);
  assert.match(r.view.innerHTML, /<section class="set-panel" id="set-p-ai"[^>]*>/);
  assert.doesNotMatch(r.view.innerHTML.match(/<section class="set-panel" id="set-p-ai"[^>]*>/)[0], /hidden/);
  assert.match(r.slot.innerHTML, /<fieldset class="set-seg ai-choices"/);
  assert.deepEqual(r.nonGets(), []);
  r.stop();
});

test('a link to one AI field opens the AI group (and reads); another group reads nothing about AI until the AI menu button is pressed', async () => {
  const deep = rig({ route: { rest: [], params: { field: 'ai.local.baseUrl' } } });
  await flush();
  assert.ok(deep.where().includes('GET /api/ai/health'), 'a field link opens the AI group');
  deep.stop();
  const other = rig({ route: { rest: ['rules'], params: {} } });
  await flush();
  assert.deepEqual(other.where(), ['GET /api/settings']);
  other.goGroup('ai');
  await flush();
  assert.ok(other.where().includes('GET /api/ai/health'));
  assert.equal(other.where().filter((c) => c.startsWith('GET /api/ai/models')).length, 1);
  other.goGroup('rules');
  other.goGroup('ai');
  await flush();
  assert.equal(other.where().filter((c) => c.startsWith('GET /api/ai/models')).length, 1, 'the list that was read is not asked for again');
  assert.equal(other.where().filter((c) => c === 'GET /api/ai/health').length, 2, 'the free AIs\' numbers are read fresh');
  other.stop();
});

test('a pick is staged in the page\'s store, saved by the same Save bar with a small nested patch, and then it is the saved AI', async () => {
  const r = rig();
  await flush();
  r.pick('anthropic');
  await flush();
  assert.deepEqual(r.puts(), [], 'picking sends nothing');
  assert.match(r.barText(), /1 change/i);
  await r.save();
  assert.deepEqual(r.puts(), [['PUT', '/api/settings', { ai: { provider: 'anthropic' } }]]);
  assert.deepEqual(r.nonGets().map(([m, p]) => `${m} ${p}`), ['PUT /api/settings'], 'nothing else was written, nothing is a test or a generation call');
  assert.match(r.node('choice', 'anthropic').tag, /\schecked/);
  assert.match(r.slot.innerHTML.match(/<label class="set-opt ai-choice">(?:(?!<\/label>)[\s\S])*value="anthropic"[\s\S]*?<\/label>/)[0], /In use now/, 'the saved AI is now Claude');
  assert.doesNotMatch(r.slot.innerHTML, /Not saved yet/);
  r.stop();
});

test('a model pick and a provider pick travel together in one patch, and the models of the other AIs are not in it', async () => {
  const r = rig();
  await flush();
  r.pick('anthropic');
  await flush();
  r.fire('change', Object.assign(r.node('model'), { value: 'c-opus' }));
  await flush();
  r.pick('openai');
  await flush();
  r.pick('anthropic');
  await flush();
  r.fire('change', Object.assign(r.node('model'), { value: 'c-opus' }));
  await r.save();
  assert.deepEqual(r.puts().map(([, , b]) => b), [{ ai: { provider: 'anthropic', anthropic: { model: 'c-opus' } } }]);
  r.stop();
});

test('a list that fails stages nothing: the radio goes back, the sentence is plain, Save has nothing to send, and the app\'s words are not shown', async () => {
  const r = rig({ lists: { anthropic: 'fail' } });
  await flush();
  r.pick('anthropic');
  await flush();
  assert.match(r.node('choice', 'gemini').tag, /\schecked/);
  assert.match(r.slot.innerHTML, /The list of models could not be loaded\. The main AI was not changed\./);
  assert.doesNotMatch(r.slot.innerHTML, /provider down|FAKE-SECRET/);
  await r.save();
  assert.deepEqual(r.puts(), []);
  assert.equal(r.leave.get()({}), true, 'nothing to lose, so leaving is not asked about');
  r.stop();
});

test('an unsaved pick is asked about when leaving, and Discard takes the pick back', async () => {
  const r = rig();
  await flush();
  r.pick('anthropic');
  await flush();
  const answer = r.leave.get()({});
  assert.notEqual(answer, true, 'leaving is asked about while a pick is not saved');
  await answer;
  assert.deepEqual(r.win.confirmAsked, [W.leave]);
  await r.discard();
  assert.match(r.node('choice', 'gemini').tag, /\schecked/, 'the saved AI is shown again');
  assert.doesNotMatch(r.slot.innerHTML, /Not saved yet/);
  assert.equal(r.leave.get()({}), true);
  r.stop();
});

test('the three switches are their own small requests, read back, and never go through the Save bar', async () => {
  const r = rig();
  await flush();
  r.press(r.node('flip', 'pacing'));
  await flush();
  r.press(r.node('flip', 'suggest'));
  await flush();
  r.press(r.node('flip', 'design'));
  await flush();
  assert.deepEqual(r.puts().map(([, , b]) => b), [{ aiEdit: { pacingHints: true } }, { aiEdit: { proposals: true } }, { imagePosts: { designTools: true } }]);
  assert.equal(r.where().filter((c) => c === 'GET /api/settings').length, 4, 'the page\'s own read, then one read after each switch');
  assert.match(r.node('flip', 'design').tag, /aria-checked="true"/);
  assert.match(r.slot.innerHTML, /Design tools for image posts are on\./);
  assert.equal(r.leave.get()({}), true, 'a switch is saved already: nothing is waiting for Save');
  r.stop();
});

test('typing a wrong value into an AI field and pressing Save names it in words (never its dotted key) and sends nothing', async () => {
  const r = rig();
  await flush();
  r.input.value = '9';
  r.fire('input', r.input);
  await r.save();
  assert.deepEqual(r.puts(), []);
  assert.match(r.barText(), /Local AI CPU threads \(1 to 4\)/);
  assert.doesNotMatch(r.barText(), /ai\.local/);
  r.stop();
});

test('a right value typed into an AI field is saved as the older nested patch, together with a pick', async () => {
  const r = rig();
  await flush();
  r.input.value = '3';
  r.fire('input', r.input);
  r.pick('local');
  await flush();
  await r.save();
  assert.deepEqual(r.puts().map(([, , b]) => b), [{ ai: { local: { threads: 3 }, provider: 'local' } }]);
  r.stop();
});

test('on a phone address the group reads nothing extra and shows words; a stale click on a switch sends nothing', async () => {
  const r = rig({ hostname: '192.168.0.9' });
  await flush();
  assert.deepEqual(r.where(), ['GET /api/settings']);
  assert.doesNotMatch(r.slot.innerHTML, /<button|<input|<select/);
  assert.match(r.slot.innerHTML, /Suggest edits \(beta\)/);
  r.fire('click', { closest: (sel) => (sel === '[data-ai]' ? { dataset: { ai: 'flip', id: 'design' } } : null) });
  await flush();
  assert.deepEqual(r.nonGets(), []);
  r.stop();
});

test('"laptop only" from the app to a switch: the switch stays, the page limits itself to a phone\'s rights', async () => {
  const r = rig({ putRule: () => { throw Object.assign(new Error('only on the laptop'), { code: 'laptop_only', status: 403 }); } });
  await flush();
  r.press(r.node('flip', 'design'));
  await flush();
  assert.ok(r.view.innerHTML.includes(W.phoneLine), 'the whole page is read-only now');
  assert.doesNotMatch(r.slot.innerHTML, /<button/);
  r.stop();
});

test('leaving removes every listener the AI group added, and a late list draws nothing', async () => {
  let release;
  const r = rig({ lists: { gemini: new Promise((res) => { release = res; }) } });
  await flush();
  assert.match(r.slot.innerHTML, /Loading the list of models/);
  r.stop();
  assert.equal(r.counts.added, r.counts.removed, 'every listener of the page, the AI group included, was removed');
  const before = r.slot.innerHTML;
  release();
  await flush();
  assert.equal(r.slot.innerHTML, before);
  assert.deepEqual(r.nonGets(), []);
});
