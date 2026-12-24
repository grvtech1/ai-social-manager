// App v5 (UI3 Settings slice C1): the Accounts group inside the Settings screen (settings.route.js -> settings.page.js), on stand-in elements.
// What this proves: #/settings/accounts opens the group; the four parts are read only when the group is on screen (and again each time it is opened);
// a press never goes through the Save bar (no PUT /api/settings); a deep link only scrolls and focuses; a phone address reads only what the app allows
// it and draws no control; "laptop only" from the app limits the page; moving to another group empties a typed token and hides a pairing code;
// a Facebook with several Pages can be chosen through the page's own request wrapper; leaving removes what the group added and a late answer draws
// nothing. What it cannot prove: real layout, real focus, a real browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLeaveRegistry } from '../public/v2/core/leave-guard.js';
import { accountsDom } from './v5-accounts-dom-rig.mjs';

globalThis.document ??= { querySelector: () => null }; // the shared request code reads the page's token when it loads
const { mount } = await import('../public/v5/features/settings/settings.route.js');
const { accounts: S } = await import('../public/v5/strings/en.accounts.js');

const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 16; i += 1) await tick(); };

const FAKE = 'fake-token-not-real';
const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth?state=fake';
const refusal = (code, status = 403, extra = {}) => Object.assign(new Error('RAW-WORDS-OF-THE-APP-SENTINEL'), { code, status, ...extra });

function rig({ hostname = 'localhost', route = { rest: ['accounts'], params: {} }, youtube = 'connected', rule = null, pages = [] } = {}) {
  const doc = { activeElement: null, body: { name: 'body' }, addEventListener() {}, removeEventListener() {} };
  doc.activeElement = doc.body;
  const dom = accountsDom(doc);
  let box = dom.makeBox();
  const s = {
    accounts: { youtube: { status: youtube, clientConfigured: true, account_name: youtube === 'connected' ? 'My Channel' : null }, instagram: { status: 'disconnected', appConfigured: true, signInPossible: false }, facebook: { status: 'disconnected', appConfigured: true }, mode: 'auto' },
    fb: { on: true, offSince: null, unreadable: false, skipped: { count: 0, posts: [] }, willNotGoOut: { count: 0, posts: [] } },
    phone: { host: 'pc.example.test', url: 'https://pc.example.test', tailscale: { installed: true, running: true, httpsReady: true, name: 'x' }, serving: true, enabled: true, devices: [], pairing: null },
    telegram: { tokenConfigured: true, botUsername: 'my_bot', paired: false, chatHint: null, pairing: null, lastError: null, polling: true },
  };
  const calls = [];
  const api = async (method, path, body) => {
    calls.push([method, path, body === undefined ? undefined : structuredClone(body)]); // a snapshot: the page wipes the body it sent
    if (method === 'GET' && path === '/api/settings') return { settings: { engineReels: { enabled: true } }, brandMemory: {}, problems: [] };
    if (rule) { const out = rule(method, path, body, s); if (out !== undefined) return out; }
    let m;
    if (method === 'GET' && path === '/api/accounts') return structuredClone(s.accounts);
    if (method === 'GET' && path === '/api/settings/facebook-switch') return structuredClone(s.fb);
    if (method === 'GET' && path === '/api/phone') return structuredClone(s.phone);
    if (method === 'GET' && path === '/api/telegram') return structuredClone(s.telegram);
    if (method === 'POST' && (m = path.match(/^\/api\/accounts\/(\w+)\/connect$/))) return { authUrl: AUTH };
    if (method === 'POST' && (m = path.match(/^\/api\/accounts\/(\w+)\/disconnect$/))) { s.accounts[m[1]] = { ...s.accounts[m[1]], status: 'disconnected', account_name: null }; return { ok: true }; }
    if (method === 'POST' && (m = path.match(/^\/api\/accounts\/(\w+)\/token$/))) {
      if (m[1] === 'facebook' && pages.length > 1 && !body.pageId) throw refusal('choose_page', 409, { details: { pages, token: FAKE } });
      s.accounts[m[1]] = { ...s.accounts[m[1]], status: 'connected', account_name: 'Name' };
      return {};
    }
    if (method === 'POST' && path === '/api/phone/pairing') { s.phone.pairing = { expiresAt: '2099-12-22T10:05:00.000Z' }; return { code: 'ABCD-EFGH', expiresAt: '2099-12-22T10:05:00.000Z', url: 'https://pc.example.test/pair' }; }
    throw new Error('unexpected call');
  };
  const handlers = new Map();
  const counts = { added: 0, removed: 0 };
  let html = '';
  const view = {
    get innerHTML() { return html; },
    set innerHTML(v) { html = v; box = dom.makeBox(); }, // the page was written again: the slot is a new, empty element
    ownerDocument: doc,
    addEventListener(type, fn) { counts.added += 1; handlers.set(type, [...(handlers.get(type) ?? []), fn]); },
    removeEventListener(type, fn) { counts.removed += 1; handlers.set(type, (handlers.get(type) ?? []).filter((f) => f !== fn)); },
    removeAttribute() {}, setAttribute() {}, contains: () => false,
    querySelector: (sel) => (sel === '[data-slot="accounts"]' ? box : null),
    querySelectorAll: () => [],
  };
  const win = { reloads: 0, location: { hostname, hash: '#/settings', reload() { win.reloads += 1; } }, confirmAsked: [], CustomEvent, dispatchEvent() {}, confirmWith: false, confirm(t) { win.confirmAsked.push(t); return win.confirmWith; }, addEventListener() {}, removeEventListener() {}, open: () => null };
  const leave = createLeaveRegistry();
  const stop = mount(view, route, { win, api, leave: leave.set });
  const fire = (type, ev) => { for (const fn of handlers.get(type) ?? []) fn(ev); };
  const press = (n) => { n.focus(); fire('click', { target: n }); };
  const goTo = (id) => fire('click', { target: { closest: (sel) => (sel === '[data-go]' ? { dataset: { go: id } } : null) } });
  const kinds = (method) => calls.filter(([m]) => m === method);
  return { dom, doc, calls, view, win, stop, counts, press, fire, goTo, s, box: () => box, writes: () => calls.filter(([m]) => m !== 'GET'), puts: () => kinds('PUT'), posts: () => kinds('POST'), reads: () => calls.filter(([m, p]) => m === 'GET' && p !== '/api/settings').map(([, p]) => p).sort() };
}

const FOUR = ['/api/accounts', '/api/phone', '/api/settings/facebook-switch', '/api/telegram'];

test('#/settings/accounts opens the group: the page loads, the group reads its four parts once, and nothing is changed', async () => {
  const r = rig();
  await flush();
  assert.deepEqual(r.reads(), FOUR);
  assert.deepEqual(r.writes(), []);
  assert.match(r.view.innerHTML, /<div class="acc-slot" data-slot="accounts"><\/div>/);
  assert.match(r.dom.html(), /My Channel/);
  assert.match(r.dom.html(), /Post to Facebook/);
  r.stop();
});

test('another group does not read the accounts; opening Accounts reads them, and so does every later visit; leaving the group reads nothing', async () => {
  const r = rig({ route: { rest: ['rules'], params: {} } });
  await flush();
  assert.deepEqual(r.reads(), [], 'nothing about the accounts is asked for a page that does not show them');
  r.goTo('accounts');
  await flush();
  assert.deepEqual(r.reads(), FOUR);
  r.goTo('rules');
  await flush();
  assert.deepEqual(r.reads(), FOUR, 'moving away reads nothing');
  r.goTo('accounts');
  await flush();
  assert.equal(r.reads().length, 8, 'the group is read again each time it is opened');
  assert.deepEqual(r.writes(), []);
  r.stop();
});

test('a press goes through its own request: never through the Save bar, never the page\'s own confirm box', async () => {
  const r = rig();
  await flush();
  r.press(r.dom.byFid('disconnect:youtube'));
  r.press(r.dom.byAct('confirm'));
  await flush();
  r.press(r.dom.byFid('pair'));
  await flush();
  assert.deepEqual(r.posts().map(([, p]) => p), ['/api/accounts/youtube/disconnect', '/api/phone/pairing']);
  assert.deepEqual(r.puts(), []);
  assert.deepEqual(r.win.confirmAsked, [], 'the confirm is in the group, with Cancel first');
  assert.match(r.dom.region('card-youtube').html, new RegExp(S.platforms.status.off));
  r.stop();
});

test('a deep link to a part only scrolls and focuses it: nothing is sent, and an odd name opens the group and does nothing more', async () => {
  const r = rig({ route: { rest: ['accounts'], params: { field: 'phone' } } });
  await flush();
  assert.deepEqual(r.writes(), []);
  assert.deepEqual(r.reads(), FOUR);
  assert.equal(r.doc.activeElement.id, 'acc-phone');
  assert.equal(r.doc.activeElement.scrolled, 1);
  r.stop();
  for (const odd of ['__proto__', 'constructor', 'nope', 'devices', '../x']) {
    const o = rig({ route: { rest: ['accounts'], params: { field: odd } } });
    await flush();
    assert.deepEqual(o.writes(), [], odd);
    assert.deepEqual(o.reads(), FOUR, odd);
    assert.equal(o.doc.activeElement, o.doc.body, odd);
    o.stop();
  }
});

test('on a phone address: only the accounts and the Facebook switch are read (the app refuses the rest), no control is drawn, nothing is sent', async () => {
  const r = rig({ hostname: '192.168.0.9' });
  await flush();
  assert.deepEqual(r.reads(), ['/api/accounts', '/api/settings/facebook-switch']);
  assert.equal(r.dom.nodes().filter((n) => n.dataset.acc || n.dataset.accInput).length, 0);
  assert.deepEqual(r.writes(), []);
  assert.match(r.dom.html(), /My Channel/);
  assert.match(r.dom.html(), new RegExp(S.onlyLaptop.slice(0, 24)));
  r.stop();
});

test('the app says "laptop only" to a page that thought it was on the laptop: the real state is read and the page limits itself to a phone\'s rights', async () => {
  const r = rig({ rule: (method, path) => { if (method === 'POST' && path === '/api/accounts/youtube/disconnect') throw refusal('laptop_only', 403); return undefined; } });
  await flush();
  assert.ok(r.dom.byAct('token-open'), 'controls are there before');
  r.press(r.dom.byFid('disconnect:youtube'));
  r.press(r.dom.byAct('confirm'));
  await flush();
  assert.equal(r.posts().length, 1);
  assert.match(r.dom.html(), /My Channel/, 'still connected: the real state');
  assert.equal(r.dom.nodes().filter((n) => n.dataset.acc || n.dataset.accInput).length, 0, 'no control is left');
  assert.ok(r.view.innerHTML.includes('Change this at the laptop'), 'the whole page is read-only now');
  r.stop();
});

test('moving to another group asks first, then empties a typed token, closes its form and hides a pairing code; the typed text was never sent', async () => {
  const r = rig();
  await flush();
  r.press(r.dom.byFid('pair'));
  await flush();
  r.press(r.dom.byFid('token-open:instagram'));
  const field = r.dom.byFid('token-in:instagram');
  field.value = FAKE;
  assert.ok(r.dom.html().includes('ABCD-EFGH'));
  r.goTo('rules');
  await flush();
  assert.deepEqual([field.value, r.win.confirmAsked.length], [FAKE, 1], 'no: nothing is lost');
  r.win.confirmWith = true;
  r.goTo('rules');
  await flush();
  assert.equal(field.value, '');
  assert.equal(r.dom.byFid('token-in:instagram'), null);
  assert.ok(!r.dom.html().includes('ABCD-EFGH'));
  assert.deepEqual(r.posts().map(([, p]) => p), ['/api/phone/pairing'], 'only the pairing code that was asked for');
  assert.ok(!JSON.stringify(r.calls).includes(FAKE));
  r.stop();
});

test('Facebook with several Pages: the list of Pages comes through the page\'s own request wrapper; the field is empty again and nothing else of the answer is kept', async () => {
  const pages = [{ id: '111', name: 'One', canPost: true }, { id: '222', name: 'Two', canPost: true }];
  const r = rig({ pages });
  await flush();
  r.press(r.dom.byFid('token-open:facebook'));
  r.dom.byFid('token-in:facebook').value = FAKE;
  r.press(r.dom.byAct('token-send'));
  await flush();
  const form = r.dom.region('token-facebook').html;
  assert.match(form, /<select[^>]*data-acc-input="page"/);
  assert.ok(form.includes('value="111"') && form.includes('value="222"'));
  assert.equal(r.dom.byFid('token-in:facebook').value, '', 'the person pastes the token again after choosing');
  assert.ok(!r.dom.html().includes(FAKE), 'the token is not in the page');
  assert.deepEqual(r.puts(), []);
  r.stop();
});

test('leaving removes every listener the group added; a late answer draws nothing', async () => {
  let release;
  const held = new Promise((res) => { release = res; });
  const r = rig({ rule: (method, path) => (method === 'GET' && path === '/api/telegram' ? held.then(() => undefined) : undefined) });
  await tick();
  await tick();
  r.stop();
  assert.equal(r.counts.added, r.counts.removed, 'every listener of the page, the Accounts group included, was removed');
  const before = r.dom.html();
  const regionWrites = r.dom.region('telegram')?.writes ?? 0;
  release();
  await flush();
  assert.equal(r.dom.html(), before, 'nothing was drawn after leaving');
  assert.equal(r.dom.region('telegram')?.writes ?? 0, regionWrites);
});
