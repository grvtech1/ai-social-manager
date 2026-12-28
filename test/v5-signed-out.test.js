// The app was started again: every open page is signed out until he opens the app from its icon once (a new key at each start, src/web/session.js). The page says so,
// looks by itself, and goes on: read again when nothing of his is on it, else with the new token, so what he typed can be saved. Made-up page and answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSignIn, tokenIn, unsavedOn } from '../public/v5/core/signed-out.js';
import { signedOutView } from '../public/v5/ui/signed-out.js';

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
  assert.deepEqual([h.reloads, h.waits.length], [1, 0]);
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

test('tokenIn reads the token of a fresh page, and nothing from the page that asks for a sign-in', () => {
  assert.equal(tokenIn('<head><meta name="csrf-token" content="abc_1-2"></head>'), 'abc_1-2');
  assert.equal(tokenIn('<h1>Sign-in needed</h1>'), '');
});

test('unsavedOn: what a page guards itself, and what he typed or ticked', () => {
  const page = ({ guarded = false, fields = [] } = {}) => ({ win: { Event, dispatchEvent: (ev) => { if (guarded) ev.preventDefault(); return !guarded; } }, doc: { querySelectorAll: () => fields } });
  assert.equal(unsavedOn(page()), false);
  assert.equal(unsavedOn(page({ guarded: true })), true);
  assert.equal(unsavedOn(page({ fields: [{ type: 'text', value: 'a', defaultValue: 'a' }, { type: 'checkbox', checked: true, defaultChecked: true, value: 'on', defaultValue: 'on' }] })), false);
  assert.equal(unsavedOn(page({ fields: [{ type: 'textarea', value: 'typed', defaultValue: '' }] })), true);
  assert.equal(unsavedOn(page({ fields: [{ type: 'checkbox', checked: true, defaultChecked: false }] })), true);
});
