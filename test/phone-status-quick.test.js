// GET /api/phone must not wait for a Tailscale that does not answer (5 Dec scorecard, A3: Settings took 8.1 s to
// settle because `tailscale status --json` hung until its 8 s timeout on every open). The route answers with the
// last known state after a short wait and lets the check finish in the background; one check runs at a time.
//
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test test/phone-status-quick.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { createRouter } from '../src/web/http.js';
import { registerPhone } from '../src/web/api-phone.js';

const RUNNING = Object.freeze({ installed: true, running: true, host: 'laptop.tail1.ts.net', httpsReady: true });

/** A world whose Tailscale check answers only when the test releases it. */
function world({ quickMs = 30 } = {}) {
  const waiting = [];
  let checks = 0;
  const phoneHost = {
    host: () => null,
    refresh: () => { checks += 1; return new Promise((resolve) => waiting.push(resolve)); },
  };
  const phoneAccess = { isEnabled: () => true, list: () => [{ id: 'ph_1' }], pairingInfo: () => null };
  const router = createRouter();
  let serving = false; // what `tailscale serve status` would say at this moment
  const serveControl = { set: async (on) => { serving = on; return { ok: true }; } };
  registerPhone(router, { phoneHost, phoneAccess, serveControl, port: 8787, log: { info() {} } },
    { quickMs, serveStatus: async () => ({ serving }) });
  const get = async () => {
    let body = null;
    const res = { writeHead() {}, end: (text) => { body = JSON.parse(text); } };
    const t0 = performance.now();
    await router.match('GET', '/api/phone').handler({}, res, {});
    return { data: body.data, ms: performance.now() - t0 };
  };
  const turnOn = async () => {
    let body = null;
    const res = { writeHead() {}, end: (text) => { body = JSON.parse(text); } };
    await router.match('POST', '/api/phone/serve').handler(Readable.from([Buffer.from('{"on":true}')]), res, {});
    return body.data;
  };
  const answer = (tailscale, at = 0) => waiting.splice(at, 1)[0]({ host: tailscale.running ? tailscale.host : null, tailscale });
  const setServing = (on) => { serving = on; };
  return { get, turnOn, answer, setServing, checks: () => checks, pending: () => waiting.length };
}

test('a Tailscale that does not answer: the route answers after the short wait, not after the check', async () => {
  const w = world({ quickMs: 30 });
  const r = await w.get();
  assert.ok(r.ms < 1000, `answered in ${Math.round(r.ms)} ms`);
  assert.deepEqual(r.data.tailscale, { installed: true, running: false, httpsReady: false, name: null }, 'slow means installed but not answering');
  assert.equal(r.data.serving, false);
  assert.equal(r.data.url, null);
  assert.equal(r.data.enabled, true, 'the switch and the paired phones are live values, not waited for');
  assert.equal(r.data.devices.length, 1);
});

test('one check at a time: opening the page again while a check hangs starts no second one', async () => {
  const w = world({ quickMs: 20 });
  await w.get();
  await w.get();
  assert.equal(w.checks(), 1);
});

test('when the check does finish, the next answer has its result; a later slow check falls back to it', async () => {
  const w = world({ quickMs: 20 });
  w.setServing(true);
  await w.get();                       // check 1 hangs
  w.answer(RUNNING);                   // ...and finishes in the background
  await new Promise((r) => setTimeout(r, 5));
  const second = w.get();              // check 2 starts and hangs
  const r2 = await second;
  assert.equal(w.checks(), 2);
  assert.equal(r2.data.tailscale.running, true, 'the last known state');
  assert.equal(r2.data.url, 'https://laptop.tail1.ts.net');
  assert.equal(r2.data.serving, true);
});

test('a Tailscale that answers quickly: the fresh state is returned', async () => {
  const w = world({ quickMs: 500 });
  w.setServing(true);
  const p = w.get();
  w.answer(RUNNING);
  const r = await p;
  assert.ok(r.ms < 400, 'did not wait for the timer');
  assert.equal(r.data.tailscale.running, true);
  assert.equal(r.data.serving, true);
});

test('a slow page check that started before a change never overwrites the state read after it', async () => {
  const w = world({ quickMs: 20 });
  await w.get();                       // page check (1) hangs: it will read "not serving"
  const on = w.turnOn();               // the switch: its own checks (2: before the change, 3: after it)
  await new Promise((r) => setTimeout(r, 5));
  w.answer(RUNNING, 1);                // check 2 answers -> the forwarding is turned on
  await new Promise((r) => setTimeout(r, 5));
  w.answer(RUNNING, 1);                // check 3 answers -> reads "serving"
  assert.equal((await on).serving, true);
  w.setServing(false);                 // what the old page check would have seen...
  w.answer(RUNNING, 0);                // ...and it finishes last
  await new Promise((r) => setTimeout(r, 5));
  w.setServing(true);
  const next = await w.get();          // a new page check hangs -> the last known state is shown
  assert.equal(next.data.serving, true, 'the newer state is kept');
});
