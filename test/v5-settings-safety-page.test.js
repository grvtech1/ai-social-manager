// App v5 (UI3 Settings slice B1): the Safety panel in the page, run on small stand-in elements (no browser, no network, no real stop). What this
// proves: the focus rules (a confirm opens with focus on Cancel; Esc and Cancel put focus back on the button that opened it; after a change focus
// stays on the pressed control; focus that is somewhere else is left alone), one request for a double press, a phone's Release sends nothing, a
// page that was left draws nothing and answers no click. What it cannot prove: real focus, real layout, a real screen reader.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mountSafety } from '../public/v5/features/settings/safety.page.js';

const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 12; i += 1) await tick(); };

function fakeApp({ stopped = false, paused = {}, hold = null } = {}) {
  const ops = { emergencyStop: stopped, paused: { worker: false, scheduler: false, paidGeneration: false, publishing: false, ...paused } };
  const calls = [];
  const request = async (method, path, body) => {
    calls.push([method, path, body]);
    if (method === 'POST' && hold) await hold;
    if (method === 'GET' && path === '/api/ops') return { ops: structuredClone(ops), worker: { running: true, current: null, health: { ok: true } } };
    if (path === '/api/ops/emergency-stop') { ops.emergencyStop = Boolean(body.on); return structuredClone(ops); }
    if (path === '/api/ops/pause') { ops.paused[body.component] = Boolean(body.paused); return structuredClone(ops); }
    throw new Error('unexpected');
  };
  return { request, calls, ops, posts: () => calls.filter(([m]) => m === 'POST') };
}

/** The page: a slot whose elements are made from the markup it is given, a document with focus, and the view's listeners. */
function rig({ phone = false, app = fakeApp(), withSlot = true } = {}) {
  const doc = { activeElement: null, body: { name: 'body' } };
  doc.activeElement = doc.body;
  let nodes = [];
  const make = (props) => {
    const node = { ...props, focused: 0, closest: (sel) => (sel === '[data-saf]' && props.dataset.saf ? node : null), focus(options) { node.focused += 1; node.focusOptions = options; doc.activeElement = node; }, scrollIntoView(options) { node.scrolled = options; } };
    return node;
  };
  const box = {
    html: '',
    get innerHTML() { return this.html; },
    set innerHTML(value) {
      if (nodes.includes(doc.activeElement)) doc.activeElement = doc.body; // the element that had focus is gone: the browser puts focus on the page
      this.html = value;
      nodes = [];
      for (const m of String(value).matchAll(/<button[^>]*data-saf="(\w+)"[^>]*>/g)) nodes.push(make({ dataset: { saf: m[1], key: m[0].match(/data-key="(\w+)"/)?.[1] }, tag: m[0] }));
      if (/id="saf-sum"/.test(value)) nodes.push(make({ dataset: {}, id: 'saf-sum' }));
      if (/data-saf-confirm=/.test(value)) nodes.push(make({ dataset: {}, confirmBox: true }));
    },
    contains: (n) => nodes.includes(n),
    querySelector(sel) {
      let m = sel.match(/^\[data-saf="(\w+)"\]\[data-key="(\w+)"\]$/);
      if (m) return nodes.find((n) => n.dataset.saf === m[1] && n.dataset.key === m[2]) ?? null;
      m = sel.match(/^\[data-saf="(\w+)"\]$/);
      if (m) return nodes.find((n) => n.dataset.saf === m[1]) ?? null;
      if (sel === '[data-saf-confirm]') return nodes.find((n) => n.confirmBox) ?? null;
      return sel === '#saf-sum' ? nodes.find((n) => n.id === 'saf-sum') ?? null : null;
    },
  };
  const handlers = { click: [], keydown: [] };
  const view = { querySelector: (sel) => (sel === '[data-slot="safety"]' && withSlot ? box : null) };
  const state = { alive: true, phone, phoneSeen: 0, reloads: 0 };
  const safety = mountSafety({
    view, doc, request: app.request, isAlive: () => state.alive,
    listen: (type, fn) => handlers[type].push(fn),
    phone: () => state.phone, onPhone: () => { state.phone = true; state.phoneSeen += 1; }, reload: () => { state.reloads += 1; },
  });
  const node = (saf, key) => nodes.find((n) => n.dataset?.saf === saf && (key === undefined || n.dataset.key === key));
  return {
    app, doc, box, safety, state, node, nodes: () => nodes,
    fire: (el) => { for (const fn of handlers.click) fn({ target: el }); },
    click: (el) => { el.focus(); for (const fn of handlers.click) fn({ target: el }); }, // a press puts focus on the button first
    key: (key) => { const ev = { key, prevented: false, preventDefault() { this.prevented = true; } }; for (const fn of handlers.keydown) fn(ev); return ev; },
    listeners: () => handlers.click.length + handlers.keydown.length,
  };
}

test('show() reads the state and draws it with the state first; looking sends no change', async () => {
  const r = rig({ app: fakeApp({ stopped: true }) });
  r.safety.show();
  await flush();
  assert.match(r.box.innerHTML, /Posting is stopped\. Nothing goes out\./);
  assert.deepEqual(r.app.calls, [['GET', '/api/ops', undefined]]);
  assert.equal(r.app.posts().length, 0);
});

test('with no Safety slot on the page (another group is open) nothing is requested', async () => {
  const r = rig({ withSlot: false });
  r.safety.show();
  await flush();
  assert.deepEqual(r.app.calls, []);
});

test('Stop opens the confirm with focus on Cancel and sends nothing', async () => {
  const r = rig();
  r.safety.show();
  await flush();
  r.node('stop').focus();
  r.click(r.node('stop'));
  await flush();
  assert.match(r.box.innerHTML, /role="alertdialog"/);
  assert.equal(r.doc.activeElement, r.node('cancel'), 'focus starts on Cancel');
  assert.equal(r.app.posts().length, 0);
});

test('Esc cancels the confirm and puts focus back on the Stop button; nothing is sent', async () => {
  const r = rig();
  r.safety.show();
  await flush();
  r.click(r.node('stop'));
  await flush();
  const ev = r.key('Escape');
  await flush();
  assert.equal(ev.prevented, true);
  assert.doesNotMatch(r.box.innerHTML, /alertdialog/);
  assert.equal(r.doc.activeElement, r.node('stop'));
  assert.equal(r.app.posts().length, 0);
  r.key('Escape'); // with no confirm open Esc does nothing
  assert.equal(r.key('Enter').prevented, false);
});

test('Cancel puts focus back on the opener and sends nothing', async () => {
  const r = rig();
  r.safety.show();
  await flush();
  r.click(r.node('stop'));
  await flush();
  r.click(r.node('cancel'));
  await flush();
  assert.equal(r.doc.activeElement, r.node('stop'));
  assert.equal(r.app.posts().length, 0);
});

test('Confirm sends one request even when pressed twice, shows the state read back, and leaves focus on the Stop button', async () => {
  let release;
  const r = rig({ app: fakeApp({ hold: new Promise((res) => { release = res; }) }) });
  r.safety.show();
  await flush();
  r.click(r.node('stop'));
  await flush();
  const confirm = r.node('confirm');
  r.click(confirm);
  r.fire(confirm); // a second press that reaches the same button before the page has redrawn
  await flush();
  assert.match(r.node('stop').tag, /aria-busy="true"/);
  release();
  await flush();
  assert.deepEqual(r.app.posts(), [['POST', '/api/ops/emergency-stop', { on: true }]]);
  assert.match(r.box.innerHTML, />Stopped</);
  assert.match(r.box.innerHTML, />Release the stop</);
  assert.equal(r.doc.activeElement, r.node('stop'));
});

test('a pause switch: focus stays on the switch that was pressed; a second press while it runs is ignored', async () => {
  let release;
  const r = rig({ app: fakeApp({ hold: new Promise((res) => { release = res; }) }) });
  r.safety.show();
  await flush();
  const sw = r.node('pause', 'scheduler');
  sw.focus();
  r.click(sw);
  r.click(r.node('pause', 'scheduler'));
  await flush();
  release();
  await flush();
  assert.equal(r.app.posts().length, 1);
  assert.equal(r.doc.activeElement, r.node('pause', 'scheduler'));
  assert.match(r.node('pause', 'scheduler').tag, /aria-checked="false"/);
});

test('focus that is somewhere else is not taken: a change finishing while he is in another field leaves focus alone', async () => {
  let release;
  const r = rig({ app: fakeApp({ hold: new Promise((res) => { release = res; }) }) });
  r.safety.show();
  await flush();
  r.click(r.node('pause', 'worker'));
  await flush();
  const other = { name: 'a field elsewhere' };
  r.doc.activeElement = other;
  release();
  await flush();
  assert.equal(r.doc.activeElement, other);
});

test('on a phone, Release sends nothing and says why; a Stop still works', async () => {
  const r = rig({ phone: true, app: fakeApp({ stopped: true }) });
  r.safety.show();
  await flush();
  r.click(r.node('stop'));
  await flush();
  assert.doesNotMatch(r.box.innerHTML, /alertdialog/);
  assert.match(r.box.innerHTML, /Only on the laptop\. Nothing was changed\./);
  assert.equal(r.app.posts().length, 0);
  const r2 = rig({ phone: true });
  r2.safety.show();
  await flush();
  r2.click(r2.node('stop'));
  await flush();
  r2.click(r2.node('confirm'));
  await flush();
  assert.deepEqual(r2.app.posts(), [['POST', '/api/ops/emergency-stop', { on: true }]]);
});

test('Try again reads the state again and puts focus on the summary', async () => {
  let fail = true;
  const app = fakeApp();
  const request = async (m, p, b) => { if (fail && m === 'GET') { fail = false; throw Object.assign(new Error('x'), { code: 'offline' }); } return app.request(m, p, b); };
  const r = rig({ app: { ...app, request } });
  r.safety.show();
  await flush();
  assert.match(r.box.innerHTML, /data-saf="retry"/);
  r.click(r.node('retry'));
  await flush();
  assert.match(r.box.innerHTML, /Everything is running\./);
  assert.equal(r.doc.activeElement.id, 'saf-sum');
});

test('redraw() draws the state again after the page rewrote its markup; no new request', async () => {
  const r = rig();
  r.safety.show();
  await flush();
  r.box.innerHTML = '';
  r.safety.redraw();
  assert.match(r.box.innerHTML, /Emergency stop/);
  assert.equal(r.app.calls.length, 1);
});

test('after the page was left: no drawing, no click taken, and the listeners are the ones the page removes', async () => {
  const r = rig();
  r.safety.show();
  await flush();
  assert.equal(r.listeners(), 2, 'one click and one key listener, both given to the page\'s own listen()');
  r.state.alive = false;
  const before = r.box.innerHTML;
  r.click(r.node('pause', 'worker'));
  await flush();
  r.safety.destroy();
  assert.equal(r.box.innerHTML, before);
  assert.equal(r.app.posts().length, 0);
});

// ---------- the review round: the stop while the state is unknown, Reload page, focus after a failed read back ----------
/** An app whose reads of the state fail while `fail.on` is true. */
function flaky({ fail, ...rest } = {}) {
  const app = fakeApp(rest);
  const request = async (method, path, body) => {
    if (method === 'GET' && fail.on) { app.calls.push([method, path, body]); throw Object.assign(new Error('x'), { code: fail.code ?? 'offline' }); }
    return app.request(method, path, body);
  };
  return { ...app, request };
}

test('the state cannot be read: the Stop button is there, its confirm opens with focus on Cancel, and Confirm sends exactly { on: true }', async () => {
  const fail = { on: true };
  const r = rig({ app: flaky({ fail }) });
  r.safety.show();
  await flush();
  assert.match(r.box.innerHTML, /data-saf="retry"/);
  assert.doesNotMatch(r.box.innerHTML, /role="switch"|Release the stop|data-saf="pause"/);
  r.click(r.node('stop'));
  await flush();
  assert.equal(r.doc.activeElement, r.node('cancel'), 'focus starts on Cancel');
  assert.equal(r.app.posts().length, 0);
  fail.on = false;
  r.click(r.node('confirm'));
  await flush();
  assert.deepEqual(r.app.posts(), [['POST', '/api/ops/emergency-stop', { on: true }]]);
  assert.match(r.box.innerHTML, /Stopped/);
  assert.equal(r.doc.activeElement, r.node('stop'));
});

test('the state cannot be read: Esc cancels the stop confirm and puts focus back on Stop; a phone can stop too', async () => {
  const fail = { on: true };
  const r = rig({ app: flaky({ fail }) });
  r.safety.show();
  await flush();
  r.click(r.node('stop'));
  await flush();
  r.key('Escape');
  await flush();
  assert.doesNotMatch(r.box.innerHTML, /alertdialog/);
  assert.equal(r.doc.activeElement, r.node('stop'));
  assert.equal(r.app.posts().length, 0);
  const phone = rig({ phone: true, app: flaky({ fail: { on: true } }) });
  phone.safety.show();
  await flush();
  phone.click(phone.node('stop'));
  await flush();
  phone.click(phone.node('confirm'));
  await flush();
  assert.deepEqual(phone.app.posts(), [['POST', '/api/ops/emergency-stop', { on: true }]]);
});

test('a stale page: Reload page is shown and no Try again; pressing it reloads once and sends nothing', async () => {
  const fail = { on: true, code: 'csrf' };
  const r = rig({ app: flaky({ fail }) });
  r.safety.show();
  await flush();
  assert.match(r.box.innerHTML, /data-saf="reload"[^>]*>Reload page</);
  assert.doesNotMatch(r.box.innerHTML, /data-saf="retry"|Try again/);
  const before = r.app.calls.length;
  r.click(r.node('reload'));
  await flush();
  assert.equal(r.state.reloads, 1);
  assert.equal(r.app.calls.length, before, 'reloading is the page\'s job: nothing was sent');
});

test('a stale page after a change: the real state is shown with Reload page, and pressing it reloads once', async () => {
  const app = fakeApp();
  const request = async (m, p, b) => { if (m === 'POST') throw Object.assign(new Error('x'), { code: 'bad_origin', status: 403 }); return app.request(m, p, b); };
  const r = rig({ app: { ...app, request } });
  r.safety.show();
  await flush();
  r.click(r.node('pause', 'worker'));
  await flush();
  assert.match(r.box.innerHTML, /data-saf="reload"/);
  assert.doesNotMatch(r.box.innerHTML, /data-saf="retry"/);
  r.click(r.node('reload'));
  assert.equal(r.state.reloads, 1);
});

test('a pause whose read back fails: the state is unknown and focus lands on Try again, not on the page', async () => {
  const fail = { on: false };
  const r = rig({ app: flaky({ fail }) });
  r.safety.show();
  await flush();
  fail.on = true; // the read after the change fails
  r.click(r.node('pause', 'scheduler'));
  await flush();
  assert.match(r.box.innerHTML, /data-saf="retry"/);
  assert.equal(r.doc.activeElement, r.node('retry'));
  assert.notEqual(r.doc.activeElement, r.doc.body);
});

test('a stop whose read back fails: focus stays on the Stop button (it is still there)', async () => {
  const fail = { on: false };
  const r = rig({ app: flaky({ fail }) });
  r.safety.show();
  await flush();
  r.click(r.node('stop'));
  await flush();
  fail.on = true;
  r.click(r.node('confirm'));
  await flush();
  assert.equal(r.doc.activeElement, r.node('stop'));
  assert.match(r.box.innerHTML, /data-saf="retry"/);
});

test('a stale page after a change whose read back fails: focus lands on Reload page', async () => {
  const fail = { on: false, code: 'csrf' };
  const app = flaky({ fail });
  const request = async (m, p, b) => { if (m === 'POST') { fail.on = true; throw Object.assign(new Error('x'), { code: 'csrf', status: 403 }); } return app.request(m, p, b); };
  const r = rig({ app: { ...app, request } });
  r.safety.show();
  await flush();
  r.click(r.node('pause', 'publishing'));
  await flush();
  assert.equal(r.doc.activeElement, r.node('reload'));
});

test('the question opens without throwing the page: the focus does not scroll, the question is brought in only as far as needed', async () => {
  for (const stopped of [false, true]) {
    const r = rig({ app: fakeApp({ stopped }) });
    r.safety.show();
    await flush();
    r.click(r.node('stop'));
    assert.deepEqual(r.node('cancel').focusOptions, { preventScroll: true });
    assert.deepEqual(r.box.querySelector('[data-saf-confirm]').scrolled, { block: 'nearest' });
  }
});

test('Stop pressed again while its question is open: off but still there, the focus goes to Cancel, Esc still closes, nothing sent', async () => {
  const r = rig();
  r.safety.show();
  await flush();
  r.click(r.node('stop'));
  assert.match(r.node('stop').tag, /aria-disabled="true"/);
  r.click(r.node('stop'));
  assert.equal(r.doc.activeElement.dataset?.saf, 'cancel');
  assert.match(r.box.innerHTML, /data-saf-confirm/);
  r.key('Escape');
  assert.doesNotMatch(r.box.innerHTML, /data-saf-confirm/);
  assert.equal(r.app.posts().length, 0);
});
