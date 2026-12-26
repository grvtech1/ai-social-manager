// App v5 (UI3 U1a): the Settings side of "a blocked shot -> Settings -> Save -> back to the same shot". With an accepted return target the page shows
// one plain "Back to shot 3 of your video" link right after the title, and a second button next to Save, "Save and go back", that navigates ONLY
// after a whole, clean save (never on the onSaved callback alone). A partial save, a refusal, a network failure, a second save already running, an
// edit typed while saving, a page that was left, a phone: none of them navigate. Run on stand-in elements (no browser, no network).
// What it cannot prove: the real click, real focus, the real history entry, the real server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLeaveRegistry } from '../public/v2/core/leave-guard.js';

globalThis.document ??= { querySelector: () => null }; // the shared API client reads the page's token when it loads
const { mount } = await import('../public/v5/features/settings/settings.route.js');
const { openModel } = await import('../public/v5/features/settings/settings.model.js');
const { pageView, barView, failedView } = await import('../public/v5/features/settings/settings.view.js');
const { settings: W } = await import('../public/v5/strings/en.settings.js');
const { returnWords: R } = await import('../public/v5/strings/en.return.js');
const { makeReturn } = await import('../public/v5/core/return-target.js');

const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 8; i += 1) await tick(); };
const BACK = '#/make/cnt_x1?shot=l3&n=3';
const GO = '#/make/cnt_x1?shot=l3';
// ROUTE() carries the good return value; ROUTE(x) carries x (and nothing at all when x is undefined)
const ROUTE = (...given) => ({ rest: ['reel-engine'], params: { field: 'engineReels.shotPromotion', ...(given.length === 0 ? { back: BACK } : given[0] === undefined ? {} : { back: given[0] }) } });
const anchorsOf = (markup) => [...String(markup).matchAll(/<a ([^>]*)>([^<]*)<\/a>/g)].map((m) => ({ attrs: m[1], href: /href="([^"]*)"/.exec(m[1])?.[1], label: m[2] }));

// ---------- stand-in elements (the same ones as test/v5-settings-route.test.js, trimmed) ----------
function node(extra = {}) {
  const attrs = new Map();
  const n = {
    hidden: false, open: false, dataset: {}, textContent: '', value: '', parentElement: null, focusCount: 0, attrs,
    classList: { on: false, toggle(_, on) { this.on = on; } },
    setAttribute: (k, v) => attrs.set(k, String(v)), getAttribute: (k) => attrs.get(k) ?? null, removeAttribute: (k) => attrs.delete(k),
    querySelector: () => null, querySelectorAll: () => [], closest: () => null, on: {},
    addEventListener: (type, fn) => { n.on[type] = fn; },
    focus() { n.focusCount += 1; n.doc.activeElement = n; },
    ...extra,
  };
  return n;
}

function box(doc, path, kind, { value = '', on = false } = {}) {
  const word = node({ doc });
  const control = node({ doc, value });
  if (kind === 'switch') { control.setAttribute('aria-checked', on ? 'true' : 'false'); control.querySelector = (sel) => (sel === '.tg-w' ? word : null); }
  const err = node({ doc, hidden: true });
  const b = node({ doc, dataset: { path, kind } });
  b.control = control; b.err = err; b.word = word;
  b.querySelector = (sel) => {
    if (sel === '.set-err') return err;
    if (sel === '.tg-w') return word;
    if (sel === '[role="switch"]') return kind === 'switch' ? control : null;
    if (sel === '.set-hex') return node({ doc });
    return sel.startsWith('input:not') || sel.includes('[role="switch"]') ? control : null;
  };
  b.querySelectorAll = () => [];
  b.closest = () => null;
  control.closest = (sel) => (sel === '.set-ctl' ? b : sel === '.set-ctl [role="switch"]' && kind === 'switch' ? control : null);
  return b;
}

const SETTINGS = () => ({
  engineReels: { enabled: true, shotPromotion: false },
  production: { coldOpen: 'auto', voice: { provider: 'kokoro', kokoroSpeed: 1.1 }, tighten: { enabled: false, maxPause: 0.6 } },
  publishing: { platforms: ['instagram', 'youtube'] },
});
const MEMORY = () => ({ doList: [], avoidList: [], vocabulary: [], notes: 'old notes' });
const SAVED = () => ({ ...SETTINGS(), engineReels: { enabled: true, shotPromotion: true } });

async function rig({ hostname = 'localhost', answer = async () => SAVED(), route = ROUTE(), getFails = null } = {}) {
  const body = node();
  const doc = { activeElement: body, addEventListener() {}, removeEventListener() {} };
  body.doc = doc;
  const boxes = [
    box(doc, 'engineReels.shotPromotion', 'switch', { on: false }),
    box(doc, 'memory.notes', 'textarea', { value: 'old notes' }),
  ];
  const by = Object.fromEntries(boxes.map((b) => [b.dataset.path, b]));
  const bar = node({ doc });
  let barHtml = '';
  Object.defineProperty(bar, 'innerHTML', { get: () => barHtml, set: (v) => { barHtml = v; doc.activeElement = body; } });
  const slots = { '#set-bar': bar, '#set-say': node({ doc }), '#set-alert': node({ doc }) };
  const status = node({ doc });
  const retry = node({ doc });
  const handlers = new Map();
  const view = node({
    doc, innerHTML: '', ownerDocument: doc,
    addEventListener(type, fn) { handlers.set(type, [...(handlers.get(type) ?? []), fn]); },
    removeEventListener(type, fn) { handlers.set(type, (handlers.get(type) ?? []).filter((f) => f !== fn)); },
    querySelector(sel) {
      if (sel === '#set-status') return /id="set-status"/.test(barHtml) ? status : null;
      if (sel === '[data-act="retry"]') return /data-act="retry"/.test(view.innerHTML) ? retry : null;
      return slots[sel] ?? null;
    },
    querySelectorAll: (sel) => (sel === '.set-ctl, .set-ro' ? boxes : []),
    contains: (n) => n !== null && n !== body,
  });
  const calls = [];
  const api = async (method, path, payload) => {
    calls.push([method, path, payload]);
    if (method === 'GET' && path === '/api/settings') {
      if (getFails) throw getFails;
      return { settings: SETTINGS(), brandMemory: MEMORY(), problems: [] };
    }
    return answer(method, path, payload, calls);
  };
  const hashes = []; // every address the page set
  const win = {
    location: { hostname, hash: '#/settings/reel-engine?field=engineReels.shotPromotion' }, confirmAsked: [], confirmAnswer: false,
    CustomEvent, dispatchEvent: () => {},
    confirm(text) { win.confirmAsked.push(text); return win.confirmAnswer; },
    addEventListener() {}, removeEventListener() {},
  };
  let current = win.location.hash;
  Object.defineProperty(win.location, 'hash', { get: () => current, set: (v) => { hashes.push(v); current = v; } });
  const leave = createLeaveRegistry();
  const stop = mount(view, route, { win, api, leave: leave.set });
  await flush();
  const fire = (type, target, extra = {}) => { for (const fn of handlers.get(type) ?? []) fn({ target, preventDefault() {}, ...extra }); };
  const act = (name) => node({ doc, closest: (sel) => (sel === '[data-act]' ? { dataset: { act: name } } : null) });
  return {
    view, by, bar, status, doc, body, win, calls, leave, stop, fire, act, hashes,
    flip: (path) => fire('click', by[path].control),
    type: (path, text) => { by[path].control.value = text; fire('input', by[path].control); },
    press: async (name) => { fire('click', act(name)); await flush(); },
    puts: () => calls.filter(([m]) => m === 'PUT'),
    barHtml: () => barHtml,
    barText: () => barHtml.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(),
  };
}

const refusal = (code, status, message, extra = {}) => Object.assign(new Error(message), { code, status, ...extra });

// ---------- the words and the markup ----------
test('the words: Save and go back, and the Back link without or with a shot number', () => {
  assert.equal(R.saveGo, 'Save and go back');
  assert.equal(R.toVideo, 'Back to your video');
});

test('pageView: with a return target there is one link, right after the title and before the intro; without one there is none', () => {
  const model = openModel({ data: { settings: SETTINGS(), memory: MEMORY(), problems: [] }, hostname: 'localhost' });
  const back = { hash: GO, route: 'make', id: 'cnt_x1', shot: 'l3', n: 3 };
  const out = String(pageView(model, { current: 'reel-engine', back }));
  const mine = anchorsOf(out).filter((a) => /id="set-back"/.test(a.attrs));
  assert.equal(mine.length, 1);
  assert.equal(mine[0].href, GO);
  assert.equal(mine[0].label, 'Back to shot 3 of your video');
  assert.match(mine[0].attrs, /class="tlink"/);
  assert.ok(out.indexOf('id="set-h"') < out.indexOf('id="set-back"'), 'after the title');
  assert.ok(out.indexOf('id="set-back"') < out.indexOf('class="set-intro"'), 'before the intro and the first control');
  assert.doesNotMatch(String(pageView(model, { current: 'reel-engine' })), /id="set-back"/); // the id, not the text: a field id such as set-backup-keep starts the same way
  const noNumber = String(pageView(model, { current: 'reel-engine', back: { ...back, n: null } }));
  assert.match(noNumber, />Back to your video</);
});

test('pageView: a phone still shows the way back', () => {
  const phone = openModel({ data: { settings: SETTINGS(), memory: MEMORY(), problems: [] }, hostname: '192.168.1.20' });
  const back = { hash: GO, route: 'make', id: 'cnt_x1', shot: 'l3', n: 3 };
  const out = String(pageView(phone, { current: 'reel-engine', back }));
  assert.match(out, /Change this at the laptop/);
  assert.match(out, /id="set-back" href="#\/make\/cnt_x1\?shot=l3">Back to shot 3 of your video</);
});

test('barView: Save and go back sits next to Save, only with a return target and only while something is unsaved on a laptop', () => {
  const back = { hash: GO, route: 'make', id: 'cnt_x1', shot: 'l3', n: 3 };
  const withBack = String(barView({ count: 2, back }));
  assert.match(withBack, /data-act="save">Save 2 changes<\/button><button type="button" class="btn" data-act="save-back">Save and go back<\/button>/);
  assert.equal((withBack.match(/data-act="save-back"/g) ?? []).length, 1);
  assert.doesNotMatch(String(barView({ count: 2 })), /save-back|Save and go back/);
  assert.equal(String(barView({ count: 0, back })), '', 'nothing unsaved: the Back link is the way, there is nothing to save');
  assert.doesNotMatch(String(barView({ count: 2, readOnly: true, back })), /save-back|data-act/);
});

test('failedView: a settings page that did not load still offers the way back', () => {
  const back = { hash: GO, route: 'make', id: 'cnt_x1', shot: 'l3', n: 3 };
  const out = String(failedView(W.loadFailed, { back }));
  assert.match(out, /href="#\/make\/cnt_x1\?shot=l3">Back to shot 3 of your video</);
  assert.doesNotMatch(String(failedView(W.loadFailed)), /set-back/);
});

// ---------- the page ----------
test('the page reads the return target from its address; the link is drawn and a hostile or double-encoded value is ignored', async () => {
  const r = await rig();
  assert.match(r.view.innerHTML, /id="set-back" href="#\/make\/cnt_x1\?shot=l3">Back to shot 3 of your video</);
  r.stop();
  for (const bad of ['https://evil.example/', 'javascript:alert(1)', '#/settings', '#//evil.example', encodeURIComponent('#/make/cnt_x1'), '', undefined, '#/make/cnt_x1?shot=l3&n=0']) {
    const h = await rig({ route: ROUTE(bad) });
    assert.doesNotMatch(h.view.innerHTML, /id="set-back"/, `no link for ${String(bad)}`);
    h.flip('engineReels.shotPromotion');
    assert.doesNotMatch(h.barHtml(), /save-back/, `no Save and go back for ${String(bad)}`);
    await h.press('save-back');
    assert.deepEqual(h.puts(), [], `a stray save-back click sends nothing for ${String(bad)}`);
    assert.deepEqual(h.hashes, []);
    h.stop();
  }
});

test('the same page, no return target: it behaves exactly as before (no extra button, Save stays on the page)', async () => {
  const r = await rig({ route: { rest: ['reel-engine'], params: { field: 'engineReels.shotPromotion' } } });
  r.flip('engineReels.shotPromotion');
  assert.match(r.barHtml(), /data-act="save"/);
  assert.doesNotMatch(r.barHtml(), /save-back/);
  await r.press('save');
  assert.match(r.barText(), /^Saved 1 change\.$/);
  assert.deepEqual(r.hashes, []);
});

// ---------- Save and go back ----------
test('Save and go back: the whole save succeeds -> it goes to the same shot, once', async () => {
  const r = await rig();
  r.flip('engineReels.shotPromotion');
  assert.match(r.barHtml(), /data-act="save-back"/);
  await r.press('save-back');
  assert.deepEqual(r.puts(), [['PUT', '/api/settings', { engineReels: { shotPromotion: true } }]]);
  assert.deepEqual(r.hashes, [GO], 'the address of the shot, without the number hint');
});

test('Save and go back: settings and brand memory both saved -> it goes back after the last one', async () => {
  const order = [];
  const r = await rig({ answer: async (m, path) => { order.push(path); return path === '/api/settings' ? SAVED() : { ...MEMORY(), notes: 'new notes' }; } });
  r.flip('engineReels.shotPromotion');
  r.type('memory.notes', 'new notes');
  await r.press('save-back');
  assert.deepEqual(order.filter((p) => p !== '/api/engine-reels/status'), ['/api/settings', '/api/brand-memory']); // the 3D check card of this group reads on its own
  assert.deepEqual(r.hashes, [GO]);
});

test('A-R2: a partial save (settings saved, brand memory refused) keeps him on the page with the status, and the link stays', async () => {
  const r = await rig({ answer: async (m, path) => { if (path === '/api/settings') return SAVED(); throw refusal('validation_failed', 422, 'Notes are too long'); } });
  r.flip('engineReels.shotPromotion');
  r.type('memory.notes', 'new notes');
  await r.press('save-back');
  assert.deepEqual(r.hashes, [], 'no navigation on a partial save');
  assert.match(r.barText(), /Your settings were saved, but your brand memory was not\. Notes are too long\./);
  assert.match(r.barText(), /1 unsaved change/, 'the notes are still a change');
  assert.equal(r.by['memory.notes'].control.value, 'new notes', 'his edit is still there');
  assert.match(r.view.innerHTML, /id="set-back"/, 'the way back is still offered');
  assert.match(r.barHtml(), /data-act="save-back"/, 'and he can try again');
});

test('A-R2: a partial save, then Save and go back again once the notes are accepted -> only the notes are sent, then he goes back', async () => {
  let memoryOpen = false;
  const r = await rig({ answer: async (m, path) => { if (path === '/api/settings') return SAVED(); if (!memoryOpen) throw refusal('validation_failed', 422, 'Notes are too long'); return { ...MEMORY(), notes: 'new notes' }; } });
  r.flip('engineReels.shotPromotion');
  r.type('memory.notes', 'new notes');
  await r.press('save-back');
  assert.deepEqual(r.hashes, []);
  memoryOpen = true;
  r.calls.length = 0;
  await r.press('save-back');
  assert.deepEqual(r.puts().map(([, path]) => path), ['/api/brand-memory']);
  assert.deepEqual(r.hashes, [GO]);
});

test('a refused save (422 naming a field) keeps him here with his edit and the refusal text; the link stays', async () => {
  const details = [{ path: 'engineReels.shotPromotion', message: 'Not allowed' }];
  const r = await rig({ answer: async () => { throw refusal('validation_failed', 422, 'Settings are invalid', { details }); } });
  r.flip('engineReels.shotPromotion');
  await r.press('save-back');
  assert.deepEqual(r.hashes, []);
  assert.match(r.barText(), /Settings were not saved\./);
  assert.match(r.barText(), /Your changes are still here\./);
  assert.match(r.barText(), /1 unsaved change/);
  assert.equal(r.by['engineReels.shotPromotion'].control.getAttribute('aria-checked'), 'true', 'the switch he turned is still turned');
  assert.match(r.view.innerHTML, /id="set-back"/);
});

test('a network failure keeps him here with his edit; the link stays and he can press the button again', async () => {
  let up = false;
  const r = await rig({ answer: async () => { if (!up) throw Object.assign(new Error('Failed to fetch'), { code: 'network' }); return SAVED(); } });
  r.flip('engineReels.shotPromotion');
  await r.press('save-back');
  assert.deepEqual(r.hashes, []);
  assert.match(r.barText(), /1 unsaved change/);
  assert.match(r.view.innerHTML, /id="set-back"/);
  up = true;
  await r.press('save-back');
  assert.deepEqual(r.hashes, [GO]);
});

test('a stale page (csrf) keeps him here', async () => {
  const r = await rig({ answer: async () => { throw refusal('csrf', 403, 'Missing or invalid CSRF token'); } });
  r.flip('engineReels.shotPromotion');
  await r.press('save-back');
  assert.deepEqual(r.hashes, []);
  assert.match(r.barText(), /This page is out of date/);
});

test('"laptop only" from the server: the page turns read-only, keeps the value on screen, never goes back, and the link stays', async () => {
  const r = await rig({ answer: async () => { throw refusal('laptop_only', 403, 'Change this at the laptop'); } });
  r.flip('engineReels.shotPromotion');
  await r.press('save-back');
  assert.deepEqual(r.hashes, []);
  assert.match(r.view.innerHTML, /id="set-back"/);
  assert.doesNotMatch(r.view.innerHTML + r.barHtml(), /data-act="save-back"/, 'no button on a read-only page');
});

test('an edit typed while the save runs: the save finishes but he stays, because something newer is still unsaved', async () => {
  let release;
  const r = await rig({ answer: () => new Promise((resolve) => { release = () => resolve(SAVED()); }) });
  r.flip('engineReels.shotPromotion');
  r.fire('click', r.act('save-back'));
  await flush();
  r.type('memory.notes', 'typed while saving');
  release();
  await flush();
  assert.deepEqual(r.hashes, [], 'the newer edit is not thrown away');
  assert.match(r.barText(), /1 unsaved change/);
  assert.equal(r.by['memory.notes'].control.value, 'typed while saving');
});

test('pressing it twice, or Save and go back during a save that is already running, sends one request and goes back once', async () => {
  let release;
  const r = await rig({ answer: () => new Promise((resolve) => { release = () => resolve(SAVED()); }) });
  r.flip('engineReels.shotPromotion');
  r.fire('click', r.act('save-back'));
  r.fire('click', r.act('save-back'));
  r.fire('keydown', r.body, { key: 's', ctrlKey: true });
  await flush();
  assert.equal(r.puts().length, 1);
  release();
  await flush();
  assert.deepEqual(r.hashes, [GO]);
});

test('a plain Save (or Ctrl+S) never goes back; only the second button does', async () => {
  const r = await rig();
  r.flip('engineReels.shotPromotion');
  await r.press('save');
  assert.deepEqual(r.hashes, []);
  assert.match(r.barText(), /^Saved 1 change\.$/);
});

test('Ctrl+S saves a clean change and stays on the page (only the second button goes back)', async () => {
  const r = await rig();
  r.flip('engineReels.shotPromotion'); // a change that saves cleanly, so only Ctrl+S itself decides whether he moves
  r.fire('keydown', r.body, { key: 's', ctrlKey: true });
  await flush();
  assert.equal(r.puts().length, 1, 'Ctrl+S did save');
  assert.match(r.barText(), /^Saved 1 change\.$/);
  assert.deepEqual(r.hashes, []);
});

test('with nothing to save, Save and go back does not write and does not go anywhere (the link is the way back)', async () => {
  const r = await rig();
  await r.press('save-back');
  assert.deepEqual(r.puts(), []);
  assert.deepEqual(r.hashes, []);
});

test('a page that was left while the save ran does not move him afterwards', async () => {
  let release;
  const r = await rig({ answer: () => new Promise((resolve) => { release = () => resolve(SAVED()); }) });
  r.flip('engineReels.shotPromotion');
  r.fire('click', r.act('save-back'));
  await flush();
  r.stop();
  release();
  await flush();
  assert.deepEqual(r.hashes, []);
});

// ---------- the phone ----------
test('a phone: the link back is there, there is no Save and go back, and a stray click sends nothing', async () => {
  const r = await rig({ hostname: '192.168.1.20' });
  assert.match(r.view.innerHTML, /id="set-back" href="#\/make\/cnt_x1\?shot=l3">Back to shot 3 of your video</);
  assert.doesNotMatch(r.view.innerHTML + r.barHtml(), /save-back|data-act="save"/);
  await r.press('save-back');
  assert.deepEqual(r.puts(), []);
  assert.deepEqual(r.hashes, []);
});

// ---------- the leave guard ----------
test('unsaved changes: leaving for the return address is asked first with the existing question; yes goes, no stays', async () => {
  const r = await rig();
  r.flip('engineReels.shotPromotion');
  const guard = r.leave.get();
  assert.equal(typeof guard, 'function');
  r.win.confirmAnswer = false;
  assert.equal(await guard({ from: '#/settings/reel-engine?field=engineReels.shotPromotion', to: GO }), false);
  assert.deepEqual(r.win.confirmAsked, [W.leave], 'the same question as any other leave');
  r.win.confirmAnswer = true;
  assert.equal(await guard({ from: '#/settings/reel-engine?field=engineReels.shotPromotion', to: GO }), true);
  assert.equal(r.win.confirmAsked.length, 2);
});

test('after a clean Save and go back there is nothing left to ask about: the leave guard says yes at once', async () => {
  const r = await rig();
  r.flip('engineReels.shotPromotion');
  await r.press('save-back');
  assert.equal(r.leave.get()({ from: '#/settings', to: GO }), true);
  assert.deepEqual(r.win.confirmAsked, []);
});

test('the value a Make screen builds is the value this page accepts (one round trip)', async () => {
  const value = makeReturn({ route: 'make', id: 'cnt_x1', shot: 'l3', n: 3 });
  assert.equal(value, BACK);
  const r = await rig({ route: ROUTE(value) });
  assert.match(r.view.innerHTML, /Back to shot 3 of your video/);
});
