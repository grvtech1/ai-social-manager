// R3-PORT-4: the wiring of the 3D reel engine card (mountReelEngine in public/js/views/studio-reelengine.js): which route each button
// calls with which body, how the card follows a job, and that it stops asking when the job is over or the card is gone.
// No browser: a tiny fake page (the slot, its buttons), a fake fetch that answers like the routes, and mocked timers.
// Written after the card's drawing tests (engine-reels-panel.test.js); its value was checked by breaking the wiring on purpose.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/engine-reels-panel-wiring.test.js
import test from 'node:test';
import assert from 'node:assert/strict';

const toastBox = { appendChild() {} };
globalThis.document = { querySelector: () => null, getElementById: () => toastBox, createElement: () => ({ setAttribute() {}, remove() {}, className: '', textContent: '' }), activeElement: null };
const { mountReelEngine } = await import('../public/js/views/studio-reelengine.js');

const PROJECT = { name: 'bijli', projectDir: 'C:\\r\\bijli', specs: [{ name: 'reel.spec.json', specFile: 'C:\\r\\bijli\\reel.spec.json' }], importFile: 'C:\\r\\bijli\\app-import.json' };
const detail = (extra = {}) => ({ id: 'job_abc123456', mode: 'preview', status: 'queued', reel: 'bijli', spec: 'reel.spec.json', createdAt: 'x', finishedAt: null, attempt: 0, maxAttempts: 6, startedAt: null, retryAt: null, cancellable: true, progress: null, events: [], message: null, result: null, ...extra });

const flush = async () => { for (let i = 0; i < 8; i += 1) await new Promise((r) => setImmediate(r)); }; // bounded

function fakeElement(html, attr) {
  const m = new RegExp(`${attr}(?:="([^"]*)")?`).exec(html);
  const camel = attr.replace(/^data-/, '').replace(/-([a-z])/g, (_, c) => c.toUpperCase());
  return { listeners: {}, dataset: { [camel]: m?.[1] ?? '' }, disabled: false, value: '0', checked: false, addEventListener(type, fn) { this.listeners[type] = fn; }, fire(type) { return this.listeners[type]({ currentTarget: this, target: this }); } };
}

function fakeSlot() {
  let html = '';
  let els = {};
  return {
    isConnected: true,
    get innerHTML() { return html; },
    set innerHTML(v) { html = String(v); els = {}; },
    querySelectorAll: () => [],
    querySelector(sel) {
      const m = /^\[(data-re-[a-z-]+)\]$/.exec(sel);
      if (!m || !html.includes(m[1])) return null;
      if (m[1] === 'data-re-job-slot') {
        // the job part of the card: setting its content changes only that part of the page (the other elements keep their identity)
        return {
          querySelectorAll: () => [],
          get innerHTML() { return /<div data-re-job-slot>([\s\S]*)<\/div>\s*<\/section>\s*$/.exec(html)?.[1] ?? ''; },
          set innerHTML(v) {
            html = html.replace(/(<div data-re-job-slot>)[\s\S]*(<\/div>\s*<\/section>\s*)$/, (_, a, b) => `${a}${String(v)}${b}`);
            delete els['data-re-cancel']; // the buttons of the job part are new elements
          },
        };
      }
      els[m[1]] ??= fakeElement(html, m[1]);
      return els[m[1]];
    },
  };
}

/** Fake server: answers like the routes and records every call as "METHOD path". */
function fakeServer(t, { status, projects = [PROJECT], jobs = {} } = {}) {
  const calls = [];
  const bodies = [];
  const state = { jobs: { ...jobs }, made: detail() };
  const answers = (method, path, body) => {
    if (path.endsWith('/status')) return status;
    if (path.endsWith('/projects')) return { projects };
    if (/\/jobs\/[^/]+\/cancel$/.test(path)) return { job: { id: 'job_abc123456', status: 'cancelled' }, stopping: false };
    if (/\/jobs\/job_/.test(path)) return { job: state.jobs[path.split('/').pop()] ?? state.made };
    if (/\/(preview|render)$/.test(path)) return { job: { id: state.made.id, status: 'queued' } };
    if (path.endsWith('/estimate')) return { mode: 'full', windows: { total: 3, cached: 1, toRender: 2 }, minutes: 4.5 };
    throw new Error(`unexpected ${method} ${path}`);
  };
  const old = globalThis.fetch;
  globalThis.fetch = async (path, opts = {}) => {
    const method = opts.method ?? 'GET';
    calls.push(`${method} ${path}`);
    const body = opts.body ? JSON.parse(opts.body) : undefined;
    bodies.push(body);
    try {
      return { status: 200, json: async () => ({ ok: true, data: answers(method, path, body), error: null }) };
    } catch (err) {
      return { status: 500, json: async () => ({ ok: false, data: null, error: { code: 'x', message: err.message } }) };
    }
  };
  t.after(() => { globalThis.fetch = old; });
  return { calls, bodies, state };
}

const ENABLED = { enabled: true, rootReady: true, settings: {}, jobs: [] };

test('load: asks for the status, then the reel folders, then draws the card with its three buttons', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const server = fakeServer(t, { status: ENABLED });
  const slot = fakeSlot();
  const stop = mountReelEngine(slot, { id: 'cnt_1' });
  t.after(stop);
  assert.match(slot.innerHTML, /Loading/);
  await flush();
  assert.deepEqual(server.calls, ['GET /api/engine-reels/status', 'GET /api/engine-reels/projects']);
  for (const k of ['estimate', 'preview', 'render']) assert.match(slot.innerHTML, new RegExp(`data-re-${k}`));
});

test('off: no folder list is asked for, and the card says where to turn the engine on', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const server = fakeServer(t, { status: { ...ENABLED, enabled: false } });
  const slot = fakeSlot();
  t.after(mountReelEngine(slot, { id: 'cnt_1' }));
  await flush();
  assert.deepEqual(server.calls, ['GET /api/engine-reels/status']);
  assert.match(slot.innerHTML, /Reel engine is off/);
});

test('a load error is shown in words, not left as "loading"', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const old = globalThis.fetch;
  globalThis.fetch = async () => ({ status: 500, json: async () => ({ ok: false, data: null, error: { code: 'x', message: 'The server said no' } }) });
  t.after(() => { globalThis.fetch = old; });
  const slot = fakeSlot();
  t.after(mountReelEngine(slot, { id: 'cnt_1' }));
  await flush();
  assert.match(slot.innerHTML, /could not load: The server said no/);
});

test('Estimate posts the chosen folder and spec only (full size), and shows the answer', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const server = fakeServer(t, { status: ENABLED });
  const slot = fakeSlot();
  t.after(mountReelEngine(slot, { id: 'cnt_1' }));
  await flush();
  slot.querySelector('[data-re-estimate]').fire('click');
  await flush();
  const i = server.calls.indexOf('POST /api/engine-reels/estimate');
  assert.ok(i > 0);
  assert.deepEqual(server.bodies[i], { projectDir: PROJECT.projectDir, specFile: PROJECT.specs[0].specFile, mode: 'full' });
  assert.match(slot.innerHTML, /Full size: 3 windows, 1 reused, 2 to make\. About 4\.5 minutes\./);
});

test('Preview posts the folder and spec, then follows the job: every 15 s while it waits, every 4 s while it runs, never once it is done', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const server = fakeServer(t, { status: ENABLED });
  const slot = fakeSlot();
  t.after(mountReelEngine(slot, { id: 'cnt_1' }));
  await flush();
  slot.querySelector('[data-re-preview]').fire('click');
  await flush();
  const i = server.calls.indexOf('POST /api/engine-reels/preview');
  assert.deepEqual(server.bodies[i], { projectDir: PROJECT.projectDir, specFile: PROJECT.specs[0].specFile });
  assert.match(slot.innerHTML, /Waiting in line/);
  assert.match(slot.innerHTML, /data-re-cancel="job_abc123456"/);
  const jobCalls = () => server.calls.filter((c) => c === 'GET /api/engine-reels/jobs/job_abc123456').length;
  assert.equal(jobCalls(), 1);

  server.state.made = detail({ status: 'running', attempt: 1, progress: { done: 1, toRender: 2, percent: 50 } });
  t.mock.timers.tick(14_000);
  await flush();
  assert.equal(jobCalls(), 1, 'a waiting job is not asked about before 15 s');
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(jobCalls(), 2);
  assert.match(slot.innerHTML, /data-w="50"/);

  server.state.made = detail({ status: 'succeeded', cancellable: false, attempt: 1, result: { windows: { total: 3, cached: 1, rendered: 2 }, minutes: 1, gpu: null, previewUrl: '/api/engine-reels/preview/job_abc123456' } });
  t.mock.timers.tick(4000);
  await flush();
  assert.equal(jobCalls(), 3);
  assert.match(slot.innerHTML, /<video/);
  t.mock.timers.tick(60_000);
  await flush();
  assert.equal(jobCalls(), 3, 'a finished job is not asked about again');
});

test('a poll redraws only the job part: the folder list and the three buttons stay the same elements (an open dropdown is not closed); the card is drawn again only when the job starts or ends (round 2 L7/L10)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const server = fakeServer(t, { status: ENABLED });
  const slot = fakeSlot();
  t.after(mountReelEngine(slot, { id: 'cnt_1' }));
  await flush();
  slot.querySelector('[data-re-preview]').fire('click');
  await flush();
  const reel = slot.querySelector('[data-re-reel]');
  const preview = slot.querySelector('[data-re-preview]');
  assert.match(slot.innerHTML, /data-re-preview[^>]*disabled/, 'a waiting job disables the buttons');

  server.state.made = detail({ status: 'running', attempt: 1, progress: { done: 1, toRender: 2, percent: 50 } });
  t.mock.timers.tick(15_000);
  await flush();
  assert.match(slot.innerHTML, /data-w="50"/, 'the job part shows the new progress');
  assert.equal(slot.querySelector('[data-re-reel]'), reel, 'the folder list is the same element');
  assert.equal(slot.querySelector('[data-re-preview]'), preview, 'so is a button');
  server.state.made = detail({ status: 'running', attempt: 1, progress: { done: 2, toRender: 2, percent: 100 } });
  t.mock.timers.tick(4000);
  await flush();
  assert.match(slot.innerHTML, /data-w="100"/);
  assert.equal(slot.querySelector('[data-re-reel]'), reel, 'and again after the next poll');

  slot.querySelector('[data-re-cancel]').fire('click'); // the Stop button of the redrawn job part is wired
  await flush();
  assert.ok(server.calls.includes('POST /api/engine-reels/jobs/job_abc123456/cancel'));

  server.state.made = detail({ status: 'succeeded', cancellable: false, attempt: 1, result: { windows: { total: 3, cached: 1, rendered: 2 }, minutes: 1, gpu: null, previewUrl: '/api/engine-reels/preview/job_abc123456' } });
  t.mock.timers.tick(4000);
  await flush();
  assert.match(slot.innerHTML, /<video/);
  assert.notEqual(slot.querySelector('[data-re-reel]'), reel, 'the card is drawn again when the job ends: the buttons work again');
  assert.doesNotMatch(slot.innerHTML, /data-re-preview[^>]*disabled/);
});

test('Render posts the folder and spec; "file on this item" adds the item id, and only then', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const server = fakeServer(t, { status: ENABLED });
  const slot = fakeSlot();
  t.after(mountReelEngine(slot, { id: 'cnt_7' }));
  await flush();
  slot.querySelector('[data-re-render]').fire('click');
  await flush();
  const first = server.calls.indexOf('POST /api/engine-reels/render');
  assert.deepEqual(server.bodies[first], { projectDir: PROJECT.projectDir, specFile: PROJECT.specs[0].specFile });
  server.state.made = detail({ status: 'failed', cancellable: false, message: 'x' });
  t.mock.timers.tick(15_000);
  await flush();
  const box = slot.querySelector('[data-re-onitem]');
  box.checked = true;
  box.fire('change');
  slot.querySelector('[data-re-render]').fire('click');
  await flush();
  const second = server.calls.lastIndexOf('POST /api/engine-reels/render');
  assert.notEqual(second, first);
  assert.deepEqual(server.bodies[second], { projectDir: PROJECT.projectDir, specFile: PROJECT.specs[0].specFile, contentId: 'cnt_7' });
});

test('Stop posts to the cancel route of that job and then looks at the job again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const server = fakeServer(t, { status: { ...ENABLED, jobs: [{ id: 'job_abc123456', mode: 'preview', status: 'running', reel: 'bijli', spec: 'reel.spec.json' }] }, jobs: { job_abc123456: detail({ status: 'running', attempt: 1 }) } });
  const slot = fakeSlot();
  t.after(mountReelEngine(slot, { id: 'cnt_1' }));
  await flush();
  assert.ok(server.calls.includes('GET /api/engine-reels/jobs/job_abc123456'), 'a running job is picked up again after a page load');
  server.state.jobs.job_abc123456 = detail({ status: 'cancelled', cancellable: false, attempt: 1, message: 'Stopped by you' });
  slot.querySelector('[data-re-cancel]').fire('click');
  await flush();
  const at = server.calls.indexOf('POST /api/engine-reels/jobs/job_abc123456/cancel');
  assert.ok(at > 0);
  assert.equal(server.calls[at + 1], 'GET /api/engine-reels/jobs/job_abc123456');
  assert.match(slot.innerHTML, /Stopped/);
});

test('the clean-up stops the polling, and a card that left the page does not draw or ask again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const server = fakeServer(t, { status: { ...ENABLED, jobs: [{ id: 'job_abc123456', mode: 'preview', status: 'running', reel: 'bijli', spec: 'reel.spec.json' }] }, jobs: { job_abc123456: detail({ status: 'running', attempt: 1 }) } });
  const slot = fakeSlot();
  const stop = mountReelEngine(slot, { id: 'cnt_1' });
  await flush();
  const before = server.calls.length;
  stop();
  t.mock.timers.tick(60_000);
  await flush();
  assert.equal(server.calls.length, before);
  const slot2 = fakeSlot();
  const stop2 = mountReelEngine(slot2, { id: 'cnt_1' }, () => false);
  t.after(stop2);
  await flush();
  assert.doesNotMatch(slot2.innerHTML, /data-re-preview/, 'a card whose tab is no longer shown draws nothing');
});
