// The app was started again: every open page is signed out until he opens the app from its icon once (a new key at each start, src/web/session.js). The page says so,
// looks by itself, and goes on: read again when nothing of his is on it, else with the new token, so what he typed can be saved. Made-up page and answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createSignIn, tokenIn, unsavedWatch } from '../public/v5/core/signed-out.js';
import { mountSignedOut, signedOutView } from '../public/v5/ui/signed-out.js';

const OUT = Object.assign(new Error('x'), { status: 401, code: 'unauthenticated' });
const settle = () => new Promise((resolve) => { setImmediate(resolve); });

function open({ unsaved = false, renews = true } = {}) {
  const h = { signed: false, away: null, reloads: 0, renewed: 0, looks: 0, waits: [], painted: [] };
  h.unsaved = unsaved;
  h.renews = renews;
  h.c = createSignIn({
    look: async () => { h.looks += 1; if (!h.signed) throw h.error ?? OUT; },
    renew: async () => { h.renewed += 1; return h.renews; },
    reload: () => { h.reloads += 1; },
    unsaved: () => h.unsaved,
    paint: (kind) => { h.painted.push(kind); },
    timers: { setTimeout: (fn) => { h.waits.push(fn); return h.waits.length; }, clearTimeout: () => {} },
  });
  h.tick = async () => { for (const fn of h.waits.splice(0)) fn(); await settle(); };
  return h;
}

test('a refused request names the new sign-in once; the page looks by itself and is read again when he has opened the app', async () => {
  const h = open();
  h.c.refused(OUT);
  h.c.refused(OUT);
  assert.deepEqual(h.painted, ['restarted']);
  await h.tick();
  assert.deepEqual([h.looks, h.reloads, h.waits.length], [1, 0, 1], 'not yet: it looks again later, one look at a time');
  h.error = new Error('offline');
  await h.tick();
  assert.equal(h.waits.length, 1, 'no answer at all: it goes on looking');
  h.signed = true;
  await h.tick();
  assert.deepEqual([h.reloads, h.renewed, h.waits.length], [1, 1, 0], 'with the new token first: what the page still sends while it closes is taken');
});

test('something of his is not saved: the page stays as it is and gets the new token', async () => {
  const h = open({ unsaved: true });
  h.c.refused(OUT);
  h.signed = true;
  await h.tick();
  assert.deepEqual([h.reloads, h.renewed, h.painted.at(-1)], [0, 1, null]);
  h.signed = false;
  h.c.refused(OUT);
  assert.equal(h.painted.at(-1), 'restarted', 'started again once more: said again');
});

test('no new token: it is still signed out for a save, so the page goes on saying so and looking', async () => {
  const h = open({ unsaved: true, renews: false });
  h.c.refused(OUT);
  h.signed = true;
  await h.tick();
  assert.deepEqual([h.painted.at(-1), h.waits.length, h.reloads], ['restarted', 1, 0]);
});

test('he comes back to the tab: it looks at once', async () => {
  const h = open();
  h.c.seen();
  await settle();
  assert.equal(h.looks, 0, 'signed in: nothing to look for');
  h.c.refused(OUT);
  h.signed = true;
  h.c.seen();
  await settle();
  assert.equal(h.reloads, 1);
});

test('a page opened before the start (a phone stays paired): a refused save fetches the new token, and says nothing', async () => {
  const h = open();
  h.c.refused(Object.assign(new Error('x'), { status: 403, code: 'csrf' }));
  await settle();
  assert.deepEqual([h.renewed, h.reloads, h.painted], [1, 0, []]);
  h.c.refused(Object.assign(new Error('x'), { status: 422, code: 'validation_failed' }));
  assert.deepEqual([h.renewed, h.painted], [1, []], 'any other refusal is not about signing in');
});

test('a phone the app does not know any more is led to pairing; there is no icon on a desktop to open', () => {
  const h = open();
  h.c.refused(Object.assign(new Error('x'), { status: 401, code: 'phone_unpaired' }));
  assert.deepEqual([h.painted, h.waits.length], [['unpaired'], 0]);
  assert.match(String(signedOutView('unpaired')), /<a[^>]*href="\/pair"/);
  assert.doesNotMatch(String(signedOutView('unpaired')), /icon/);
  assert.match(String(signedOutView('restarted')), /Open the app once from its icon on your desktop\. Then this page goes on by itself\./);
  assert.equal(String(signedOutView(null)), '');
});

/** The notice on a made-up page; the app's page is asked for with `fetch`. */
function mounted(t, fetch) {
  const h = { asked: [], reloads: 0, address: null, forgotten: [] };
  t.mock.method(globalThis, 'setTimeout', () => 0); // the next look is not waited for
  t.mock.method(AbortSignal, 'timeout', (ms) => { h.asked.push(ms); return AbortSignal.abort(); });
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible', createElement: () => ({ dataset: {}, setAttribute() {} }) });
  const win = { Event, dispatchEvent: () => true, fetch, sessionStorage: { removeItem: (k) => { h.forgotten.push(k); } }, location: { pathname: '/', search: '?ui=1', hash: '#/home', reload: () => { h.reloads += 1; } }, history: { replaceState: (_state, _title, url) => { h.address = url; } } };
  mountSignedOut({ before: (slot) => { h.slot = slot; } }, { api: async () => ({}), onRefused: (fn) => { h.refused = fn; }, setToken: () => {}, doc, win });
  h.back = async () => { h.refused(OUT); doc.dispatchEvent(new Event('visibilitychange')); await settle(); await settle(); };
  return h;
}

test('the app does not answer when the new token is asked for: it waits 15 seconds, goes on saying so, and asks again', async (t) => {
  const h = mounted(t, async (_url, { signal } = {}) => (signal?.aborted ? Promise.reject(signal.reason) : new Promise(() => {})));
  await h.back();
  assert.deepEqual([h.asked, h.reloads, h.slot.dataset.kind], [[15_000], 0, 'restarted']);
  await h.back();
  assert.equal(h.asked.length, 2);
});

test('the page is read again without what a link put behind the "?" of its address', async (t) => {
  const h = mounted(t, async () => ({ text: async () => '<meta name="csrf-token" content="abc">' }));
  await h.back();
  assert.deepEqual([h.reloads, h.address], [1, '/#/home']);
});

test('the app has opened in this tab: the "Sign-in needed" page may open by itself again', async (t) => {
  const h = mounted(t, async () => ({ text: async () => '' }));
  const mark = /MARK = '([\w-]+)'/.exec(await readFile(new URL('../public/js/sign-in-wait.js', import.meta.url), 'utf8'))[1];
  assert.deepEqual(h.forgotten, [mark]);
});

test('tokenIn reads the token of a fresh page, and nothing from the page that asks for a sign-in', () => {
  assert.equal(tokenIn('<head><meta name="csrf-token" content="abc_1-2"></head>'), 'abc_1-2');
  assert.equal(tokenIn('<h1>Sign-in needed</h1>'), '');
});

test('unsavedWatch: what a page guards itself, and anything he typed or ticked since it was opened, also when the page has drawn it again since', () => {
  const page = (guarded) => {
    const doc = new EventTarget();
    return { doc, unsaved: unsavedWatch({ win: { Event, dispatchEvent: (ev) => { if (guarded) ev.preventDefault(); return !guarded; } }, doc }) };
  };
  assert.equal(page(false).unsaved(), false);
  assert.equal(page(true).unsaved(), true);
  const typed = page(false);
  typed.doc.dispatchEvent(new Event('input'));
  assert.equal(typed.unsaved(), true, 'a reply he wrote can live in the page only');
});

/** A page with fields: type(field, does) is one key in it; the document hears it first, then the screen (does), then the document again. count: what the screen says is not saved. */
function typing() {
  const heard = { first: [], last: [] };
  const doc = { addEventListener: (_name, on, { capture = false } = {}) => heard[capture ? 'first' : 'last'].push(on) };
  const page = { count: 0, unsaved: null, type: (field, does = () => {}) => { const ev = { target: field }; heard.first.forEach((on) => on(ev)); does(); heard.last.forEach((on) => on(ev)); } };
  page.unsaved = unsavedWatch({ win: { Event, dispatchEvent: () => page.count === 0 }, doc });
  return page;
}

test('unsavedWatch: what he typed in a field that its screen watches holds the page back only until it is saved', () => {
  const page = typing();
  const caption = {};
  page.type(caption, () => {}); // a space at the end: nothing to save yet
  page.type(caption, () => { page.count = 1; });
  page.type(caption);
  assert.equal(page.unsaved(), true);
  page.count = 0; // saved
  assert.equal(page.unsaved(), false);
  page.type(caption, () => { page.count = 1; });
  assert.equal(page.unsaved(), true, 'typed again, not saved');
});

test('unsavedWatch: a field that no screen speaks for still holds the page back, also beside one that is saved', () => {
  const page = typing();
  page.type({}, () => { page.count = 1; });
  page.type({}); // while the first one is not saved: nobody can tell whose it is
  page.count = 0;
  assert.equal(page.unsaved(), true);
});

test('unsavedWatch: what he looked for in a search box is no draft', () => {
  const page = typing();
  page.type({ type: 'search' });
  assert.equal(page.unsaved(), false);
});
