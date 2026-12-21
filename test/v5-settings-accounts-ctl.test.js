// App v5 (UI3 Settings slice C1): what the Accounts group DOES, run against a stand-in app (no browser, no network, no real sign-in, no real account).
// What this proves: nothing but reads happens on load; a phone sends nothing and reads nothing of phone access or Telegram; one request at a time
// (a double press sends one); a confirm opens before any disconnect, Facebook-off or phone removal and sends nothing until it is confirmed; the state
// is read again after every change and the sentence comes from that state; a pasted token is sent once and is in no state, message or error;
// an error is told by its code only (the app's own words never show); "Try again" only reads; a late answer after leaving draws nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createAccountsController } from '../public/v5/features/settings/accounts.ctl.js';
import { accounts as S } from '../public/v5/strings/en.accounts.js';

const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 12; i += 1) await tick(); };

const FAKE_TOKEN = 'fake-token-not-real';
const RAW = 'RAW-WORDS-OF-THE-APP-SENTINEL';
const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=fake&state=fake'; // what the app builds for YouTube (src/publishing/youtube.js)
const AUTH_IG = 'https://www.instagram.com/oauth/authorize?client_id=fake&state=fake'; // and for Instagram (src/publishing/instagram.js)
const NOW = new Date('2026-12-22T10:00:00Z');

const refusal = (code, status = 403, extra = {}) => Object.assign(new Error(`${RAW} ${FAKE_TOKEN}`), { code, status, ...extra });

/** A stand-in app: it holds the state of the four parts, answers the reads and obeys the writes. `rules` can make any call throw or wait. */
function fakeApp(init = {}) {
  const s = {
    accounts: {
      youtube: { status: 'disconnected', clientConfigured: true },
      instagram: { status: 'disconnected', appConfigured: true, signInPossible: false },
      facebook: { status: 'disconnected', appConfigured: true },
      mode: 'auto',
    },
    fb: { on: true, offSince: null, unreadable: false, skipped: { count: 0, posts: [] }, willNotGoOut: { count: 0, posts: [] } },
    preflight: { posts: 2, versions: 0, sending: 0, rows: [{ kind: 'post', title: 'First', slotText: 'soon' }], message: RAW },
    phone: { host: 'pc.example.test', url: 'https://pc.example.test', tailscale: { installed: true, running: true, httpsReady: true, name: 'x' }, serving: true, enabled: true, devices: [{ id: 'ph_0123456789ab', name: 'Pixel', tsUser: 'a@b.test', tokenHash: 'h', createdAt: '2026-12-01T10:00:00Z', lastSeenAt: '2026-12-20T10:00:00Z' }], pairing: null },
    telegram: { tokenConfigured: true, botUsername: 'my_bot', paired: false, chatHint: null, pairing: null, lastError: null, polling: true },
    pages: [],
    rules: {},
    ...init,
  };
  const calls = [];
  const clone = (v) => structuredClone(v);
  const request = async (method, path, body) => {
    calls.push([method, path, body === undefined ? undefined : structuredClone(body)]); // a snapshot: the page wipes the body it sent
    const rule = s.rules[`${method} ${path}`];
    if (rule?.hold) await rule.hold;
    if (rule?.throw) throw rule.throw;
    if (rule?.answer !== undefined) return rule.answer;
    let m;
    if (method === 'GET' && path === '/api/accounts') return clone(s.accounts);
    if (method === 'POST' && (m = path.match(/^\/api\/accounts\/(\w+)\/connect$/))) return { authUrl: m[1] === 'instagram' ? AUTH_IG : AUTH };
    if (method === 'POST' && (m = path.match(/^\/api\/accounts\/(\w+)\/disconnect$/))) { s.accounts[m[1]] = { ...s.accounts[m[1]], status: 'disconnected', account_name: null }; return { ok: true }; }
    if (method === 'POST' && (m = path.match(/^\/api\/accounts\/(\w+)\/token$/))) {
      if (body.token !== FAKE_TOKEN) throw refusal('invalid', 400);
      if (m[1] === 'facebook' && s.pages.length > 1 && !body.pageId) throw refusal('choose_page', 409, { details: { pages: s.pages } });
      s.accounts[m[1]] = { ...s.accounts[m[1]], status: 'connected', account_name: 'Name' };
      return s.accounts[m[1]];
    }
    if (method === 'POST' && path === '/api/accounts/instagram/reset-trial-ineligible') { s.accounts.instagram.details = { trialReelIneligible: false }; return { ok: true }; }
    if (method === 'GET' && path === '/api/settings/facebook-switch') return clone(s.fb);
    if (method === 'GET' && path === '/api/settings/facebook-switch/preflight') return clone(s.preflight);
    if (method === 'GET' && path === '/api/settings/facebook-switch/eligibility') return { enough: true, eligible: true, median: 4, zeroCount: 0, message: RAW };
    if (method === 'POST' && path === '/api/settings/facebook-switch') { s.fb.on = body.on; return clone(s.fb); }
    if (method === 'GET' && path === '/api/phone') return clone(s.phone);
    if (method === 'POST' && path === '/api/phone/serve') { s.phone.serving = body.on; return clone(s.phone); }
    if (method === 'POST' && path === '/api/phone/pairing') { s.phone.pairing = { expiresAt: '2026-12-22T10:05:00.000Z' }; return { code: 'ABCD-EFGH', expiresAt: '2026-12-22T10:05:00.000Z', url: 'https://pc.example.test/pair' }; }
    if (method === 'DELETE' && (m = path.match(/^\/api\/phone\/devices\/(\w+)$/))) { s.phone.devices = s.phone.devices.filter((d) => d.id !== m[1]); return { devices: [] }; }
    if (method === 'GET' && path === '/api/telegram') return clone(s.telegram);
    if (method === 'POST' && path === '/api/telegram/pair') { s.telegram.pairing = { code: '123456', expiresAt: '2026-12-22T10:10:00Z' }; return clone(s.telegram); }
    if (method === 'POST' && path === '/api/telegram/test') return { sent: true };
    if (method === 'POST' && path === '/api/telegram/unpair') { s.telegram.paired = false; s.telegram.chatHint = null; s.telegram.pairing = null; return clone(s.telegram); }
    throw refusal('not_found', 404);
  };
  return { request, calls, s, writes: () => calls.filter(([m]) => m !== 'GET'), reads: () => calls.filter(([m]) => m === 'GET').map(([, p]) => p) };
}

const makeTab = () => ({ opened: [], closed: 0, go(url) { this.opened.push(url); }, close() { this.closed += 1; } });

async function open(app, extra = {}) {
  const phoneNow = { value: extra.phone === true };
  const seen = { phone: 0 };
  const ctl = createAccountsController({ request: app.request, phone: () => phoneNow.value, onPhone: () => { seen.phone += 1; phoneNow.value = true; }, now: () => NOW, timeZone: 'UTC' });
  await ctl.load();
  return { ctl, seen, phoneNow };
}

const everything = (ctl) => JSON.stringify(ctl.state());

test('load reads the four parts once each and changes nothing; before the answers it says it is reading', async () => {
  const app = fakeApp();
  const ctl = createAccountsController({ request: app.request, phone: () => false, now: () => NOW });
  assert.equal(ctl.state().accounts.status, 'idle');
  const pending = ctl.load();
  assert.equal(ctl.state().accounts.status, 'loading');
  await pending;
  assert.deepEqual(app.reads().sort(), ['/api/accounts', '/api/phone', '/api/settings/facebook-switch', '/api/telegram']);
  assert.deepEqual(app.writes(), [], 'looking never changes anything');
  const st = ctl.state();
  assert.deepEqual([st.accounts.status, st.fb.status, st.phone.status, st.telegram.status], ['ready', 'ready', 'ready', 'ready']);
  assert.equal(st.accounts.data.youtube.status, 'off');
  assert.equal(st.fb.data.on, true);
  assert.equal(st.phone.data.serving, true);
  assert.equal(st.telegram.data.tokenConfigured, true);
});

test('a damaged answer is "not known" for that part, never connected, never on; the other parts still show', async () => {
  const app = fakeApp({ rules: { 'GET /api/accounts': { answer: 'oops' }, 'GET /api/settings/facebook-switch': { answer: { on: 'yes' } }, 'GET /api/phone': { answer: { serving: 1 } } } });
  const { ctl } = await open(app);
  const st = ctl.state();
  assert.deepEqual([st.accounts.status, st.fb.status, st.phone.status, st.telegram.status], ['failed', 'failed', 'failed', 'ready']);
  assert.equal(st.accounts.data, null);
  assert.equal(st.fb.data, null);
  assert.equal(st.phone.data, null);
});

test('a part that cannot be read says so by its code; Try again reads only (never a write); a stale page needs Reload', async () => {
  let n = 0;
  const app = fakeApp();
  const request = async (m, p, b) => { if (p === '/api/accounts') { n += 1; if (n === 1) throw refusal('offline', 0); if (n === 2) throw refusal('csrf'); } return app.request(m, p, b); };
  const ctl = createAccountsController({ request, phone: () => false, now: () => NOW });
  await ctl.load();
  assert.deepEqual([ctl.state().accounts.status, ctl.state().accounts.kind], ['failed', 'offline']);
  await ctl.load();
  assert.deepEqual([ctl.state().accounts.status, ctl.state().accounts.kind], ['failed', 'stale']);
  await ctl.load();
  assert.equal(ctl.state().accounts.status, 'ready');
  assert.deepEqual(app.writes(), []);
  assert.doesNotMatch(everything(ctl), new RegExp(RAW));
});

test('on a phone: only the accounts and the Facebook switch are read; phone access and Telegram are never asked for; every action sends nothing', async () => {
  const app = fakeApp({ accounts: { youtube: { status: 'connected', account_name: 'Ch', clientConfigured: true }, instagram: { status: 'disconnected' }, facebook: { status: 'connected', account_name: 'Pg', appConfigured: true }, mode: 'auto' } });
  const { ctl, seen } = await open(app, { phone: true });
  assert.deepEqual(app.reads().sort(), ['/api/accounts', '/api/settings/facebook-switch']);
  assert.deepEqual([ctl.state().phone.status, ctl.state().telegram.status], ['skipped', 'skipped']);
  const tab = makeTab();
  await ctl.connect('youtube', tab);
  ctl.askDisconnect('youtube');
  await ctl.confirm();
  ctl.openToken('facebook');
  await ctl.submitToken(FAKE_TOKEN, null);
  await ctl.resetTrial();
  await ctl.fbToggle();
  await ctl.confirm();
  await ctl.checkFb();
  await ctl.serve(true);
  await ctl.pair();
  ctl.askRemove('ph_0123456789ab');
  await ctl.tgPair();
  await ctl.tgTest();
  ctl.askUnpair();
  assert.deepEqual(app.writes(), [], 'zero writes');
  assert.deepEqual(app.reads().sort(), ['/api/accounts', '/api/settings/facebook-switch'], 'and no more reads');
  assert.equal(ctl.state().message.kind, 'laptop');
  assert.equal(ctl.state().confirm, null);
  assert.equal(tab.closed, 1, 'a sign-in tab that was opened is closed again');
  assert.deepEqual(tab.opened, []);
  assert.equal(seen.phone, 0, 'a known restriction is not a surprise');
});

test('connect: opens the sign-in address the app gave (secure only) in the tab the click opened, with one request, then reads the state again', async () => {
  const app = fakeApp();
  const { ctl } = await open(app);
  const tab = makeTab();
  const other = makeTab();
  const first = ctl.connect('youtube', tab);
  const second = ctl.connect('youtube', other);
  await Promise.all([first, second]);
  assert.deepEqual(app.writes(), [['POST', '/api/accounts/youtube/connect', undefined]], 'a double press sends one request');
  assert.deepEqual(tab.opened, [AUTH]);
  assert.equal(other.closed, 1, 'the second press opened a tab that is closed again');
  assert.deepEqual(other.opened, []);
  assert.equal(ctl.state().message.kind, 'signInOpened');
  assert.equal(ctl.state().message.tone, 'info');
  assert.equal(ctl.state().message.text, S.said.signInOpened);
  assert.equal(app.reads().filter((p) => p === '/api/accounts').length, 2, 'the accounts were read again');
  assert.doesNotMatch(everything(ctl), /accounts\.google|state=fake/, 'the sign-in address is not kept');
});

test('connect: a blocked tab sends nothing; an address that is not secure is not opened; a failed request closes the tab; Facebook has no sign-in route', async () => {
  const app = fakeApp();
  const { ctl } = await open(app);
  await ctl.connect('youtube', null);
  assert.equal(ctl.state().message.kind, 'blocked');
  assert.deepEqual(app.writes(), []);
  for (const bad of ['http://auth.example.test/x', 'javascript:alert(1)', '', null, undefined, 'https://a b']) {
    app.s.rules['POST /api/accounts/youtube/connect'] = { answer: { authUrl: bad } };
    const tab = makeTab();
    await ctl.connect('youtube', tab);
    assert.deepEqual(tab.opened, [], String(bad));
    assert.equal(tab.closed, 1);
    assert.equal(ctl.state().message.kind, 'unsafeLink');
  }
  app.s.rules['POST /api/accounts/youtube/connect'] = { throw: refusal('conflict', 409) };
  const tab = makeTab();
  await ctl.connect('youtube', tab);
  assert.equal(tab.closed, 1);
  assert.equal(ctl.state().message.kind, 'other');
  assert.doesNotMatch(everything(ctl), new RegExp(RAW));
  const before = app.writes().length;
  const fbTab = makeTab();
  await ctl.connect('facebook', fbTab);
  await ctl.connect('__proto__', makeTab());
  assert.equal(app.writes().length, before, 'nothing was sent for Facebook or an odd name');
  assert.equal(fbTab.closed, 1);
});

test('connect: an account whose keys are not saved is not signed in: nothing is sent, the tab is closed and the sentence says what is missing', async () => {
  const app = fakeApp({ accounts: { youtube: { status: 'disconnected', clientConfigured: false }, instagram: { status: 'weird' }, facebook: 'x', mode: 'auto' } });
  const { ctl } = await open(app);
  for (const id of ['youtube', 'instagram']) {
    const tab = makeTab();
    await ctl.connect(id, tab);
    assert.equal(tab.closed, 1, id);
    assert.deepEqual(tab.opened, [], id);
    assert.equal(ctl.state().message.kind, 'needKeys', id);
    assert.equal(ctl.state().message.text, S.platforms.needs[id], id);
  }
  assert.deepEqual(app.writes(), []);
});

test('disconnect: pressing it opens a confirm and sends nothing; Cancel closes it; Confirm sends ONE request then reads the state; the sentence comes from the state read back', async () => {
  const app = fakeApp({ accounts: { youtube: { status: 'connected', account_name: 'My Channel', clientConfigured: true }, instagram: { status: 'disconnected' }, facebook: { status: 'disconnected' }, mode: 'auto' } });
  const { ctl } = await open(app);
  ctl.askDisconnect('youtube');
  assert.deepEqual(ctl.state().confirm, { kind: 'disconnect', platform: 'youtube' });
  assert.deepEqual(app.writes(), []);
  ctl.cancel();
  assert.equal(ctl.state().confirm, null);
  assert.deepEqual(app.writes(), []);
  ctl.askDisconnect('youtube');
  const first = ctl.confirm();
  const second = ctl.confirm();
  await Promise.all([first, second]);
  assert.deepEqual(app.writes(), [['POST', '/api/accounts/youtube/disconnect', undefined]]);
  assert.equal(ctl.state().accounts.data.youtube.status, 'off');
  assert.deepEqual([ctl.state().message.tone, ctl.state().message.kind], ['ok', 'disconnected']);
  assert.equal(ctl.state().message.text, 'YouTube Shorts is disconnected.');
  assert.equal(ctl.state().confirm, null);
});

test('disconnect: an account that is not connected, not known, or a name that is not a platform opens no confirm', async () => {
  const app = fakeApp();
  const { ctl } = await open(app);
  for (const odd of ['youtube', '__proto__', 'constructor', '', null, 7]) ctl.askDisconnect(odd);
  assert.equal(ctl.state().confirm, null, 'youtube is not connected here, the rest are not platforms');
  assert.deepEqual(app.writes(), []);
});

test('disconnect: if the state read back still says connected, the page says so (it never claims it worked)', async () => {
  const app = fakeApp({ accounts: { youtube: { status: 'connected', account_name: 'Ch', clientConfigured: true }, instagram: {}, facebook: {}, mode: 'auto' } });
  app.s.rules['POST /api/accounts/youtube/disconnect'] = { answer: { ok: true } }; // the app says fine but nothing changed
  const { ctl } = await open(app);
  ctl.askDisconnect('youtube');
  await ctl.confirm();
  assert.equal(ctl.state().accounts.data.youtube.status, 'connected');
  assert.equal(ctl.state().message.kind, 'notDisconnected');
  assert.equal(ctl.state().message.tone, 'info');
});

test('an error of a change is told by its code: laptop, stale page, offline, other; the app\'s own words never show; the state is read again', async () => {
  for (const [code, kind, status] of [['laptop_only', 'laptop', 403], ['csrf', 'stale', 403], ['bad_origin', 'stale', 403], ['offline', 'offline', 0], ['timeout', 'offline', 0], ['conflict', 'other', 409], ['something_new', 'other', 500]]) {
    const app = fakeApp({ accounts: { youtube: { status: 'connected', account_name: 'Ch', clientConfigured: true }, instagram: {}, facebook: {}, mode: 'auto' } });
    app.s.rules['POST /api/accounts/youtube/disconnect'] = { throw: refusal(code, status) };
    const { ctl, seen } = await open(app);
    ctl.askDisconnect('youtube');
    await ctl.confirm();
    const m = ctl.state().message;
    assert.equal(m.kind, kind, code);
    assert.equal(m.text, S.errors[kind], code);
    assert.equal(m.reload, kind === 'stale', code);
    assert.equal(m.retry, kind === 'offline' || kind === 'other', code);
    assert.equal(ctl.state().accounts.data.youtube.status, 'connected', 'the real state');
    assert.equal(seen.phone, kind === 'laptop' ? 1 : 0, code);
    assert.doesNotMatch(everything(ctl), new RegExp(RAW), code);
    assert.equal(app.reads().filter((p) => p === '/api/accounts').length, 2, `${code}: read again`);
  }
});

test('a change whose state cannot be read afterwards says so: it may have gone through', async () => {
  const app = fakeApp({ accounts: { youtube: { status: 'connected', account_name: 'Ch', clientConfigured: true }, instagram: {}, facebook: {}, mode: 'auto' } });
  const { ctl } = await open(app);
  ctl.askDisconnect('youtube');
  app.s.rules['GET /api/accounts'] = { throw: refusal('offline', 0) };
  await ctl.confirm();
  assert.equal(ctl.state().message.kind, 'unread');
  assert.equal(ctl.state().accounts.status, 'failed');
  assert.equal(ctl.state().accounts.data, null, 'nothing is claimed about the account');
});

test('a page whose app says "laptop only" limits itself, and nothing is sent after that', async () => {
  const app = fakeApp({ accounts: { youtube: { status: 'connected', account_name: 'Ch', clientConfigured: true }, instagram: {}, facebook: {}, mode: 'auto' } });
  app.s.rules['POST /api/accounts/youtube/disconnect'] = { throw: refusal('laptop_only') };
  const { ctl, seen, phoneNow } = await open(app);
  ctl.askDisconnect('youtube');
  await ctl.confirm();
  assert.equal(seen.phone, 1);
  assert.equal(phoneNow.value, true);
  const before = app.writes().length;
  ctl.askDisconnect('youtube');
  await ctl.confirm();
  await ctl.fbToggle();
  await ctl.pair();
  assert.equal(app.writes().length, before);
});

test('one request at a time: while a change runs, every other control does nothing', async () => {
  let release;
  const app = fakeApp({ accounts: { youtube: { status: 'connected', account_name: 'Ch', clientConfigured: true }, instagram: {}, facebook: {}, mode: 'auto' } });
  app.s.rules['POST /api/accounts/youtube/disconnect'] = { hold: new Promise((r) => { release = r; }) };
  const { ctl } = await open(app);
  ctl.askDisconnect('youtube');
  const running = ctl.confirm();
  assert.equal(ctl.state().busy, 'disconnect:youtube');
  await ctl.fbToggle();
  await ctl.pair();
  await ctl.tgPair();
  await ctl.serve(false);
  ctl.openToken('facebook');
  ctl.askDisconnect('youtube');
  assert.equal(app.writes().length, 1);
  assert.equal(ctl.state().token, null);
  release();
  await running;
  assert.equal(ctl.state().busy, null);
});

// ---------- pasting a token ----------
const pagesApp = (pages = []) => fakeApp({ accounts: { youtube: { status: 'disconnected', clientConfigured: true }, instagram: { status: 'disconnected', appConfigured: true, signInPossible: false }, facebook: { status: 'disconnected', appConfigured: true }, mode: 'auto' }, pages });

test('a token: the form opens with no value; a wrong value sends nothing and the sentence never repeats it', async () => {
  const app = pagesApp();
  const { ctl } = await open(app);
  ctl.openToken('instagram');
  assert.deepEqual(ctl.state().token, { platform: 'instagram', pages: null });
  for (const [bad, kind] of [['', 'tokenEmpty'], ['   ', 'tokenEmpty'], [null, 'tokenEmpty'], [`a${FAKE_TOKEN}\nb`, 'tokenOneLine'], [`${FAKE_TOKEN}${'x'.repeat(5000)}`, 'tokenTooLong']]) {
    await ctl.submitToken(bad, null);
    assert.equal(ctl.state().message.kind, kind);
    assert.equal(ctl.state().message.scope, 'token:instagram');
    assert.doesNotMatch(everything(ctl), /fake-token|xxxx/);
  }
  assert.deepEqual(app.writes(), []);
  ctl.closeToken();
  assert.equal(ctl.state().token, null);
});

test('a token is sent ONCE in the body of one request, the account is read again, the form closes, and the value is in no state, message or error', async () => {
  const app = pagesApp();
  const { ctl } = await open(app);
  ctl.openToken('instagram');
  const first = ctl.submitToken(`  ${FAKE_TOKEN}  `, null);
  const second = ctl.submitToken(FAKE_TOKEN, null);
  assert.doesNotMatch(everything(ctl), /fake-token/, 'not while it runs');
  await Promise.all([first, second]);
  assert.deepEqual(app.writes(), [['POST', '/api/accounts/instagram/token', { token: FAKE_TOKEN }]]);
  assert.equal(ctl.state().accounts.data.instagram.status, 'connected');
  assert.equal(ctl.state().token, null, 'the form is closed');
  assert.deepEqual([ctl.state().message.kind, ctl.state().message.text], ['connected', 'Instagram Reels is connected.']);
  assert.doesNotMatch(everything(ctl), /fake-token/);
});

test('a token that is refused: a plain sentence from the code, the form stays, nothing of the app\'s words or the token shows', async () => {
  const app = pagesApp();
  const { ctl } = await open(app);
  ctl.openToken('facebook');
  await ctl.submitToken('some-other-fake-value', null); // the stand-in refuses it with a message that holds the sentinel and the real fake token
  assert.equal(ctl.state().message.kind, 'tokenRejected');
  assert.equal(ctl.state().message.text, S.errors.tokenRejected);
  assert.equal(ctl.state().message.scope, 'token:facebook');
  assert.notEqual(ctl.state().token, null);
  assert.doesNotMatch(everything(ctl), new RegExp(`${RAW}|some-other-fake|fake-token`));
  assert.equal(ctl.state().accounts.data.facebook.status, 'off');
  app.s.rules['POST /api/accounts/facebook/token'] = { throw: refusal('offline', 0) };
  await ctl.submitToken(FAKE_TOKEN, null);
  assert.equal(ctl.state().message.kind, 'offline');
  assert.doesNotMatch(everything(ctl), /fake-token|RAW-WORDS/);
});

test('Facebook with several Pages: the names come back, the token is not kept, and sending again needs a Page from that list', async () => {
  const app = pagesApp([{ id: '111', name: 'First Page', canPost: true }, { id: '222', name: 'Second Page', canPost: false }]);
  const { ctl } = await open(app);
  ctl.openToken('facebook');
  await ctl.submitToken(FAKE_TOKEN, null);
  assert.deepEqual(ctl.state().token, { platform: 'facebook', pages: [{ id: '111', name: 'First Page', canPost: true }, { id: '222', name: 'Second Page', canPost: false }] });
  assert.equal(ctl.state().message.kind, 'choosePage');
  assert.equal(ctl.state().message.tone, 'info');
  assert.doesNotMatch(everything(ctl), /fake-token/);
  await ctl.submitToken(FAKE_TOKEN, '');
  assert.equal(ctl.state().message.kind, 'pageNotChosen');
  await ctl.submitToken(FAKE_TOKEN, '999');
  assert.equal(ctl.state().message.kind, 'pageNotChosen', 'a Page the app did not list is never sent');
  assert.equal(app.writes().length, 1);
  await ctl.submitToken(FAKE_TOKEN, '111');
  assert.deepEqual(app.writes()[1], ['POST', '/api/accounts/facebook/token', { token: FAKE_TOKEN, pageId: '111' }]);
  assert.equal(ctl.state().accounts.data.facebook.status, 'connected');
  assert.equal(ctl.state().token, null);
  assert.doesNotMatch(everything(ctl), /fake-token/);
});

test('a token form opens only where a token can be pasted and is allowed (YouTube has none; Facebook needs its app keys)', async () => {
  const app = fakeApp({ accounts: { youtube: { status: 'disconnected', clientConfigured: true }, instagram: { status: 'disconnected' }, facebook: { status: 'disconnected', appConfigured: false }, mode: 'auto' } });
  const { ctl } = await open(app);
  ctl.openToken('youtube');
  ctl.openToken('facebook');
  ctl.openToken('__proto__');
  assert.equal(ctl.state().token, null);
  ctl.openToken('instagram');
  assert.equal(ctl.state().token.platform, 'instagram');
});

test('Try Trial Reel again: one request, the state is read again, and it is only for a connected account that is blocked', async () => {
  const app = fakeApp({ accounts: { youtube: {}, instagram: { status: 'connected', account_name: 'me', details: { trialReelIneligible: true } }, facebook: {}, mode: 'auto' } });
  const { ctl } = await open(app);
  await Promise.all([ctl.resetTrial(), ctl.resetTrial()]);
  assert.deepEqual(app.writes(), [['POST', '/api/accounts/instagram/reset-trial-ineligible', undefined]]);
  assert.equal(ctl.state().accounts.data.instagram.trialIneligible, false);
  assert.equal(ctl.state().message.kind, 'trialReset');
  await ctl.resetTrial();
  assert.equal(app.writes().length, 1, 'nothing to reset any more');
});

// ---------- the Facebook switch ----------
test('Facebook off: Turn off reads what will not go out, opens a confirm and sends nothing; Confirm sends { on: false, confirmed: true } once and reads the switch again', async () => {
  const app = fakeApp();
  const { ctl } = await open(app);
  await ctl.fbToggle();
  assert.equal(ctl.state().confirm.kind, 'fb-off');
  assert.deepEqual(ctl.state().confirm.lines.summary, ['2 approved Facebook posts and 0 Facebook versions']);
  assert.deepEqual(app.writes(), []);
  assert.equal(app.reads().includes('/api/settings/facebook-switch/preflight'), true);
  ctl.cancel();
  assert.deepEqual([ctl.state().confirm, app.writes().length], [null, 0]);
  await ctl.fbToggle();
  await Promise.all([ctl.confirm(), ctl.confirm()]);
  assert.deepEqual(app.writes(), [['POST', '/api/settings/facebook-switch', { on: false, confirmed: true }]]);
  assert.equal(ctl.state().fb.data.on, false);
  assert.deepEqual([ctl.state().message.kind, ctl.state().message.text], ['fbOff', S.fb.saidOff]);
  assert.doesNotMatch(everything(ctl), new RegExp(RAW), 'the app\'s own sentence about it is not used');
});

test('Facebook on: Turn on is one request { on: true } and the switch is read again; the sentence comes from what is read back', async () => {
  const app = fakeApp();
  app.s.fb.on = false;
  const { ctl } = await open(app);
  await ctl.fbToggle();
  assert.deepEqual(app.writes(), [['POST', '/api/settings/facebook-switch', { on: true }]]);
  assert.deepEqual([ctl.state().fb.data.on, ctl.state().message.kind], [true, 'fbOn']);
  app.s.rules['POST /api/settings/facebook-switch'] = { answer: { on: true } }; // the app says fine, but nothing changes
  await ctl.fbToggle();
  await ctl.confirm();
  assert.equal(ctl.state().fb.data.on, true);
  assert.equal(ctl.state().message.kind, 'fbDiffers');
});

test('Facebook off: a preflight that cannot be read or understood opens no confirm and sends nothing; an unknown switch does nothing', async () => {
  for (const rule of [{ throw: refusal('offline', 0) }, { answer: { posts: 'many' } }, { answer: null }]) {
    const app = fakeApp({ rules: { 'GET /api/settings/facebook-switch/preflight': rule } });
    const { ctl } = await open(app);
    await ctl.fbToggle();
    assert.equal(ctl.state().confirm, null);
    assert.equal(ctl.state().message.kind, 'preflightFailed');
    assert.deepEqual(app.writes(), []);
  }
  const app = fakeApp({ rules: { 'GET /api/settings/facebook-switch': { answer: { on: 'maybe' } } } });
  const { ctl } = await open(app);
  await ctl.fbToggle();
  await ctl.confirm();
  assert.deepEqual(app.writes(), []);
  assert.equal(app.reads().includes('/api/settings/facebook-switch/preflight'), false);
});

test('Check if Facebook is worth turning on only reads: the sentence is made from the numbers, and it never flips the switch', async () => {
  const app = fakeApp();
  const { ctl } = await open(app);
  await ctl.checkFb();
  assert.equal(ctl.state().eligibility, 'Median views of the last 10 Facebook posts: 4. Eligible.');
  assert.deepEqual(app.writes(), []);
  assert.doesNotMatch(everything(ctl), new RegExp(RAW));
  app.s.rules['GET /api/settings/facebook-switch/eligibility'] = { throw: refusal('offline', 0) };
  await ctl.checkFb();
  assert.equal(ctl.state().eligibility, null);
  assert.equal(ctl.state().message.kind, 'offline');
});

// ---------- phone access and pairing ----------
test('phone access: Turn on needs Tailscale and HTTPS first (nothing is sent without them); then one request and the state is read again', async () => {
  const app = fakeApp();
  app.s.phone.serving = false;
  app.s.phone.tailscale.running = false;
  const { ctl } = await open(app);
  await ctl.serve(true);
  assert.deepEqual(app.writes(), []);
  assert.equal(ctl.state().message.kind, 'needTailscale');
  app.s.phone.tailscale.running = true;
  await ctl.load();
  await Promise.all([ctl.serve(true), ctl.serve(true)]);
  assert.deepEqual(app.writes(), [['POST', '/api/phone/serve', { on: true }]]);
  assert.equal(ctl.state().phone.data.serving, true);
  assert.equal(ctl.state().message.kind, 'serveOn');
  await ctl.serve(false);
  assert.deepEqual(app.writes()[1], ['POST', '/api/phone/serve', { on: false }]);
  assert.equal(ctl.state().message.kind, 'serveOff');
  await ctl.serve('yes');
  assert.equal(app.writes().length, 2);
});

test('a pairing code: one request per press; the code is shown from that answer only; it goes when the app no longer lists it; no timer makes another', async () => {
  const app = fakeApp();
  const { ctl } = await open(app);
  await Promise.all([ctl.pair(), ctl.pair()]);
  assert.deepEqual(app.writes(), [['POST', '/api/phone/pairing', undefined]]);
  assert.deepEqual(ctl.state().pairing, { code: 'ABCD-EFGH', expiresAt: '2026-12-22T10:05:00.000Z', url: 'https://pc.example.test/pair' });
  assert.equal(ctl.state().message.kind, 'codeMade');
  await flush();
  assert.equal(app.writes().length, 1, 'nothing made another code by itself');
  app.s.phone.pairing = null; // the phone used it, or it ended
  await ctl.load();
  assert.equal(ctl.state().pairing, null);
  assert.equal(ctl.state().message.kind, 'codeGone');
  await ctl.pair();
  assert.notEqual(ctl.state().pairing, null);
  ctl.hideCode();
  assert.equal(ctl.state().pairing, null);
});

test('a pairing answer that cannot be used shows no code; a pairing needs phone access to be on', async () => {
  const app = fakeApp({ rules: { 'POST /api/phone/pairing': { answer: { code: '<b>', expiresAt: 'soon', url: 'http://x' } } } });
  const { ctl } = await open(app);
  await ctl.pair();
  assert.equal(ctl.state().pairing, null);
  assert.equal(ctl.state().message.kind, 'badPairing');
  const off = fakeApp();
  off.s.phone.serving = false;
  const other = await open(off);
  await other.ctl.pair();
  assert.deepEqual(off.writes(), []);
});

test('removing a paired phone: the confirm names it and sends nothing; Confirm sends one DELETE, then reads the list again', async () => {
  const app = fakeApp();
  const { ctl } = await open(app);
  ctl.askRemove('ph_0123456789ab');
  assert.deepEqual(ctl.state().confirm, { kind: 'remove', id: 'ph_0123456789ab', name: 'Pixel' });
  assert.deepEqual(app.writes(), []);
  ctl.cancel();
  ctl.askRemove('ph_0123456789ab');
  await Promise.all([ctl.confirm(), ctl.confirm()]);
  assert.deepEqual(app.writes(), [['DELETE', '/api/phone/devices/ph_0123456789ab', undefined]]);
  assert.deepEqual(ctl.state().phone.data.devices, []);
  assert.equal(ctl.state().message.kind, 'removed');
  for (const odd of ['ph_ffffffffffff', '../x', '__proto__', '', null, 4]) ctl.askRemove(odd);
  assert.equal(ctl.state().confirm, null, 'only a phone the app listed can be removed');
});

test('a phone the app still lists after the removal is reported as still there', async () => {
  const app = fakeApp({ rules: { 'DELETE /api/phone/devices/ph_0123456789ab': { answer: { devices: [] } } } });
  const { ctl } = await open(app);
  ctl.askRemove('ph_0123456789ab');
  await ctl.confirm();
  assert.equal(ctl.state().message.kind, 'stillThere');
});

// ---------- Telegram ----------
test('Telegram: Pair needs the bot token to be saved; it sends one request and shows the code the app lists; Test and Unpair need a pairing', async () => {
  const app = fakeApp();
  const { ctl } = await open(app);
  await Promise.all([ctl.tgPair(), ctl.tgPair()]);
  assert.deepEqual(app.writes(), [['POST', '/api/telegram/pair', undefined]]);
  assert.equal(ctl.state().telegram.data.pairingCode, '123456');
  assert.equal(ctl.state().message.kind, 'tgPair');
  await ctl.tgTest();
  ctl.askUnpair();
  await ctl.confirm();
  assert.equal(app.writes().length, 1, 'not paired yet: no test and no unpair');
  assert.equal(ctl.state().confirm, null, 'and no question about it');
  app.s.telegram.paired = true;
  app.s.telegram.chatHint = '…1234';
  await ctl.load();
  await ctl.tgTest();
  assert.deepEqual(app.writes()[1], ['POST', '/api/telegram/test', undefined]);
  assert.equal(ctl.state().message.kind, 'tgTest');
  ctl.askUnpair();
  assert.deepEqual({ ...ctl.state().confirm }, { kind: 'tg-unpair' }, 'item 12: Unpair asks first');
  assert.equal(app.writes().length, 2, 'and sends nothing until it is confirmed');
  await Promise.all([ctl.confirm(), ctl.confirm()]);
  assert.deepEqual(app.writes()[2], ['POST', '/api/telegram/unpair', undefined]);
  assert.equal(app.writes().length, 3, 'a double press of Confirm sends one request');
  assert.equal(ctl.state().telegram.data.paired, false);
  assert.equal(ctl.state().message.kind, 'tgUnpair');
  const noToken = fakeApp();
  noToken.s.telegram.tokenConfigured = false;
  const other = await open(noToken);
  await other.ctl.tgPair();
  assert.deepEqual(noToken.writes(), []);
  assert.equal(other.ctl.state().message.kind, 'tgNeedToken');
});

test('Telegram: a refusal says to check the bot token (from the code), never the app\'s own text', async () => {
  const app = fakeApp({ rules: { 'POST /api/telegram/pair': { throw: refusal('conflict', 409) } } });
  const { ctl } = await open(app);
  await ctl.tgPair();
  assert.equal(ctl.state().message.kind, 'tgFailed');
  assert.equal(ctl.state().message.text, S.telegram.failed);
  assert.doesNotMatch(everything(ctl), new RegExp(RAW));
});

test('the page left while a request runs: the late answer draws nothing and starts nothing', async () => {
  let release;
  const app = fakeApp({ accounts: { youtube: { status: 'connected', account_name: 'Ch', clientConfigured: true }, instagram: {}, facebook: {}, mode: 'auto' } });
  app.s.rules['POST /api/accounts/youtube/disconnect'] = { hold: new Promise((r) => { release = r; }) };
  const { ctl } = await open(app);
  const seen = [];
  ctl.subscribe((s) => seen.push(s));
  ctl.askDisconnect('youtube');
  const running = ctl.confirm();
  const callsBefore = app.calls.length;
  ctl.destroy();
  const count = seen.length;
  release();
  await running;
  assert.equal(seen.length, count, 'nothing was drawn after leaving');
  assert.equal(app.calls.length, callsBefore, 'and nothing was read after leaving');
});

test('the body of a token request is wiped when the request ends: whoever still holds that object sees no token', async () => {
  const app = fakeApp();
  let held = null;
  const request = async (method, path, body) => { if (path.endsWith('/token')) held = body; return app.request(method, path, body); };
  const ctl = createAccountsController({ request, phone: () => false, now: () => NOW });
  await ctl.load();
  ctl.openToken('instagram');
  await ctl.submitToken(FAKE_TOKEN);
  assert.ok(held, 'the request was made');
  assert.equal(held.token, null);
  assert.equal(JSON.stringify(ctl.state()).includes(FAKE_TOKEN), false);
});

// ---------- fix round (review of C1) ----------
test('item 7: the token is wiped from the request body on every failure path, whoever still holds that object', { timeout: 10000 }, async () => {
  const pages = [{ id: '111', name: 'First Page', canPost: true }, { id: '222', name: 'Second Page', canPost: false }];
  for (const [code, status, extra] of [['offline', 0, {}], ['invalid', 400, {}], ['laptop_only', 403, {}], ['csrf', 403, {}], ['choose_page', 409, { details: { pages } }]]) {
    const app = fakeApp();
    let held = null;
    const request = (method, path, body) => {
      if (path.endsWith('/token')) { held = body; throw refusal(code, status, extra); }
      return app.request(method, path, body);
    };
    const ctl = createAccountsController({ request, phone: () => false, now: () => NOW });
    await ctl.load();
    ctl.openToken('instagram');
    await ctl.submitToken(FAKE_TOKEN);
    assert.ok(held, `${code}: the request was made`);
    assert.equal(held.token, null, `${code}: the token is gone from the body`);
    assert.equal(JSON.stringify(ctl.state()).includes(FAKE_TOKEN), false, code);
  }
});

test('item 4: two reads in a row — the first answers AFTER the second and is dropped (the newest read of a part wins)', { timeout: 10000 }, async () => {
  const app = fakeApp({ accounts: { youtube: { status: 'connected', account_name: 'Ch', clientConfigured: true }, instagram: {}, facebook: {}, mode: 'auto' } });
  const releases = [];
  let n = 0;
  const request = async (method, path, body) => {
    const answer = await app.request(method, path, body); // made now: it is the state as it is NOW
    if (method === 'GET' && path === '/api/accounts' && (n += 1) >= 2) await new Promise((r) => { releases.push(r); });
    return answer;
  };
  const ctl = createAccountsController({ request, phone: () => false, now: () => NOW, timeZone: 'UTC' });
  await ctl.load(); // read 1: connected
  const first = ctl.load(); // read 2 (held): its answer says connected
  await tick();
  app.s.accounts.youtube = { status: 'disconnected', clientConfigured: true };
  const second = ctl.load(); // read 3 (held): its answer says not connected
  await tick();
  releases[1](); // the newer one lands first
  await second;
  assert.equal(ctl.state().accounts.data.youtube.status, 'off');
  releases[0](); // the older, slower one lands later: it is dropped
  await first;
  assert.equal(ctl.state().accounts.data.youtube.status, 'off', 'the old answer (connected) did not come back');
});

test('item 4: the page left while the sign-in request runs: the tab is closed, never sent to the address, and nothing is read afterwards', { timeout: 10000 }, async () => {
  let release;
  const app = fakeApp({ rules: { 'POST /api/accounts/youtube/connect': { hold: new Promise((r) => { release = r; }) } } });
  const { ctl } = await open(app);
  const tab = makeTab();
  const running = ctl.connect('youtube', tab);
  await tick();
  assert.equal(ctl.state().busy, 'connect:youtube');
  const readsBefore = app.reads().length;
  ctl.destroy();
  release();
  await running;
  assert.deepEqual(tab.opened, [], 'a page that was left never sends the tab to the sign-in address');
  assert.equal(tab.closed, 1, 'the blank tab is closed again');
  assert.equal(app.reads().length, readsBefore, 'and the state was not read for a page that is gone');
});

test('item 4: "laptop only" from the app to the phone-access or Telegram read limits the page to a phone\'s rights; the same answer to the accounts read does not', { timeout: 10000 }, async () => {
  for (const [path, want] of [['GET /api/phone', 1], ['GET /api/telegram', 1], ['GET /api/accounts', 0], ['GET /api/settings/facebook-switch', 0]]) {
    const app = fakeApp({ rules: { [path]: { throw: refusal('laptop_only') } } });
    const { seen, phoneNow } = await open(app);
    assert.equal(seen.phone, want, path);
    assert.equal(phoneNow.value, want === 1, path);
  }
  const both = fakeApp({ rules: { 'GET /api/phone': { throw: refusal('laptop_only') }, 'GET /api/telegram': { throw: refusal('laptop_only') } } });
  const o = await open(both);
  assert.equal(o.ctl.state().phone.status, 'failed');
  assert.equal(o.ctl.state().phone.kind, 'laptop');
  assert.equal(o.ctl.state().accounts.status, 'ready', 'the parts a phone may read are still shown');
});

test('item 9: a change says its sentence from the state ITS OWN re-read returned, even when the group is opened again meanwhile', { timeout: 10000 }, async () => {
  const app = fakeApp({ accounts: { youtube: { status: 'connected', account_name: 'Ch', clientConfigured: true }, instagram: {}, facebook: {}, mode: 'auto' } });
  const releases = [];
  let gets = 0;
  const request = async (method, path, body) => {
    const answer = await app.request(method, path, body);
    if (method === 'GET' && path === '/api/accounts' && (gets += 1) >= 2) await new Promise((r) => { releases.push(r); });
    return answer;
  };
  const ctl = createAccountsController({ request, phone: () => false, now: () => NOW, timeZone: 'UTC' });
  await ctl.load(); // read 1 (not held): connected
  ctl.askDisconnect('youtube');
  const running = ctl.confirm(); // the POST, then its own re-read (read 2, held): it says not connected
  await flush();
  assert.equal(app.writes().length, 1);
  const reopened = ctl.load(); // the group is opened again: read 3 (held) takes over from read 2
  await tick();
  releases[0](); // the change's own re-read lands first; the newer read has not landed yet
  await running;
  assert.equal(ctl.state().message.kind, 'disconnected', 'the sentence follows the state the change read back, not the state from before the write');
  assert.equal(ctl.state().busy, null);
  releases[1]();
  await reopened;
  assert.equal(ctl.state().accounts.data.youtube.status, 'off');
});

test('item 9: a token that was sent says what the account read back shows, also when the group was opened again meanwhile', { timeout: 10000 }, async () => {
  const app = pagesApp();
  const releases = [];
  let gets = 0;
  const request = async (method, path, body) => {
    const answer = await app.request(method, path, body);
    if (method === 'GET' && path === '/api/accounts' && (gets += 1) >= 2) await new Promise((r) => { releases.push(r); });
    return answer;
  };
  const ctl = createAccountsController({ request, phone: () => false, now: () => NOW, timeZone: 'UTC' });
  await ctl.load();
  ctl.openToken('instagram');
  const sending = ctl.submitToken(FAKE_TOKEN, null);
  await flush();
  const reopened = ctl.load();
  await tick();
  releases[0]();
  await sending;
  assert.equal(ctl.state().message.kind, 'connected');
  assert.equal(ctl.state().token, null);
  releases[1]();
  await reopened;
});

test('item 11: a sign-in address opens only when it is the host the app builds for that platform; look-alikes, other platforms and odd schemes are not opened', { timeout: 10000 }, async () => {
  const app = fakeApp();
  const { ctl } = await open(app);
  const igTab = makeTab();
  await ctl.connect('instagram', igTab);
  assert.deepEqual(igTab.opened, [AUTH_IG], 'the Instagram address opens for Instagram');
  for (const bad of [
    'https://accounts.google.com.evil.example/o/oauth2/v2/auth', 'https://evil.example/?u=accounts.google.com', 'https://user@accounts.google.com/o/oauth2/v2/auth',
    'https://accounts.google.com@evil.example/', 'https://accounts.google.com:8443/o/oauth2/v2/auth', 'https://evil.example/', AUTH_IG, 'http://accounts.google.com/o/oauth2/v2/auth',
    'javascript:alert(1)', 'data:text/html,x', '', null, undefined, 'https://a b',
  ]) {
    app.s.rules['POST /api/accounts/youtube/connect'] = { answer: { authUrl: bad } };
    const tab = makeTab();
    await ctl.connect('youtube', tab);
    assert.deepEqual(tab.opened, [], String(bad));
    assert.equal(tab.closed, 1, String(bad));
    assert.equal(ctl.state().message.kind, 'unsafeLink', String(bad));
    assert.equal(ctl.state().message.text, S.errors.unsafeLink);
  }
  app.s.rules['POST /api/accounts/instagram/connect'] = { answer: { authUrl: AUTH } };
  const wrong = makeTab();
  await ctl.connect('instagram', wrong);
  assert.deepEqual(wrong.opened, [], 'a YouTube address is not an Instagram sign-in');
  assert.equal(ctl.state().message.kind, 'unsafeLink');
});

test('item 12: Unpair asks first (Cancel closes it, nothing is sent); Confirm sends one request; a phone is refused; Turn off phone access and Turn on Facebook stay one press', { timeout: 10000 }, async () => {
  const app = fakeApp();
  app.s.telegram.paired = true;
  app.s.telegram.chatHint = '…1234';
  const { ctl } = await open(app);
  ctl.askUnpair();
  assert.deepEqual({ ...ctl.state().confirm }, { kind: 'tg-unpair' });
  ctl.cancel();
  assert.equal(ctl.state().confirm, null);
  assert.deepEqual(app.writes(), []);
  ctl.askUnpair();
  await ctl.confirm();
  assert.deepEqual(app.writes(), [['POST', '/api/telegram/unpair', undefined]]);
  assert.equal(ctl.state().telegram.data.paired, false);
  assert.deepEqual([ctl.state().message.tone, ctl.state().message.kind], ['ok', 'tgUnpair']);
  const gone = fakeApp();
  const phone = await open(gone, { phone: true });
  phone.ctl.askUnpair();
  assert.equal(phone.ctl.state().confirm, null);
  assert.deepEqual(gone.writes(), []);
  const off = fakeApp();
  const o = await open(off);
  await o.ctl.serve(false);
  assert.equal(off.writes().length, 1, 'turning phone access off is still one press (it goes to the safer side)');
});
