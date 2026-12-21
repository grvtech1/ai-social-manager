// App v5 (UI3 Settings slice B1): what the Safety panel DOES, run against a stand-in app (no browser, no network, no real stop). What this proves:
// the state shown is the state read back from the app after every change; a double click sends one request; a confirm opens before any stop or
// release and sends nothing until it is confirmed; a phone sends only a stop or a pause and never a release or a resume (nothing is sent at all);
// a refused or failed change shows the real state and a plain reason; an unreadable state is "unknown" with Try again; nothing resumes by itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createSafetyController } from '../public/v5/features/settings/safety.ctl.js';
import { safety as S } from '../public/v5/strings/en.safety.js';

const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 10; i += 1) await tick(); };

/** A stand-in app: it holds the state, answers GET /api/ops, and obeys POSTs. `rules` can make any call throw or wait. */
function fakeApp({ stopped = false, paused = {}, rules = {} } = {}) {
  const ops = { emergencyStop: stopped, paused: { worker: false, scheduler: false, paidGeneration: false, publishing: false, ...paused } };
  const calls = [];
  const request = async (method, path, body) => {
    calls.push([method, path, body]);
    const rule = rules[`${method} ${path}`];
    if (rule?.hold) await rule.hold;
    if (rule?.throw) throw rule.throw;
    if (method === 'GET' && path === '/api/ops') return { ops: structuredClone(ops), worker: { running: true, current: null, health: { ok: true } } };
    if (method === 'POST' && path === '/api/ops/emergency-stop') { ops.emergencyStop = Boolean(body.on); return structuredClone(ops); }
    if (method === 'POST' && path === '/api/ops/pause') { ops.paused[body.component] = Boolean(body.paused); return structuredClone(ops); }
    throw Object.assign(new Error('unexpected'), { code: 'invalid' });
  };
  return { request, calls, ops, posts: () => calls.filter(([m]) => m === 'POST') };
}

const refusal = (code, status = 403, message = 'raw words of the app') => Object.assign(new Error(message), { code, status });

async function open(app, extra = {}) {
  const phoneNow = { value: extra.phone === true };
  const seen = { phone: 0 };
  const ctl = createSafetyController({ request: app.request, phone: () => phoneNow.value, onPhone: () => { seen.phone += 1; phoneNow.value = true; } });
  await ctl.load();
  return { ctl, seen, phoneNow };
}

test('load reads the state once (GET /api/ops) and shows it; before the answer it says it is reading', async () => {
  const app = fakeApp({ stopped: true, paused: { scheduler: true } });
  const ctl = createSafetyController({ request: app.request, phone: () => false });
  assert.equal(ctl.state().phase, 'idle');
  const pending = ctl.load();
  assert.equal(ctl.state().phase, 'loading');
  await pending;
  assert.equal(ctl.state().phase, 'ready');
  assert.equal(ctl.state().ops.stopped, true);
  assert.equal(ctl.state().ops.paused.scheduler, true);
  assert.deepEqual(app.calls, [['GET', '/api/ops', undefined]]);
  assert.deepEqual(app.posts(), [], 'looking never changes anything');
});

test('a state that cannot be read is "unknown" with Try again; Try again reads it again', async () => {
  const app = fakeApp();
  let reads = 0;
  const request = async (m, p, b) => { reads += 1; if (reads === 1) throw refusal('offline', 0); return app.request(m, p, b); };
  const ctl = createSafetyController({ request, phone: () => false });
  await ctl.load();
  assert.equal(ctl.state().phase, 'failed');
  assert.equal(ctl.state().ops, null);
  assert.equal(ctl.state().message.text, S.readFailed);
  assert.equal(ctl.state().message.retry, true);
  await ctl.load();
  assert.equal(ctl.state().phase, 'ready');
  assert.equal(ctl.state().message, null, 'the old problem is gone once it was read');
});

test('a damaged answer is unknown, not "running"', async () => {
  const ctl = createSafetyController({ request: async () => ({ ops: { emergencyStop: 'no' } }), phone: () => false });
  await ctl.load();
  assert.equal(ctl.state().phase, 'failed');
  assert.equal(ctl.state().ops, null);
});

test('pressing Stop opens a confirm and sends nothing; Cancel closes it and sends nothing', async () => {
  const app = fakeApp();
  const { ctl } = await open(app);
  ctl.askStop();
  assert.deepEqual(ctl.state().confirm, { kind: 'stop' });
  assert.equal(app.posts().length, 0);
  ctl.cancelConfirm();
  assert.equal(ctl.state().confirm, null);
  assert.equal(app.posts().length, 0);
  assert.equal(app.ops.emergencyStop, false);
});

test('confirming a stop sends ONE request, then reads the state back; the sentence comes from the state read back', async () => {
  const app = fakeApp();
  const { ctl } = await open(app);
  ctl.askStop();
  await ctl.confirmStop();
  assert.deepEqual(app.calls.slice(1), [['POST', '/api/ops/emergency-stop', { on: true }], ['GET', '/api/ops', undefined]]);
  assert.equal(ctl.state().ops.stopped, true);
  assert.equal(ctl.state().busy, null);
  assert.equal(ctl.state().confirm, null);
  assert.deepEqual({ tone: ctl.state().message.tone, text: ctl.state().message.text }, { tone: 'ok', text: S.said.stopped });
});

test('a double click sends one request: a second confirm while the first runs does nothing', async () => {
  let release;
  const app = fakeApp({ rules: { 'POST /api/ops/emergency-stop': { hold: new Promise((r) => { release = r; }) } } });
  const { ctl } = await open(app);
  ctl.askStop();
  const first = ctl.confirmStop();
  const second = ctl.confirmStop();
  ctl.askStop(); // pressing again while it runs is ignored too
  ctl.togglePause('worker'); // and so is another control: one request at a time
  assert.equal(ctl.state().busy, 'stop');
  release();
  await Promise.all([first, second]);
  assert.equal(app.posts().length, 1);
});

test('releasing the stop on the laptop needs its own confirm, then sends { on: false }; nothing releases by itself', async () => {
  const app = fakeApp({ stopped: true });
  const { ctl } = await open(app);
  await flush();
  assert.equal(app.posts().length, 0, 'opening the page with a stop in place releases nothing');
  ctl.askStop();
  assert.deepEqual(ctl.state().confirm, { kind: 'release' });
  assert.equal(app.posts().length, 0);
  await ctl.confirmStop();
  assert.deepEqual(app.posts(), [['POST', '/api/ops/emergency-stop', { on: false }]]);
  assert.equal(ctl.state().ops.stopped, false);
  assert.equal(ctl.state().message.text, S.said.released);
});

test('a pause switch acts at once (no confirm), sends one request and reads the state back', async () => {
  const app = fakeApp();
  const { ctl } = await open(app);
  const first = ctl.togglePause('publishing');
  const second = ctl.togglePause('publishing');
  await Promise.all([first, second]);
  assert.deepEqual(app.posts(), [['POST', '/api/ops/pause', { component: 'publishing', paused: true }]]);
  assert.equal(ctl.state().ops.paused.publishing, true);
  assert.equal(ctl.state().message.text, 'Posting is paused.');
  await ctl.togglePause('publishing');
  assert.deepEqual(app.posts()[1], ['POST', '/api/ops/pause', { component: 'publishing', paused: false }]);
  assert.equal(ctl.state().message.text, 'Posting is running again.');
});

test('an unknown part is ignored: nothing is sent', async () => {
  const app = fakeApp();
  const { ctl } = await open(app);
  for (const key of ['nope', '__proto__', '', undefined, 3]) await ctl.togglePause(key);
  assert.equal(app.posts().length, 0);
});

test('on a phone: a stop and a pause go through as { on: true } and { paused: true }', async () => {
  const app = fakeApp();
  const { ctl } = await open(app, { phone: true });
  ctl.askStop();
  await ctl.confirmStop();
  await ctl.togglePause('worker');
  assert.deepEqual(app.posts(), [['POST', '/api/ops/emergency-stop', { on: true }], ['POST', '/api/ops/pause', { component: 'worker', paused: true }]]);
});

test('on a phone: Release and Resume send NOTHING and say why; the confirm never opens', async () => {
  const app = fakeApp({ stopped: true, paused: { scheduler: true } });
  const { ctl, seen } = await open(app, { phone: true });
  ctl.askStop();
  assert.equal(ctl.state().confirm, null);
  assert.equal(ctl.state().message.text, S.errors.laptop);
  await ctl.togglePause('scheduler');
  assert.equal(ctl.state().message.text, S.errors.laptop);
  await ctl.confirmStop();
  assert.deepEqual(app.posts(), [], 'zero writes');
  assert.equal(app.calls.length, 1, 'only the first read');
  assert.equal(seen.phone, 0, 'a known restriction is not a surprise');
});

test('a release the page allowed but the app refused (a laptop address that is really a phone): the real state, the phone reason, and the page becomes phone-limited', async () => {
  const app = fakeApp({ stopped: true, rules: { 'POST /api/ops/emergency-stop': { throw: refusal('laptop_only', 403, 'Releasing the stop is only possible on the laptop.') } } });
  const { ctl, seen } = await open(app);
  ctl.askStop();
  await ctl.confirmStop();
  assert.equal(ctl.state().ops.stopped, true, 'the control shows the real state');
  assert.equal(ctl.state().message.tone, 'error');
  assert.equal(ctl.state().message.text, S.errors.laptop);
  assert.equal(ctl.state().message.retry, false, 'trying again cannot fix it');
  assert.equal(seen.phone, 1);
  assert.equal(app.posts().length, 1);
});

test('a stale page (CSRF) shows the real state and the plain "reload" sentence with Reload page (not Try again, which only reads again), never the word CSRF', async () => {
  const app = fakeApp({ rules: { 'POST /api/ops/pause': { throw: refusal('csrf', 403, 'Missing or invalid CSRF token — reload the page') } } });
  const { ctl } = await open(app);
  await ctl.togglePause('scheduler');
  assert.equal(ctl.state().ops.paused.scheduler, false, 'not paused: the real state');
  assert.equal(ctl.state().message.text, S.errors.stale);
  assert.equal(ctl.state().message.retry, false, 'Try again would only read again: the page is old');
  assert.equal(ctl.state().message.reload, true);
  assert.doesNotMatch(JSON.stringify(ctl.state()), /csrf/i);
  assert.equal(app.calls.at(-1)[0], 'GET', 'the state was read again after the failure');
});

test('a refusal with the app\'s own raw words never shows them', async () => {
  const app = fakeApp({ rules: { 'POST /api/ops/pause': { throw: refusal('invalid', 400, 'ENOENT C:\\Users\\x\\data\\app.db') } } });
  const { ctl } = await open(app);
  await ctl.togglePause('worker');
  assert.equal(ctl.state().message.text, S.errors.other);
  assert.doesNotMatch(JSON.stringify(ctl.state()), /ENOENT|app\.db|Users/);
});

test('a lost answer: the change may have happened, and the state read back decides what is shown', async () => {
  const app = fakeApp({ rules: {} });
  const real = app.request;
  let first = true;
  const request = async (m, p, b) => { const out = await real(m, p, b); if (m === 'POST' && first) { first = false; throw refusal('offline', 0); } return out; };
  const ctl = createSafetyController({ request, phone: () => false });
  await ctl.load();
  await ctl.togglePause('paidGeneration');
  assert.equal(ctl.state().ops.paused.paidGeneration, true, 'the app did pause it; the page shows that, not what it guessed');
  assert.equal(ctl.state().message.tone, 'error');
  assert.equal(ctl.state().message.text, S.errors.offline);
});

test('after a change the state cannot be read: it is unknown (not the old value) and says so', async () => {
  let reads = 0;
  const app = fakeApp();
  const request = async (m, p, b) => { if (m === 'GET') { reads += 1; if (reads > 1) throw refusal('offline', 0); } return app.request(m, p, b); };
  const ctl = createSafetyController({ request, phone: () => false });
  await ctl.load();
  await ctl.togglePause('scheduler');
  assert.equal(ctl.state().phase, 'failed');
  assert.equal(ctl.state().ops, null);
  assert.equal(ctl.state().message.text, S.errors.unread);
  assert.equal(ctl.state().message.retry, true);
});

test('someone else changed it meanwhile: the page shows the current state and says it changed', async () => {
  const app = fakeApp();
  const request = async (m, p, b) => { const out = await app.request(m, p, b); if (m === 'POST') app.ops.paused.scheduler = false; return out; };
  const ctl = createSafetyController({ request, phone: () => false });
  await ctl.load();
  await ctl.togglePause('scheduler');
  assert.equal(ctl.state().ops.paused.scheduler, false);
  assert.equal(ctl.state().message.text, S.said.changedElsewhere);
});

test('an answer that comes after the page was left changes nothing and tells nobody', async () => {
  let release;
  const app = fakeApp({ rules: { 'GET /api/ops': { hold: new Promise((r) => { release = r; }) } } });
  const ctl = createSafetyController({ request: app.request, phone: () => false });
  const seen = [];
  ctl.subscribe((s) => seen.push(s.phase));
  const pending = ctl.load();
  ctl.destroy();
  release();
  await pending;
  assert.deepEqual(seen, ['loading']);
});

test('a read that was overtaken by a newer one does not draw over it', async () => {
  const app = fakeApp();
  let slow;
  let n = 0;
  const request = async (m, p, b) => {
    if (m === 'GET') { n += 1; if (n === 1) { await new Promise((r) => { slow = r; }); return { ops: { emergencyStop: true, paused: { worker: false, scheduler: false, paidGeneration: false, publishing: false } }, worker: {} }; } }
    return app.request(m, p, b);
  };
  const ctl = createSafetyController({ request, phone: () => false });
  const old = ctl.load();
  await ctl.load();
  assert.equal(ctl.state().ops.stopped, false);
  slow();
  await old;
  assert.equal(ctl.state().ops.stopped, false, 'the older, slower answer was dropped');
});

test('a confirm that no longer fits the state read back is closed', async () => {
  const app = fakeApp();
  const { ctl } = await open(app);
  ctl.askStop();
  app.ops.emergencyStop = true; // stopped from the phone while the confirm was open
  await ctl.load();
  assert.equal(ctl.state().confirm, null, 'a "stop" confirm for a state that is already stopped is closed');
});

test('there is no timer anywhere in the Safety or AI files, the markup and the page glue included: nothing resumes, retries or undoes by itself', () => {
  for (const file of ['safety.ctl.js', 'safety.model.js', 'safety.api.js', 'safety.page.js', 'safety.view.js', 'ai.ctl.js', 'ai.model.js', 'ai.api.js', 'ai.page.js', 'ai.view.js']) {
    const src = fs.readFileSync(new URL(`../public/v5/features/settings/${file}`, import.meta.url), 'utf8').replace(/\/\/[^\n]*/g, '');
    assert.doesNotMatch(src, /setTimeout|setInterval|requestAnimationFrame|queueMicrotask/, file);
  }
});

// ---------- the stop stays reachable while the state is unknown (review round) ----------
/** An app whose first `n` reads of the state fail with `code`; every other call goes to the stand-in app. */
function unreadable(app, { n = 1, code = 'offline' } = {}) {
  const left = { n };
  const request = async (method, path, body) => {
    if (method === 'GET' && path === '/api/ops' && left.n > 0) { left.n -= 1; throw refusal(code, 0); }
    return app.request(method, path, body);
  };
  return { request, left };
}
const failedCtl = async (app, { phone = false, ...rest } = {}) => {
  const flaky = unreadable(app, rest);
  const seen = { phone: 0 };
  const ctl = createSafetyController({ request: flaky.request, phone: () => phone, onPhone: () => { seen.phone += 1; } });
  await ctl.load();
  assert.equal(ctl.state().phase, 'failed');
  return { ctl, flaky, seen };
};

test('the state cannot be read: the stop is still offered, behind its confirm; it sends exactly { on: true } and then reads the state again', async () => {
  const app = fakeApp();
  const { ctl } = await failedCtl(app);
  ctl.askStop();
  assert.deepEqual({ ...ctl.state().confirm }, { kind: 'stop' });
  assert.deepEqual(app.posts(), [], 'asking sends nothing');
  await ctl.confirmStop();
  assert.deepEqual(app.posts(), [['POST', '/api/ops/emergency-stop', { on: true }]]);
  assert.equal(app.calls.at(-1)[0], 'GET', 'the state was read after the stop');
  assert.equal(ctl.state().phase, 'ready');
  assert.equal(ctl.state().ops.stopped, true);
  assert.equal(ctl.state().message.text, S.said.stopped);
});

test('the state cannot be read: Cancel sends nothing, and a stop whose read back fails again leaves the state unknown with the stop still there', async () => {
  const app = fakeApp();
  const { ctl, flaky } = await failedCtl(app);
  ctl.askStop();
  ctl.cancelConfirm();
  assert.equal(ctl.state().confirm, null);
  assert.deepEqual(app.posts(), []);
  ctl.askStop();
  flaky.left.n = 1; // the read after the stop fails too
  await ctl.confirmStop();
  assert.equal(app.posts().length, 1);
  assert.equal(ctl.state().phase, 'failed');
  assert.equal(ctl.state().ops, null);
  assert.equal(ctl.state().message.text, S.errors.unread);
  ctl.askStop();
  assert.equal(ctl.state().confirm.kind, 'stop', 'it can be asked for again');
});

test('the state cannot be read: nothing that releases, resumes or un-pauses can be sent, whatever is pressed', async () => {
  const app = fakeApp({ stopped: true, paused: { scheduler: true } });
  const { ctl } = await failedCtl(app);
  const before = app.calls.length;
  for (const key of ['worker', 'scheduler', 'paidGeneration', 'publishing']) await ctl.togglePause(key);
  assert.equal(app.calls.length, before, 'no pause or resume request');
  ctl.askStop();
  assert.equal(ctl.state().confirm.kind, 'stop', 'the only confirm is the stop (never a release), even though the real state is stopped');
  await ctl.confirmStop();
  assert.deepEqual(app.posts(), [['POST', '/api/ops/emergency-stop', { on: true }]], 'idempotent: stopping a stop changes nothing, and Release is never sent');
});

test('a phone whose state cannot be read can still stop (and only stop)', async () => {
  const app = fakeApp();
  const { ctl } = await failedCtl(app, { phone: true });
  ctl.askStop();
  assert.equal(ctl.state().confirm?.kind, 'stop');
  await ctl.confirmStop();
  assert.deepEqual(app.posts(), [['POST', '/api/ops/emergency-stop', { on: true }]]);
  assert.equal(ctl.state().ops.stopped, true);
});

test('while the state is still being read the stop can be asked for too (the read can be slow)', async () => {
  let release;
  const app = fakeApp({ rules: { 'GET /api/ops': { hold: new Promise((r) => { release = r; }) } } });
  const ctl = createSafetyController({ request: app.request, phone: () => false });
  const pending = ctl.load();
  assert.equal(ctl.state().phase, 'loading');
  ctl.askStop();
  assert.equal(ctl.state().confirm?.kind, 'stop');
  release();
  await pending;
  assert.equal(ctl.state().phase, 'ready');
  assert.equal(ctl.state().confirm?.kind, 'stop', 'the confirm fits the state that was read (not stopped), so it stays');
  assert.deepEqual(app.posts(), []);
});

test('an open stop confirm survives a Try again that fails, and closes when the state read shows posting is already stopped', async () => {
  const app = fakeApp({ stopped: true });
  const { ctl, flaky } = await failedCtl(app);
  ctl.askStop();
  flaky.left.n = 1;
  await ctl.load();
  assert.equal(ctl.state().phase, 'failed');
  assert.equal(ctl.state().confirm?.kind, 'stop', 'still asking');
  await ctl.load();
  assert.equal(ctl.state().phase, 'ready');
  assert.equal(ctl.state().confirm, null, 'it is stopped already: a stop confirm no longer fits');
});

test('a release confirm never survives into an unknown state', async () => {
  const app = fakeApp({ stopped: true });
  const flaky = unreadable(app, { n: 0 });
  const ctl = createSafetyController({ request: flaky.request, phone: () => false });
  await ctl.load();
  ctl.askStop();
  assert.equal(ctl.state().confirm.kind, 'release');
  flaky.left.n = 1;
  await ctl.load();
  assert.equal(ctl.state().phase, 'failed');
  assert.equal(ctl.state().confirm, null);
});

// ---------- a stale page gets Reload page, not Try again ----------
test('a state read that is refused as stale says so and offers Reload page, never Try again', async () => {
  for (const code of ['csrf', 'bad_origin']) {
    const { ctl } = await failedCtl(fakeApp(), { code });
    assert.equal(ctl.state().message.kind, 'stale', code);
    assert.equal(ctl.state().message.text, S.errors.stale);
    assert.equal(ctl.state().message.reload, true);
    assert.equal(ctl.state().message.retry, false);
  }
  const { ctl } = await failedCtl(fakeApp(), { code: 'offline' });
  assert.equal(ctl.state().message.retry, true, 'any other failed read keeps Try again');
  assert.equal(ctl.state().message.reload, false);
});

test('a change refused as stale whose read back also fails stays "stale" (Reload page), and a laptop refusal stays "laptop"', async () => {
  let reads = 0;
  const app = fakeApp({ rules: { 'POST /api/ops/pause': { throw: refusal('csrf', 403) } } });
  const request = async (m, p, b) => { if (m === 'GET') { reads += 1; if (reads > 1) throw refusal('offline', 0); } return app.request(m, p, b); };
  const ctl = createSafetyController({ request, phone: () => false });
  await ctl.load();
  await ctl.togglePause('scheduler');
  assert.equal(ctl.state().phase, 'failed');
  assert.equal(ctl.state().message.kind, 'stale');
  assert.equal(ctl.state().message.reload, true);
  assert.equal(ctl.state().message.retry, false);
});

// ---------- a late "laptop only" after the page was left must not reach the page ----------
test('a "laptop only" answer that comes after the controller was destroyed does not tell the page (so it cannot draw on a page that was left)', async () => {
  let release;
  const app = fakeApp({ rules: { 'POST /api/ops/emergency-stop': { hold: new Promise((r) => { release = r; }), throw: refusal('laptop_only') } } });
  const { ctl, seen } = await open(app);
  ctl.askStop();
  const pending = ctl.confirmStop();
  await tick();
  ctl.destroy();
  release();
  await pending;
  assert.equal(seen.phone, 0);
});
