// App v5 (UI3 Settings slice C1): the Accounts group in the page, run on small stand-in elements (no browser, no network, no real sign-in, no real
// account). What this proves: the frame is written once and each region is filled on its own (so a typed token is never wiped by another repaint);
// the token field is EMPTY before the request is made and the pasted text is nowhere in the page afterwards; one request for a double press and none
// while another runs; a confirm opens on Cancel and Esc/Cancel return focus to the opener; the sign-in goes to a detached blank tab only; a deep link
// only moves focus; a phone draws no control and does not read what the app refuses it; a page that was left draws nothing.
// What it cannot prove: real focus, real layout, a real pop-up blocker, a real screen reader.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mountAccounts } from '../public/v5/features/settings/accounts.page.js';
import { accounts as S } from '../public/v5/strings/en.accounts.js';
import { accountsDom } from './v5-accounts-dom-rig.mjs';

const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 14; i += 1) await tick(); };

const FAKE = 'fake-token-not-real';
const RAW = 'RAW-WORDS-OF-THE-APP-SENTINEL';
const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=fake&state=fake'; // the address the app builds for YouTube
const NOW = new Date('2026-12-22T10:00:00Z');
const refusal = (code, status = 403) => Object.assign(new Error(`${RAW} ${FAKE}`), { code, status });

function fakeApp({ youtube = 'disconnected', hold = null, failRead = null } = {}) {
  const s = {
    accounts: {
      youtube: { status: youtube, clientConfigured: true, account_name: youtube === 'connected' ? 'My Channel' : null },
      instagram: { status: 'disconnected', appConfigured: true, signInPossible: false },
      facebook: { status: 'disconnected', appConfigured: true },
      mode: 'auto',
    },
    fb: { on: true, offSince: null, unreadable: false, skipped: { count: 0, posts: [] }, willNotGoOut: { count: 0, posts: [] } },
    phone: { host: 'pc.example.test', url: 'https://pc.example.test', tailscale: { installed: true, running: true, httpsReady: true, name: 'x' }, serving: true, enabled: true, devices: [], pairing: null },
    telegram: { tokenConfigured: true, botUsername: 'my_bot', paired: false, chatHint: null, pairing: null, lastError: null, polling: true },
  };
  const calls = [];
  const hooks = { onWrite: null };
  const request = async (method, path, body) => {
    calls.push([method, path, body === undefined ? undefined : structuredClone(body)]); // a snapshot: the page wipes the body it sent
    if (method !== 'GET') { hooks.onWrite?.(method, path, body); if (hold) await hold; }
    if (method === 'GET' && failRead?.path === path && failRead.times > 0) { failRead.times -= 1; throw failRead.error; }
    let m;
    if (method === 'GET' && path === '/api/accounts') return structuredClone(s.accounts);
    if (method === 'POST' && (m = path.match(/^\/api\/accounts\/(\w+)\/connect$/))) return { authUrl: AUTH };
    if (method === 'POST' && (m = path.match(/^\/api\/accounts\/(\w+)\/disconnect$/))) { s.accounts[m[1]] = { ...s.accounts[m[1]], status: 'disconnected', account_name: null }; return { ok: true }; }
    if (method === 'POST' && (m = path.match(/^\/api\/accounts\/(\w+)\/token$/))) {
      if (body.token !== FAKE) throw refusal('invalid', 400);
      s.accounts[m[1]] = { ...s.accounts[m[1]], status: 'connected', account_name: 'Name' };
      return {};
    }
    if (method === 'GET' && path === '/api/settings/facebook-switch') return structuredClone(s.fb);
    if (method === 'GET' && path === '/api/phone') return structuredClone(s.phone);
    if (method === 'POST' && path === '/api/phone/pairing') { s.phone.pairing = { expiresAt: '2026-12-22T10:05:00.000Z' }; return { code: 'ABCD-EFGH', expiresAt: '2026-12-22T10:05:00.000Z', url: 'https://pc.example.test/pair' }; }
    if (method === 'GET' && path === '/api/telegram') return structuredClone(s.telegram);
    if (method === 'POST' && path === '/api/telegram/unpair') { s.telegram.paired = false; s.telegram.chatHint = null; return structuredClone(s.telegram); }
    throw refusal('not_found', 404);
  };
  return { request, calls, s, hooks, writes: () => calls.filter(([m]) => m !== 'GET'), reads: () => calls.filter(([m]) => m === 'GET').map(([, p]) => p) };
}

/** The page: a slot of regions and sections (made by the shared stand-in elements), a document with focus, a window that opens tabs, the view's listeners. */
function rig({ phone = false, app = fakeApp(), withSlot = true, popupBlocked = false } = {}) {
  const doc = { activeElement: null, body: { name: 'body' } };
  doc.activeElement = doc.body;
  const dom = accountsDom(doc);
  let box = dom.makeBox();
  const handlers = { click: [], keydown: [] };
  const view = { querySelector: (sel) => (sel === '[data-slot="accounts"]' && withSlot ? box : null) };
  const state = { alive: true, phone, phoneSeen: 0, reloads: 0, popupBlocked };
  const tabs = [];
  const opens = [];
  const win = {
    open(url, target) { opens.push([url, target]); if (state.popupBlocked) return null; const tab = { opener: 'self', location: { href: '' }, closed: 0, close() { this.closed += 1; } }; tabs.push(tab); return tab; },
    location: { reload() { state.reloads += 1; } },
  };
  const page = mountAccounts({
    view, doc, win, request: app.request, isAlive: () => state.alive, listen: (type, fn) => handlers[type].push(fn),
    phone: () => state.phone, onPhone: () => { state.phone = true; state.phoneSeen += 1; }, reload: () => { state.reloads += 1; }, now: () => NOW, timeZone: 'UTC',
  });
  return {
    app, doc, page, state, tabs, opens, byFid: dom.byFid, byAct: dom.byAct, nodes: dom.nodes, region: dom.region, html: dom.html,
    box: () => box,
    newSlot() { box = dom.makeBox(); return box; },
    fire: (el) => { for (const fn of handlers.click) fn({ target: el }); },
    click(el) { el.focus(); for (const fn of handlers.click) fn({ target: el }); },
    key(key, target = doc.activeElement) { const ev = { key, target, prevented: false, preventDefault() { this.prevented = true; } }; for (const fn of handlers.keydown) fn(ev); return ev; },
    listeners: () => handlers.click.length + handlers.keydown.length,
  };
}

const opened = async (over = {}) => { const r = rig(over); r.page.show(); await flush(); return r; };

test('show() draws the frame once and reads the four parts; looking changes nothing', async () => {
  const r = await opened();
  assert.deepEqual(r.app.reads().sort(), ['/api/accounts', '/api/phone', '/api/settings/facebook-switch', '/api/telegram']);
  assert.deepEqual(r.app.writes(), []);
  assert.equal(r.box().frames, 1, 'the frame is written once');
  assert.match(r.html(), /YouTube Shorts/);
  assert.match(r.html(), /Post to Facebook/);
  assert.ok(r.byAct('token-open') && r.byAct('connect'));
});

test('with no Accounts slot on the page (another group is open) nothing is requested', async () => {
  const r = await opened({ withSlot: false });
  assert.deepEqual(r.app.calls, []);
});

test('a phone page reads only the accounts and the Facebook switch (the app refuses it the rest), and draws no control', async () => {
  const r = await opened({ phone: true });
  assert.deepEqual(r.app.reads().sort(), ['/api/accounts', '/api/settings/facebook-switch']);
  assert.equal(r.nodes().filter((n) => n.dataset.acc || n.dataset.accInput).length, 0, 'no button, no field');
  assert.deepEqual(r.app.writes(), []);
  assert.match(r.html(), new RegExp(S.onlyLaptop.slice(0, 20)));
});

test('Paste a token opens the field with focus on it; the field is a password field that starts empty', async () => {
  const r = await opened();
  r.click(r.byFid('token-open:instagram'));
  const field = r.byFid('token-in:instagram');
  assert.ok(field);
  assert.match(field.tag, /type="password"/);
  assert.match(field.tag, /autocomplete="new-password"/);
  assert.match(field.tag, /data-1p-ignore/);
  assert.match(field.tag, /data-lpignore="true"/);
  assert.equal(field.value, '');
  assert.equal(r.doc.activeElement, field);
});

test('sending a token: the field is EMPTY when the request is made, one request for a double press, and the text is nowhere in the page afterwards', async () => {
  const app = fakeApp();
  const r = await opened({ app });
  r.click(r.byFid('token-open:instagram'));
  const field = r.byFid('token-in:instagram');
  field.value = FAKE;
  const seen = [];
  app.hooks.onWrite = () => seen.push(field.value);
  const send = r.byAct('token-send');
  r.click(send);
  r.fire(send); // a second press that reaches the same button before the page has drawn again
  await flush();
  assert.equal(app.writes().length, 1, 'one request');
  assert.deepEqual(app.writes()[0], ['POST', '/api/accounts/instagram/token', { token: FAKE }]);
  assert.deepEqual(seen, ['']);
  assert.equal(field.value, '', 'the field stays empty');
  assert.ok(!r.html().includes(FAKE), 'the text is not in the page');
  assert.equal(r.byFid('token-in:instagram'), null, 'the form closed after the answer');
  assert.match(r.region('card-instagram').html, new RegExp(S.platforms.status.connected));
});

test('a token with other words in the field is sent as it is; a wrong one is told by its code only, the field stays empty, focus goes back to it', async () => {
  const app = fakeApp();
  const r = await opened({ app });
  r.click(r.byFid('token-open:facebook'));
  r.byFid('token-in:facebook').value = 'fake-other-not-real';
  r.click(r.byAct('token-send'));
  await flush();
  const field = r.byFid('token-in:facebook');
  assert.ok(field, 'the form stays open for another try');
  assert.equal(field.value, '');
  assert.ok(r.html().includes(S.errors.tokenRejected));
  assert.ok(!r.html().includes(RAW) && !r.html().includes('fake-other-not-real'));
  assert.equal(r.doc.activeElement, field);
});

test('Enter in the token field sends it; Enter anywhere else does nothing', async () => {
  const app = fakeApp();
  const r = await opened({ app });
  r.click(r.byFid('token-open:instagram'));
  const field = r.byFid('token-in:instagram');
  field.value = FAKE;
  r.key('Enter', r.byAct('token-close'));
  await flush();
  assert.equal(app.writes().length, 0);
  assert.equal(field.value, FAKE, 'untouched');
  const ev = r.key('Enter', field);
  await flush();
  assert.equal(ev.prevented, true);
  assert.equal(app.writes().length, 1);
  assert.equal(field.value, '');
});

test('what is typed is not wiped when another part is drawn (Refresh draws the other regions, not the form)', async () => {
  const app = fakeApp();
  const r = await opened({ app });
  r.click(r.byFid('token-open:instagram'));
  const field = r.byFid('token-in:instagram');
  field.value = 'being-typed';
  const writes = r.region('token-instagram').writes;
  r.click(r.byAct('refresh'));
  await flush();
  assert.equal(r.byFid('token-in:instagram'), field, 'the very same field');
  assert.equal(field.value, 'being-typed');
  assert.equal(r.region('token-instagram').writes, writes, 'its region was not written again');
});

test('Disconnect opens a confirm with focus on Cancel and sends nothing; Esc and Cancel put focus back on Disconnect', async () => {
  const app = fakeApp({ youtube: 'connected' });
  const r = await opened({ app });
  r.click(r.byFid('disconnect:youtube'));
  assert.match(r.region('card-youtube').html, /role="alertdialog"/);
  assert.equal(r.doc.activeElement, r.byAct('cancel'), 'focus starts on Cancel');
  assert.equal(app.writes().length, 0);
  const ev = r.key('Escape');
  assert.equal(ev.prevented, true);
  assert.doesNotMatch(r.region('card-youtube').html, /alertdialog/);
  assert.equal(r.doc.activeElement, r.byFid('disconnect:youtube'));
  r.click(r.byFid('disconnect:youtube'));
  r.click(r.byAct('cancel'));
  assert.equal(r.doc.activeElement, r.byFid('disconnect:youtube'));
  assert.equal(app.writes().length, 0);
  assert.equal(r.key('Escape').prevented, false, 'with no confirm open Esc does nothing');
});

test('item 12: Unpair opens a question with focus on Cancel and sends nothing; Cancel puts focus back on Unpair; Confirm sends one request', { timeout: 10000 }, async () => {
  const app = fakeApp();
  app.s.telegram.paired = true;
  app.s.telegram.chatHint = '4321';
  const r = await opened({ app });
  r.click(r.byFid('tg-unpair'));
  assert.match(r.region('telegram').html, /data-acc-confirm="tg-unpair"/);
  assert.equal(r.doc.activeElement, r.byAct('cancel'), 'focus starts on Cancel');
  assert.equal(app.writes().length, 0, 'one press of Unpair sends nothing');
  r.click(r.byAct('cancel'));
  assert.doesNotMatch(r.region('telegram').html, /alertdialog/);
  assert.equal(r.doc.activeElement, r.byFid('tg-unpair'));
  assert.equal(app.writes().length, 0);
  r.click(r.byFid('tg-unpair'));
  const confirm = r.byAct('confirm');
  r.click(confirm);
  r.fire(confirm);
  await flush();
  assert.deepEqual(app.writes(), [['POST', '/api/telegram/unpair', undefined]]);
  assert.match(r.region('telegram').html, new RegExp(S.telegram.saidUnpair));
});

test('item 5: typed() is true only while a token is typed in its field; wipe() makes it false; the text itself is never read out', { timeout: 10000 }, async () => {
  const r = await opened();
  assert.equal(r.page.typed(), false, 'nothing is open');
  r.click(r.byFid('token-open:instagram'));
  const field = r.byFid('token-in:instagram');
  assert.equal(r.page.typed(), false, 'an empty field is nothing to lose');
  field.value = FAKE;
  assert.equal(r.page.typed(), true);
  assert.equal(typeof r.page.typed(), 'boolean', 'it answers yes or no, never the text');
  r.page.wipe();
  assert.equal(r.page.typed(), false);
  assert.equal(field.value, '');
});

test('Confirm sends one request even when pressed twice, shows the state read back, and focus goes to the card', async () => {
  let release;
  const app = fakeApp({ youtube: 'connected', hold: new Promise((res) => { release = res; }) });
  const r = await opened({ app });
  r.click(r.byFid('disconnect:youtube'));
  const confirm = r.byAct('confirm');
  r.click(confirm);
  r.fire(confirm);
  await flush();
  assert.equal(app.writes().length, 1);
  assert.match(r.byFid('disconnect:youtube').tag, /aria-busy="true"/);
  release();
  await flush();
  assert.deepEqual(app.writes(), [['POST', '/api/accounts/youtube/disconnect', undefined]]);
  assert.match(r.region('card-youtube').html, new RegExp(S.platforms.status.off));
  assert.equal(r.doc.activeElement.id, 'acc-youtube', 'the pressed button is gone: focus goes to its card');
});

test('while one request runs no other press sends anything', async () => {
  let release;
  const app = fakeApp({ youtube: 'connected', hold: new Promise((res) => { release = res; }) });
  const r = await opened({ app });
  r.click(r.byFid('disconnect:youtube'));
  r.click(r.byAct('confirm'));
  await flush();
  r.click(r.byAct('pair'));
  r.click(r.byAct('fb-toggle'));
  r.click(r.byAct('tg-pair'));
  await flush();
  assert.equal(app.writes().length, 1, 'only the disconnect');
  release();
  await flush();
});

test('Sign in: a blank tab is opened inside the press and cut off from the page; the address goes to that tab only and is not kept', async () => {
  const app = fakeApp();
  const r = await opened({ app });
  r.click(r.byFid('connect:youtube'));
  await flush();
  assert.deepEqual(r.opens, [['about:blank', '_blank']]);
  assert.equal(r.tabs.length, 1);
  assert.equal(r.tabs[0].opener, null);
  assert.equal(r.tabs[0].location.href, AUTH);
  assert.deepEqual(app.writes(), [['POST', '/api/accounts/youtube/connect', undefined]]);
  assert.ok(!r.html().includes('auth.example.test'), 'the page never shows or keeps the address');
});

test('a browser that blocks the new tab sends nothing and says what to do', async () => {
  const app = fakeApp();
  const r = await opened({ app, popupBlocked: true });
  r.click(r.byFid('connect:youtube'));
  await flush();
  assert.deepEqual(app.writes(), []);
  assert.ok(r.html().includes(S.errors.blocked));
});

test('a pairing code shows after Pair my phone with focus on it, and Hide removes it from the page', async () => {
  const app = fakeApp();
  const r = await opened({ app });
  r.click(r.byFid('pair'));
  await flush();
  assert.ok(r.region('phone').html.includes('ABCD-EFGH'));
  assert.equal(r.doc.activeElement, r.byFid('code'));
  r.click(r.byAct('pair-hide'));
  assert.ok(!r.html().includes('ABCD-EFGH'));
});

test('a deep link only moves focus to the part: nothing is sent, an unknown name does nothing', async () => {
  const app = fakeApp();
  const r = rig({ app });
  r.page.show('facebook-switch');
  await flush();
  assert.deepEqual(app.writes(), []);
  assert.equal(app.reads().length, 4, 'only the reads of showing the group');
  assert.equal(r.doc.activeElement.id, 'acc-facebook-switch');
  assert.equal(r.doc.activeElement.scrolled, 1);
  const before = r.doc.activeElement;
  for (const odd of ['__proto__', 'constructor', 'nope', '', null, undefined, 'devices']) assert.equal(r.page.reveal(odd), false, String(odd));
  assert.equal(r.doc.activeElement, before);
  assert.deepEqual(app.writes(), []);
});

test('wipe() empties a typed token, closes the form and hides the pairing code', async () => {
  const app = fakeApp();
  const r = await opened({ app });
  r.click(r.byFid('pair'));
  await flush();
  r.click(r.byFid('token-open:instagram'));
  const field = r.byFid('token-in:instagram');
  field.value = 'typed-not-sent';
  r.page.wipe();
  assert.equal(field.value, '');
  assert.equal(r.byFid('token-in:instagram'), null);
  assert.ok(!r.html().includes('ABCD-EFGH'));
  assert.equal(app.writes().length, 1, 'only the pairing code that was asked for earlier');
});

test('Try again only reads; Reload page reloads and sends nothing', async () => {
  const failRead = { path: '/api/accounts', times: 1, error: refusal('offline', 0) };
  const app = fakeApp({ failRead });
  const r = await opened({ app });
  assert.ok(r.byAct('retry'));
  r.click(r.byAct('retry'));
  await flush();
  assert.deepEqual(app.writes(), []);
  assert.equal(app.reads().filter((p) => p === '/api/accounts').length, 2);
  assert.ok(r.byFid('disconnect:youtube') === null && r.byFid('connect:youtube'), 'the cards are drawn after the second read');
  const stale = fakeApp({ failRead: { path: '/api/accounts', times: 1, error: refusal('csrf', 403) } });
  const s = await opened({ app: stale });
  s.click(s.byAct('reload'));
  assert.equal(s.state.reloads, 1);
  assert.deepEqual(stale.writes(), []);
});

test('when the page is written again (a new slot) the frame and every region are drawn again from what is known', async () => {
  const r = await opened();
  r.newSlot();
  r.page.redraw();
  assert.equal(r.box().frames, 1);
  assert.match(r.html(), /YouTube Shorts/);
  assert.ok(r.byAct('token-open'));
  const frames = r.box().frames;
  r.page.redraw();
  assert.equal(r.box().frames, frames, 'a second redraw writes no new frame');
});

test('a page that was left draws nothing and answers no press; destroy empties a typed token', async () => {
  const app = fakeApp();
  const r = await opened({ app });
  r.click(r.byFid('token-open:instagram'));
  const field = r.byFid('token-in:instagram');
  field.value = FAKE;
  const send = r.byAct('token-send');
  r.state.alive = false;
  r.fire(send);
  await flush();
  assert.equal(app.writes().length, 0);
  assert.equal(field.value, FAKE, 'not sent while dead (and the dead page does not read it)');
  r.page.destroy();
  assert.equal(field.value, '', 'destroy empties the field');
  const writes = r.region('card-youtube').writes;
  r.page.redraw();
  assert.equal(r.region('card-youtube').writes, writes);
});
