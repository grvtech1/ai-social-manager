// Slice 1A B2: the wiring of the From / To fields of the 3D reel engine card: typed seconds go to POST /preview as { range },
// empty fields send the old body, and one field alone is refused on the page before anything is sent. Fake page + fake fetch
// (the same pattern as engine-reels-panel-wiring.test.js).
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.document = { querySelector: () => null, getElementById: () => ({ appendChild() {} }), createElement: () => ({ setAttribute() {}, remove() {}, className: '', textContent: '' }), activeElement: null };
const { mountReelEngine } = await import('../public/js/views/studio-reelengine.js');

const PROJECT = { name: 'bijli', projectDir: 'C:\r\bijli', specs: [{ name: 'reel.spec.json', specFile: 'C:\r\bijli\reel.spec.json' }], importFile: 'C:\r\bijli\app-import.json' };
const JOB = { id: 'job_abc123456', mode: 'preview', status: 'queued', reel: 'bijli', events: [], attempt: 0, cancellable: true, progress: null, result: null };
const flush = async () => { for (let i = 0; i < 8; i += 1) await new Promise((r) => setImmediate(r)); };

function fakeSlot() {
  let html = '';
  let els = {};
  const el = (attr) => ({ listeners: {}, dataset: {}, disabled: false, value: '', checked: false, addEventListener(type, fn) { this.listeners[type] = fn; }, fire(type) { return this.listeners[type]({ currentTarget: this, target: this }); } });
  return {
    isConnected: true,
    get innerHTML() { return html; },
    set innerHTML(v) { html = String(v); els = {}; },
    querySelectorAll: () => [],
    querySelector(sel) {
      const m = /^\[(data-re-[a-z-]+)\]$/.exec(sel);
      if (!m || !html.includes(m[1])) return null;
      if (m[1] === 'data-re-job-slot') return { querySelectorAll: () => [], innerHTML: '' };
      els[m[1]] ??= el(m[1]);
      return els[m[1]];
    },
  };
}

function fakeServer(t) {
  const calls = [];
  const old = globalThis.fetch;
  globalThis.fetch = async (path, opts = {}) => {
    const method = opts.method ?? 'GET';
    calls.push({ at: `${method} ${path}`, body: opts.body ? JSON.parse(opts.body) : undefined });
    const data = path.endsWith('/status') ? { enabled: true, rootReady: true, settings: {}, jobs: [] } : path.endsWith('/projects') ? { projects: [PROJECT] } : /\/preview$/.test(path) ? { job: { id: JOB.id } } : { job: JOB };
    return { status: 200, json: async () => ({ ok: true, data, error: null }) };
  };
  t.after(() => { globalThis.fetch = old; });
  return calls;
}

async function press(t, from, to) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = fakeServer(t);
  const slot = fakeSlot();
  t.after(mountReelEngine(slot, { id: 'cnt_1' }));
  await flush();
  for (const [attr, v] of [['data-re-from', from], ['data-re-to', to]]) {
    const input = slot.querySelector(`[${attr}]`);
    input.value = v;
    input.fire('input');
  }
  await slot.querySelector('[data-re-preview]').fire('click');
  await flush();
  return calls.filter((c) => c.at === 'POST /api/engine-reels/preview');
}

test('From and To go to the preview route as a range in seconds', async (t) => {
  const posts = await press(t, '20.5', '23.3');
  assert.deepEqual(posts.map((p) => p.body), [{ projectDir: PROJECT.projectDir, specFile: PROJECT.specs[0].specFile, range: { start: 20.5, end: 23.3 } }]);
});

test('empty fields send the old whole-reel body', async (t) => {
  const posts = await press(t, '', '');
  assert.deepEqual(posts.map((p) => p.body), [{ projectDir: PROJECT.projectDir, specFile: PROJECT.specs[0].specFile }]);
});

test('one field alone sends nothing', async (t) => {
  assert.deepEqual(await press(t, '20', ''), []);
});
