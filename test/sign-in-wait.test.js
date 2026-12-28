// The "Sign-in needed" page opens by itself (public/js/sign-in-wait.js): one reload per tab and sign-out, and never with what a link on another site put in the
// address. The real script on a made-up page.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const SCRIPT = fs.readFileSync(new URL('../public/js/sign-in-wait.js', import.meta.url), 'utf8');
const settle = () => new Promise((resolve) => { setImmediate(resolve); });

/** One tab. open(): the page is read (again); look(): its next look; `signed`: is this browser signed in? */
function tab({ storage = new Map() } = {}) {
  const h = { signed: false, reloads: 0, address: '' };
  const location = { pathname: '/', search: '?ui=1', hash: '#/home', reload: () => { h.reloads += 1; } };
  const sessionStorage = { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: (k) => { storage.delete(k); } };
  h.open = async () => {
    const window = { location, history: { replaceState: (_state, _title, url) => { h.address = url; } } };
    if (storage) window.sessionStorage = sessionStorage;
    else Object.defineProperty(window, 'sessionStorage', { get() { throw new Error('SecurityError'); } });
    vm.runInNewContext(SCRIPT, {
      window, document: { visibilityState: 'visible', addEventListener: () => {} }, setInterval: (fn) => { h.next = fn; },
      fetch: async () => ({ ok: h.signed, status: h.signed ? 200 : 401 }),
    });
    await settle();
  };
  h.look = async () => { h.next(); await settle(); };
  return h;
}

test('signed in again: the page opens by itself, without what stood behind the "?"', async () => {
  const h = tab();
  await h.open();
  await h.look();
  assert.equal(h.reloads, 0, 'not signed in yet');
  h.signed = true;
  await h.look();
  assert.deepEqual([h.reloads, h.address], [1, '/#/home']);
});

test('the reload led to the same page again though he is signed in: no second one', async () => {
  const h = tab();
  await h.open();
  h.signed = true;
  await h.look();
  await h.open();
  await h.look();
  await h.look();
  assert.equal(h.reloads, 1);
});

test('the app was started once more in the same tab: it opens by itself again', async () => {
  const h = tab();
  await h.open();
  h.signed = true;
  await h.look();
  h.signed = false; // it opened, and later the app was started again
  await h.open();
  h.signed = true;
  await h.look();
  assert.equal(h.reloads, 2);
});

test('the browser keeps nothing for this page: no reload by itself', async () => {
  const h = tab({ storage: null });
  await h.open();
  h.signed = true;
  await h.look();
  assert.equal(h.reloads, 0);
});
