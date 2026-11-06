// R4-V2 wave-2 review L4: the Connect button asked the server for the sign-in address and only then called window.open. A pop-up blocker allows
// a new tab only straight from a click, so the tab could be blocked while the toast still said "Sign-in opened". Now the tab is opened in the
// click itself (about:blank), the address is put into it when the server answers, and a blocked tab is told plainly (and nothing is started).
// Dependency-free: the fake DOM, a stand-in for window.open and for the server, no browser.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { shellDocument, FakeElement } from './v2-fake-dom.mjs';

// The fake DOM builds nodes only; the panels are drawn with innerHTML, so it is kept as plain text here (the browser test draws the real thing).
Object.defineProperty(FakeElement.prototype, 'innerHTML', { set(v) { this.html = String(v); }, get() { return this.html ?? ''; }, configurable: true });

const shell = shellDocument();
globalThis.document = shell.doc;
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const { render } = await import('../public/v2/features/settings/accounts.view.js');
const { STRINGS } = await import('../public/v2/strings/en.js');
const A = STRINGS.settingsA.accounts;

const tick = () => new Promise((r) => setImmediate(r));
const SETTINGS = { settings: { brand: {}, production: {}, ai: {} } };
const SIGN_IN = 'https://accounts.google.com/o/oauth2/auth?x=1';

// A stand-in for the tab window.open returns: a place to put the address, and a way to see it was closed.
function fakeTab() {
  const tab = { opener: 'the settings page', closed: false, location: { href: 'about:blank' }, close() { this.closed = true; } };
  return tab;
}

async function rig({ open, order = [], connect = async () => ({ authUrl: SIGN_IN }) }) {
  const calls = [];
  const ask = async (key) => (String(key).includes('settings') ? SETTINGS : { mode: 'publish_approved' });
  const call = async (method, path) => { calls.push([method, path]); order.push(`${method} ${path}`); return path.endsWith('/connect') ? connect(path) : {}; };
  const page = shell.doc.createElement('div');
  shell.view.append(page);
  const handle = await render(page, [], {}, { laptop: true }, { ask, call, open, mountLegacy: () => ({ destroy() {} }) });
  await tick();
  // the Connect button of the YouTube card, as the real card draws it
  const card = shell.doc.createElement('div');
  card.setAttribute('data-platform', 'youtube');
  const button = shell.doc.createElement('button');
  button.setAttribute('data-action', 'acct-connect');
  card.append(button);
  page.append(card);
  return { handle, calls, click: () => button.click(), said: () => shell.polite.textContent };
}

test('the sign-in tab is opened inside the click, before the server is asked; the address goes into it afterwards', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const tab = fakeTab();
    const opened = [];
    const order = [];
    const r = await rig({ order, open: (...args) => { order.push('open'); opened.push(args); return tab; } });
    r.click();
    // nothing has been awaited yet: this is still the click
    assert.deepEqual(opened, [['about:blank', '_blank']], 'window.open ran synchronously, with a blank page');
    assert.deepEqual(order, ['open', 'POST /api/accounts/youtube/connect'], 'the tab is opened first, then the server is asked');
    await tick();
    assert.deepEqual(r.calls, [['POST', '/api/accounts/youtube/connect']]);
    assert.equal(tab.location.href, SIGN_IN, 'the sign-in address is put into the tab that is already open');
    assert.equal(tab.opener, null, 'the sign-in page gets no handle on the settings page (what noopener does)');
    assert.equal(tab.closed, false);
    mock.timers.tick(100); // done() says its sentence through the polite region after a short pause
    assert.equal(r.said(), A.signInOpened);
    r.handle.destroy();
  } finally {
    mock.timers.reset();
  }
});

test('a blocked tab is told plainly, the toast does not claim a tab opened, and the server is not asked', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    shell.polite.textContent = '';
    shell.alert.textContent = '';
    const r = await rig({ open: () => null });
    r.click();
    await tick();
    mock.timers.tick(100); // announce() writes after a short pause
    assert.deepEqual(r.calls, [], 'no sign-in was started that nobody can finish');
    assert.notEqual(r.said(), A.signInOpened, 'no "sign-in opened" toast');
    assert.equal(shell.alert.textContent, A.signInBlocked, 'the blocked tab is said to a screen reader');
    assert.match(A.signInBlocked, /pop-?ups?/i);
    r.handle.destroy();
  } finally {
    mock.timers.reset();
  }
});

test('if the server cannot start the sign-in, the blank tab is closed and the reason is shown', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    shell.polite.textContent = '';
    shell.alert.textContent = '';
    const tab = fakeTab();
    const r = await rig({ open: () => tab, connect: async () => { throw new Error('Google is not set up yet'); } });
    r.click();
    await tick();
    mock.timers.tick(100);
    assert.equal(tab.closed, true, 'no empty tab is left behind');
    assert.equal(tab.location.href, 'about:blank');
    assert.notEqual(r.said(), A.signInOpened, 'no "sign-in opened" toast');
    assert.match(shell.alert.textContent, /Google is not set up yet/);
    r.handle.destroy();
  } finally {
    mock.timers.reset();
  }
});

test('an address that is not https is never put into the tab, and the tab is closed', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    shell.polite.textContent = '';
    shell.alert.textContent = '';
    const tab = fakeTab();
    const r = await rig({ open: () => tab, connect: async () => ({ authUrl: 'javascript:alert(1)' }) });
    r.click();
    await tick();
    assert.equal(tab.closed, true);
    assert.equal(tab.location.href, 'about:blank');
    r.handle.destroy();
  } finally {
    mock.timers.reset();
  }
});
