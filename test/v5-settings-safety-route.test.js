// App v5 (UI3 Settings slice B1): the Safety group inside the Settings screen (settings.route.js -> settings.page.js), on stand-in elements.
// What this proves: the group is the first one and opens by default and by #/settings/safety; the state of the app is read only when the group is
// on screen; a press never goes through the Save bar (no PUT /api/settings); a phone-limited page still stops and pauses but never releases or
// resumes; "laptop only" from the app limits the page; leaving removes what the group added. What it cannot prove: real layout, real focus.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLeaveRegistry } from '../public/v2/core/leave-guard.js';

globalThis.document ??= { querySelector: () => null }; // the shared request code reads the page's token when it loads
const { mount } = await import('../public/v5/features/settings/settings.route.js');
const { safety: S } = await import('../public/v5/strings/en.safety.js');
const { returnWords: R } = await import('../public/v5/strings/en.return.js');

const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 14; i += 1) await tick(); };

const BACK = '#/make/cnt_x1?shot=l3&n=3';
const GO = '#/make/cnt_x1?shot=l3';

function rig({ hostname = 'localhost', route = { rest: ['safety'], params: {} }, stopped = false, paused = {}, opsRule = null } = {}) {
  const doc = { activeElement: null, body: { name: 'body' }, added: 0, removed: 0, addEventListener() { doc.added += 1; }, removeEventListener() { doc.removed += 1; } };
  doc.activeElement = doc.body;
  let nodes = [];
  const slot = {
    html: '',
    get innerHTML() { return this.html; },
    set innerHTML(v) {
      if (nodes.includes(doc.activeElement)) doc.activeElement = doc.body;
      this.html = v;
      nodes = [...String(v).matchAll(/<button[^>]*data-saf="(\w+)"[^>]*>/g)].map((m) => {
        const n = { dataset: { saf: m[1], key: m[0].match(/data-key="(\w+)"/)?.[1] }, tag: m[0], focus() { doc.activeElement = n; }, closest: (sel) => (sel === '[data-saf]' ? n : null) };
        return n;
      });
    },
    contains: (n) => nodes.includes(n),
    querySelector(sel) { const m = sel.match(/^\[data-saf="(\w+)"\](?:\[data-key="(\w+)"\])?$/); return m ? nodes.find((n) => n.dataset.saf === m[1] && (m[2] === undefined || n.dataset.key === m[2])) ?? null : null; },
  };
  const ops = { emergencyStop: stopped, paused: { worker: false, scheduler: false, paidGeneration: false, publishing: false, ...paused } };
  const calls = [];
  const api = async (method, path, body) => {
    calls.push([method, path, body]);
    if (method === 'GET' && path === '/api/settings') return { settings: { engineReels: { enabled: true } }, brandMemory: {}, problems: [] };
    if (opsRule) { const out = opsRule(method, path, body, ops); if (out !== undefined) return out; }
    if (method === 'GET' && path === '/api/ops') return { ops: structuredClone(ops), worker: { running: true, current: null, health: { ok: true } } };
    if (path === '/api/ops/emergency-stop') { ops.emergencyStop = Boolean(body.on); return structuredClone(ops); }
    if (path === '/api/ops/pause') { ops.paused[body.component] = Boolean(body.paused); return structuredClone(ops); }
    throw new Error('unexpected call');
  };
  const handlers = new Map();
  const counts = { added: 0, removed: 0 };
  const go = [{ dataset: { go: 'safety' } }];
  const view = {
    innerHTML: '', ownerDocument: doc,
    addEventListener(type, fn) { counts.added += 1; handlers.set(type, [...(handlers.get(type) ?? []), fn]); },
    removeEventListener(type, fn) { counts.removed += 1; handlers.set(type, (handlers.get(type) ?? []).filter((f) => f !== fn)); },
    removeAttribute() {}, setAttribute() {}, contains: () => false,
    querySelector: (sel) => (sel === '[data-slot="safety"]' ? slot : null),
    querySelectorAll: () => [],
  };
  const win = { reloads: 0, location: { hostname, hash: '#/settings', reload() { win.reloads += 1; } }, confirmAsked: [], CustomEvent, dispatchEvent() {}, confirm(t) { win.confirmAsked.push(t); return false; }, addEventListener() {}, removeEventListener() {} };
  const leave = createLeaveRegistry();
  const stop = mount(view, route, { win, api, leave: leave.set });
  const fire = (type, ev) => { for (const fn of handlers.get(type) ?? []) fn(ev); };
  const node = (saf, key) => nodes.find((n) => n.dataset.saf === saf && (key === undefined || n.dataset.key === key));
  const press = (n) => { n.focus(); fire('click', { target: n }); };
  const goSafety = () => fire('click', { target: { closest: (sel) => (sel === '[data-go]' ? go[0] : null) } });
  return { slot, doc, calls, view, win, stop, counts, node, press, goSafety, fire, posts: () => calls.filter(([m]) => m === 'POST'), puts: () => calls.filter(([m]) => m === 'PUT'), view_: view };
}

test('opened with no group named, the page opens at the start: it reads the stop and the sign-ins once for the line beside its name, and no section is open', async () => {
  const r = rig({ stopped: true, route: { rest: [], params: {} } });
  await flush();
  assert.deepEqual(r.calls.map(([m, p]) => `${m} ${p}`), ['GET /api/settings', 'GET /api/ops', 'GET /api/accounts']);
  assert.match(r.view.innerHTML, /data-open=""/);
  assert.match(r.view.innerHTML, /data-slot="safety"/);
  r.stop();
});

test('#/settings/safety opens the same group; another group does not read the state until Safety is opened', async () => {
  const same = rig({ route: { rest: ['safety'], params: {} } });
  await flush();
  assert.equal(same.calls.filter(([, p]) => p === '/api/ops').length, 1);
  same.stop();
  const other = rig({ route: { rest: ['rules'], params: {} } });
  await flush();
  assert.deepEqual(other.calls.map(([m, p]) => `${m} ${p}`), ['GET /api/settings'], 'nothing about the stop is asked for a page that does not show it');
  other.goSafety();
  await flush();
  assert.deepEqual(other.calls.map(([m, p]) => `${m} ${p}`), ['GET /api/settings', 'GET /api/ops']);
  assert.match(other.slot.innerHTML, /Emergency stop/);
  other.stop();
});

test('a stop and a pause are their own calls: the Save bar is never involved (no PUT /api/settings)', async () => {
  const r = rig();
  await flush();
  r.press(r.node('stop'));
  await flush();
  r.press(r.node('confirm'));
  await flush();
  r.press(r.node('pause', 'scheduler'));
  await flush();
  assert.deepEqual(r.posts().map(([, p, b]) => [p, b]), [['/api/ops/emergency-stop', { on: true }], ['/api/ops/pause', { component: 'scheduler', paused: true }]]);
  assert.deepEqual(r.puts(), []);
  assert.deepEqual(r.win.confirmAsked, [], 'the page\'s own confirm box is not used: the confirm is in the panel, with Cancel first');
  r.stop();
});

test('on a phone address: Stop and Pause go through; Release and Resume send nothing', async () => {
  const r = rig({ hostname: '192.168.0.9', stopped: true, paused: { scheduler: true } });
  await flush();
  assert.match(r.slot.innerHTML, /Only on the laptop/);
  r.press(r.node('stop'));
  await flush();
  r.press(r.node('pause', 'scheduler'));
  await flush();
  assert.deepEqual(r.posts(), [], 'no release and no resume was sent');
  r.press(r.node('pause', 'worker'));
  await flush();
  assert.deepEqual(r.posts().map(([, p, b]) => [p, b]), [['/api/ops/pause', { component: 'worker', paused: true }]]);
  r.stop();
});

test('the app says "laptop only" to a page that thought it was on the laptop: the real state is shown and the page limits itself to a phone\'s rights', async () => {
  const r = rig({
    stopped: true,
    opsRule: (method, path) => { if (method === 'POST' && path === '/api/ops/emergency-stop') throw Object.assign(new Error('Releasing the stop is only possible on the laptop.'), { code: 'laptop_only', status: 403 }); return undefined; },
  });
  await flush();
  assert.doesNotMatch(r.slot.innerHTML, /Only on the laptop/);
  r.press(r.node('stop'));
  await flush();
  r.press(r.node('confirm'));
  await flush();
  assert.equal(r.posts().length, 1);
  assert.match(r.slot.innerHTML, />Stopped</, 'still stopped: the real state');
  assert.match(r.slot.innerHTML, /Only on the laptop\. Nothing was changed\./);
  assert.match(r.slot.innerHTML, /aria-disabled="true"[^>]*>Release the stop|data-saf="stop"[^>]*aria-disabled="true"/, 'Release is now unavailable');
  assert.ok(r.view.innerHTML.includes('Change this at the laptop'), 'the whole page is read-only now');
  r.stop();
});

test('leaving removes every listener the group added and a late answer draws nothing', async () => {
  let release;
  const r = rig({ opsRule: (method, path) => (method === 'GET' && path === '/api/ops' ? new Promise((res) => { release = res; }).then(() => undefined) : undefined) });
  await tick();
  await tick();
  const before = r.slot.innerHTML;
  r.stop();
  assert.equal(r.counts.added, r.counts.removed, 'every listener of the page, Safety included, was removed');
  release();
  await flush();
  assert.equal(r.slot.innerHTML, before, 'nothing was drawn after leaving');
  assert.deepEqual(r.posts(), []);
});

// ---------- the review round ----------
const unreadable = (code = 'offline') => (method, path) => { if (method === 'GET' && path === '/api/ops') throw Object.assign(new Error('raw words of the app'), { code, status: 0 }); return undefined; };

test('when the state cannot be read the stop is still there: Cancel first, then exactly { on: true }; nothing releases, resumes or goes through Save', async () => {
  const r = rig({ opsRule: unreadable() });
  await flush();
  assert.match(r.slot.innerHTML, /data-saf="retry"/);
  assert.doesNotMatch(r.slot.innerHTML, /role="switch"|Release the stop|data-saf="pause"/);
  r.press(r.node('stop'));
  await flush();
  assert.equal(r.doc.activeElement, r.node('cancel'));
  assert.deepEqual(r.posts(), []);
  r.press(r.node('cancel'));
  await flush();
  assert.equal(r.doc.activeElement, r.node('stop'));
  r.press(r.node('stop'));
  await flush();
  r.press(r.node('confirm'));
  await flush();
  assert.deepEqual(r.posts().map(([, p, b]) => [p, b]), [['/api/ops/emergency-stop', { on: true }]]);
  assert.deepEqual(r.puts(), []);
  r.stop();
});

test('a phone address whose state cannot be read can stop, and only stop', async () => {
  const r = rig({ hostname: '192.168.0.9', stopped: true, opsRule: unreadable() });
  await flush();
  assert.doesNotMatch(r.slot.innerHTML, /Release the stop|role="switch"/);
  r.press(r.node('stop'));
  await flush();
  r.press(r.node('confirm'));
  await flush();
  assert.deepEqual(r.posts().map(([, p, b]) => [p, b]), [['/api/ops/emergency-stop', { on: true }]]);
  r.stop();
});

test('a stale page: Reload page (no Try again); it reloads once through the page\'s window and sends nothing', async () => {
  const r = rig({ opsRule: unreadable('csrf') });
  await flush();
  assert.match(r.slot.innerHTML, /data-saf="reload"[^>]*>Reload page</);
  assert.doesNotMatch(r.slot.innerHTML, /data-saf="retry"|Try again/);
  const before = r.calls.length;
  r.press(r.node('reload'));
  await flush();
  assert.equal(r.win.reloads, 1);
  assert.equal(r.calls.length, before);
  r.stop();
});

test('a return target works with the Safety address: a good one draws the way back, a hostile or double-encoded one draws none', async () => {
  const good = rig({ route: { rest: ['safety'], params: { back: BACK } } });
  await flush();
  const link = good.view.innerHTML.match(/<a class="tlink" id="set-back" href="([^"]*)">([^<]*)<\/a>/);
  assert.ok(link, 'the link back is drawn');
  assert.equal(link[1], GO);
  assert.match(link[2], /Back to shot 3/);
  assert.match(good.slot.innerHTML, /Emergency stop/, 'the Safety group still opens and reads');
  good.stop();
  for (const hostile of ['https://evil.example/x', '//evil.example', 'javascript:alert(1)', '#/settings/safety', encodeURIComponent(encodeURIComponent(BACK)), '#/make/cnt_x1?shot=l3&x=<b>']) {
    const bad = rig({ route: { rest: ['safety'], params: { back: hostile } } });
    await flush();
    assert.doesNotMatch(bad.view.innerHTML, /id="set-back"/, hostile);
    assert.doesNotMatch(bad.view.innerHTML, new RegExp(R.saveGo), hostile);
    bad.stop();
  }
});

test('a late "laptop only" answer after the page was left draws nothing on it (the page destroys the Safety controller)', async () => {
  let release;
  const held = new Promise((res) => { release = res; });
  const r = rig({ stopped: true, opsRule: (method, path) => (method === 'POST' && path === '/api/ops/emergency-stop' ? held.then(() => { throw Object.assign(new Error('x'), { code: 'laptop_only', status: 403 }); }) : undefined) });
  await flush();
  r.press(r.node('stop'));
  await flush();
  r.press(r.node('confirm'));
  await tick();
  assert.equal(r.posts().length, 1, 'the release is on its way');
  const drawn = [];
  const swallow = () => {};
  process.on('unhandledRejection', swallow);
  r.stop(); // the page is left
  Object.defineProperty(r.view, 'innerHTML', { configurable: true, get: () => '', set(v) { drawn.push(String(v).slice(0, 40)); throw new Error('drew on a page that was left'); } });
  Object.defineProperty(r.slot, 'innerHTML', { configurable: true, get: () => '', set(v) { drawn.push(String(v).slice(0, 40)); throw new Error('drew on a page that was left'); } });
  release();
  await flush();
  process.off('unhandledRejection', swallow);
  assert.deepEqual(drawn, [], 'nothing was written to the page after it was left');
});
