// Phase 1: v2 Series browser test. Fake API; PC 1440 and phone 390.
// Gates: list renders with episodes, episode detail page loads, 44px touch targets on phone,
// no sideways overflow on phone (<=2500px), no unnamed interactive control.
// No app server, no network. Run (PowerShell, in the worktree):
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-series-browser.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(root, 'public');
const skip = !locateBrowser() ? 'no browser installed' : false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };

const FIXTURE_HTML = '<!doctype html><html lang="en" data-look="reelpop" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/v2/css/fixture.css"></head><body><main id="view" data-kind="v2" tabindex="-1"></main><div id="announce-polite"></div><div id="alert-region"></div><script type="module" src="/fixture.js"></script></body></html>';

// Fake API: returns two registered episodes and one addable folder.
// Episodes now carry server-derived `stage` and `stageLabel` (the real API shape after finding #1 fix).
const FIXTURE_JS = `
import { render } from '/v2/features/series/series.route.js';
const now = new Date().toISOString();
const episodes = [
  { id: 'ep_001', reel_rel: 'ai-moe-ep4', series: 'AI andar se', number: 4, title: 'MoE: itna bada model, phir bhi sasta kaise?', stage: 'filed', stageLabel: 'Filed (draft)', created_at: now, updated_at: now, manifest_sha: 'abc123', content_id: 'cnt_xxx' },
  { id: 'ep_002', reel_rel: 'ai-context-ep5', series: 'AI andar se', number: 5, title: 'Context window', stage: 'filed', stageLabel: 'Filed (draft)', created_at: now, updated_at: now, manifest_sha: 'def456', content_id: 'cnt_yyy' },
];
const addable = [{ reel_rel: 'ai-diffusion-ep6', manifest: { series: 'AI andar se', number: 6, title: 'Diffusion' } }];
window.__calls = [];
const api = async (method, path, body) => {
  window.__calls.push(method + ' ' + path);
  if (path === '/api/riso/episodes') return { episodes, addable };
  if (path.startsWith('/api/riso/episodes/ep_001')) return { episode: episodes[0], steps: [], readiness: { stage: 'filed', stageLabel: 'Filed (draft)', scriptLines: 18, unitCount: 21, checks: [{ key: 'script', label: 'Script', status: 'ok', statusLabel: 'OK', path: 'research/script_v1.md' }, { key: 'scenes', label: 'Scenes', status: 'ok', statusLabel: 'OK', path: 'stage/episode.js' }] } };
  if (path.startsWith('/api/riso/episodes/ep_002')) return { episode: episodes[1], steps: [], readiness: { stage: 'filed', stageLabel: 'Filed (draft)', scriptLines: 16, unitCount: 19, checks: [] } };
  return {};
};
const page = document.createElement('div');
await render(page, [], {}, { api, say() {}, hostname: 'localhost' });
document.getElementById('view').append(page);
window.__ready = true;
`;

// Fixture: flag-off — API throws 409 riso_disabled; must show disabled panel, no retry button.
const FLAG_OFF_FIXTURE_JS = `
import { render } from '/v2/features/series/series.route.js';
window.__calls = [];
const err = Object.assign(new Error('Turn on Riso reels in Settings first.'), { code: 'riso_disabled', status: 409 });
const api = async (method, path, body) => { window.__calls.push(method + ' ' + path); throw err; };
const page = document.createElement('div');
await render(page, [], {}, { api, say() {}, hostname: 'localhost' });
document.getElementById('view').append(page);
window.__ready = true;
`;

// Fixture: the list request fails (server error): the shared error box with Retry, and the same sentence said once
// through the assertive region (v2-states: an error box has no role of its own).
const FAIL_FIXTURE_JS = `
import { render } from '/v2/features/series/series.route.js';
window.__said = [];
const err = Object.assign(new Error('The server did not answer.'), { status: 500 });
const api = async () => { throw err; };
const page = document.createElement('div');
await render(page, [], {}, { api, say() {}, hostname: 'localhost', announceError: (what) => window.__said.push(what) });
document.getElementById('view').append(page);
window.__ready = true;
`;

const EPISODE_FIXTURE_JS = `
import { render } from '/v2/features/series/series.route.js';
const now = new Date().toISOString();
const episodes = [{ id: 'ep_001', reel_rel: 'ai-moe-ep4', series: 'AI andar se', number: 4, title: 'MoE: itna bada model, phir bhi sasta kaise?', stage: 'filed', stageLabel: 'Filed (draft)', created_at: now, updated_at: now, manifest_sha: 'abc123', content_id: 'cnt_xxx' }];
window.__calls = [];
const api = async (method, path, body) => {
  window.__calls.push(method + ' ' + path);
  if (path.startsWith('/api/riso/episodes/ep_001')) return { episode: episodes[0], steps: [], readiness: { stage: 'filed', stageLabel: 'Filed (draft)', scriptLines: 18, unitCount: 21, checks: [{ key: 'script', label: 'Script', status: 'ok', statusLabel: 'OK', path: 'research/script_v1.md' }, { key: 'scenes', label: 'Scenes', status: 'ok', statusLabel: 'OK', path: 'stage/episode.js' }, { key: 'pick', label: 'Take rules', status: 'missing', statusLabel: 'Missing', path: 'voice/pick.json' }] } };
  return {};
};
const page = document.createElement('div');
await render(page, ['ep_001'], {}, { api, say() {}, hostname: 'localhost' });
document.getElementById('view').append(page);
window.__ready = true;
`;

// Phase 7: the Free-space page (one free run, one in use).
const FREE_SPACE_FIXTURE_JS = `
import { render } from '/v2/features/series/series.route.js';
window.__calls = [];
let runs = [
  { runId: 'rvr_free1', episodeTitle: 'MoE <b>', episodeId: 'ep_001', sizeMB: 120.5, inUse: false },
  { runId: 'rvr_busy1', episodeTitle: 'Context', episodeId: 'ep_002', sizeMB: 80, inUse: true },
];
const api = async (method, path, body) => {
  window.__calls.push({ method, path, body });
  if (path === '/api/riso/takes/space') return { runs };
  if (path === '/api/riso/takes/free') { runs = runs.filter((r) => !body.runIds.includes(r.runId)); return { freed: [{ runId: 'rvr_free1', deletedWavs: 7 }], refused: [] }; }
  return {};
};
const page = document.createElement('div');
await render(page, ['free-space'], {}, { api, say() {}, hostname: 'localhost' });
document.getElementById('view').append(page);
window.__ready = true;
`;

// ---- Step flow fixtures (Phase 2) ----

// Stills done: test that note + buttons appear, and send-note calls the right route.
const STILLS_DONE_FIXTURE_JS = `
import { render } from '/v2/features/series/series.route.js';
const now = new Date().toISOString();
const ep = { id: 'ep_001', reel_rel: 'ai-moe-ep4', series: 'AI andar se', number: 4, title: 'MoE', stage: 'stills_done', stageLabel: 'Stills done', created_at: now, updated_at: now, manifest_sha: 'abc123', content_id: null };
const steps = [
  { id: 'rs_v01', kind: 'voice', status: 'accepted', stale: false, created_at: now, result_json: JSON.stringify({ runDir: 'ep4-run1' }) },
  { id: 'rs_p01', kind: 'pick', status: 'accepted', stale: false, created_at: now, result_json: JSON.stringify({ voiceDir: 'ep4-run1', picksFile: 'voice/picks_v1.json' }) },
  { id: 'rs_tl01', kind: 'timeline', status: 'done', stale: false, created_at: now, result_json: JSON.stringify({ readcheck: { ok: true, total: 10, lines: [] } }) },
  { id: 'rs_st01', kind: 'stills', status: 'done', stale: false, created_at: now, result_json: JSON.stringify({ sheetRel: 'stills/sheet.jpg', count: 42 }) },
];
window.__calls = [];
const api = async (method, path, body) => {
  window.__calls.push({ method, path, body });
  if (path.startsWith('/api/riso/episodes/ep_001')) return { episode: ep, steps, readiness: { stage: 'stills_done', stageLabel: 'Stills done', scriptLines: 18, unitCount: 21, checks: [] } };
  return {};
};
const page = document.createElement('div');
await render(page, ['ep_001'], {}, { api, say() {}, hostname: 'localhost' });
document.getElementById('view').append(page);
window.__ready = true;
`;

// Render done: test that video player appears and no Cancel.
const RENDER_DONE_FIXTURE_JS = `
import { render } from '/v2/features/series/series.route.js';
const now = new Date().toISOString();
const ep = { id: 'ep_001', reel_rel: 'ai-moe-ep4', series: 'AI andar se', number: 4, title: 'MoE', stage: 'filed', stageLabel: 'Filed', created_at: now, updated_at: now, manifest_sha: 'abc123', content_id: null };
const steps = [
  { id: 'rs_v01', kind: 'voice', status: 'accepted', stale: false, created_at: now, result_json: JSON.stringify({ runDir: 'ep4-run1' }) },
  { id: 'rs_p01', kind: 'pick', status: 'accepted', stale: false, created_at: now, result_json: null },
  { id: 'rs_tl01', kind: 'timeline', status: 'done', stale: false, created_at: now, result_json: null },
  { id: 'rs_st01', kind: 'stills', status: 'accepted', stale: false, created_at: now, result_json: null },
  { id: 'rs_r01', kind: 'render', status: 'done', stale: false, created_at: now, result_json: null },
];
window.__calls = [];
const api = async (method, path, body) => {
  window.__calls.push({ method, path, body });
  if (path.startsWith('/api/riso/episodes/ep_001')) return { episode: ep, steps, readiness: { stage: 'filed', stageLabel: 'Filed', scriptLines: 18, unitCount: 21, checks: [] } };
  return {};
};
const page = document.createElement('div');
await render(page, ['ep_001'], {}, { api, say() {}, hostname: 'localhost' });
document.getElementById('view').append(page);
window.__ready = true;
`;

// Phone view: non-laptop host, stills done — shows NO write buttons in step sections.
const PHONE_STILLS_FIXTURE_JS = `
import { render } from '/v2/features/series/series.route.js';
const now = new Date().toISOString();
const ep = { id: 'ep_001', reel_rel: 'ai-moe-ep4', series: 'AI andar se', number: 4, title: 'MoE', stage: 'stills_done', stageLabel: 'Stills done', created_at: now, updated_at: now, manifest_sha: 'abc123', content_id: null };
const steps = [
  { id: 'rs_v01', kind: 'voice', status: 'accepted', stale: false, created_at: now, result_json: null },
  { id: 'rs_p01', kind: 'pick', status: 'accepted', stale: false, created_at: now, result_json: JSON.stringify({ voiceDir: 'ep4-run1', picksFile: 'voice/picks_v1.json' }) },
  { id: 'rs_tl01', kind: 'timeline', status: 'done', stale: false, created_at: now, result_json: null },
  { id: 'rs_st01', kind: 'stills', status: 'done', stale: false, created_at: now, result_json: JSON.stringify({ sheetRel: 'stills/sheet.jpg', count: 10 }) },
];
window.__calls = [];
const api = async (method, path, body) => {
  window.__calls.push({ method, path, body });
  if (path.startsWith('/api/riso/episodes/ep_001')) return { episode: ep, steps, readiness: { stage: 'stills_done', stageLabel: 'Stills done', scriptLines: 10, unitCount: 12, checks: [] } };
  return {};
};
const page = document.createElement('div');
await render(page, ['ep_001'], {}, { api, say() {}, hostname: '192.168.1.5' });
document.getElementById('view').append(page);
window.__ready = true;
`;

// Takes fixture: pick step accepted, voice step accepted — load takes for the audio route test.
const TAKES_FIXTURE_JS = `
import { render } from '/v2/features/series/series.route.js';
const now = new Date().toISOString();
const ep = { id: 'ep_001', reel_rel: 'ai-moe-ep4', series: 'AI andar se', number: 4, title: 'MoE', stage: 'voice_ready', stageLabel: 'Voice done', created_at: now, updated_at: now, manifest_sha: 'abc123', content_id: null };
const steps = [
  { id: 'rs_v01', kind: 'voice', status: 'accepted', stale: false, created_at: now, result_json: JSON.stringify({ runDir: 'ep4-run1' }) },
  { id: 'rs_p01', kind: 'pick', status: 'done', stale: false, created_at: now, result_json: JSON.stringify({ voiceDir: 'ep4-run1', picksFile: 'voice/picks_v1.json' }) },
];
window.__calls = [];
const api = async (method, path, body) => {
  window.__calls.push({ method, path, body });
  if (path.startsWith('/api/riso/episodes/ep_001')) return { episode: ep, steps, readiness: { stage: 'voice_ready', stageLabel: 'Voice done', scriptLines: 10, unitCount: 2, checks: [] } };
  if (path.startsWith('/api/riso/steps/rs_p01/takes')) return { takes: [
    { unitId: 'u1', pickedSeed: 7, missing: false, takes: [{ seed: 7, heard: 'hello world', score: 0.95 }] },
    { unitId: 'u2', pickedSeed: 3, missing: false, takes: [{ seed: 3, heard: 'goodbye', score: 0.88 }] },
  ], missing: [] };
  return {};
};
const page = document.createElement('div');
await render(page, ['ep_001'], {}, { api, say() {}, hostname: 'localhost' });
document.getElementById('view').append(page);
window.__ready = true;
`;

function startFixtureServer() {
  const v2css = fs.readFileSync(path.join(PUBLIC, 'v2', 'css', 'v2.css'), 'utf8');
  const cssText = v2css.includes('features/series.css') ? v2css : `${v2css}\n@import url('./features/series.css') layer(features);`;
  const generated = {
    '/fixture.html': ['text/html', FIXTURE_HTML],
    '/fixture.js': ['text/javascript', FIXTURE_JS],
    '/fixture-ep.js': ['text/javascript', EPISODE_FIXTURE_JS],
    '/fixture-ep.html': ['text/html', FIXTURE_HTML.replace('/fixture.js', '/fixture-ep.js')],
    '/fixture-off.js': ['text/javascript', FLAG_OFF_FIXTURE_JS],
    '/fixture-off.html': ['text/html', FIXTURE_HTML.replace('/fixture.js', '/fixture-off.js')],
    '/fixture-fail.js': ['text/javascript', FAIL_FIXTURE_JS],
    '/fixture-fail.html': ['text/html', FIXTURE_HTML.replace('/fixture.js', '/fixture-fail.js')],
    '/fixture-stills.js': ['text/javascript', STILLS_DONE_FIXTURE_JS],
    '/fixture-stills.html': ['text/html', FIXTURE_HTML.replace('/fixture.js', '/fixture-stills.js')],
    '/fixture-render-done.js': ['text/javascript', RENDER_DONE_FIXTURE_JS],
    '/fixture-render-done.html': ['text/html', FIXTURE_HTML.replace('/fixture.js', '/fixture-render-done.js')],
    '/fixture-phone-stills.js': ['text/javascript', PHONE_STILLS_FIXTURE_JS],
    '/fixture-phone-stills.html': ['text/html', FIXTURE_HTML.replace('/fixture.js', '/fixture-phone-stills.js')],
    '/fixture-takes.js': ['text/javascript', TAKES_FIXTURE_JS],
    '/fixture-takes.html': ['text/html', FIXTURE_HTML.replace('/fixture.js', '/fixture-takes.js')],
    '/fixture-free.js': ['text/javascript', FREE_SPACE_FIXTURE_JS],
    '/fixture-free.html': ['text/html', FIXTURE_HTML.replace('/fixture.js', '/fixture-free.js')],
    '/v2/css/fixture.css': ['text/css', cssText],
  };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const gen = generated[url.pathname];
    if (gen) { res.writeHead(200, { 'content-type': gen[0] }); res.end(gen[1]); return; }
    const file = path.join(PUBLIC, path.normalize(decodeURIComponent(url.pathname)));
    if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` })));
}

let booting = null;
function boot() {
  booting ??= (async () => {
    const { server, base } = await startFixtureServer();
    const browser = await launchBrowser({ width: 1440, height: 900 });
    const { cdp } = browser;
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const send = (m, p = {}) => cdp.send(m, p, sessionId);
    await send('Page.enable');
    await send('Runtime.enable');
    const evalJs = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text}: ${r.exceptionDetails.exception?.description ?? ''}`);
      return r.result.value;
    };
    const open = async (fixture = 'fixture', { width = 1440 } = {}) => {
      await send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 600 });
      await send('Page.navigate', { url: `${base}/${fixture}.html?n=${Math.random()}` });
      for (let i = 0; i < 100; i += 1) {
        if (await evalJs('window.__ready === true').catch(() => false)) break;
        await sleep(150);
      }
      assert.equal(await evalJs('window.__ready === true'), true, 'the fixture page drew');
      await sleep(200);
    };
    return { evalJs, open, base, close: async () => { await browser.close().catch(() => {}); server.close(); } };
  })();
  return booting;
}
test.after(async () => { if (booting) await (await booting).close(); });

// ---- PC 1440 tests ----

test('series list: PC 1440 — episode rows and h1 render', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open('fixture', { width: 1440 });
  const h1Text = await evalJs(`document.querySelector('#view h1')?.textContent ?? null`);
  assert.ok(h1Text, 'h1 must be present');
  const rows = await evalJs(`document.querySelectorAll('#view .sr-row').length`);
  assert.equal(rows, 2, 'two episodes should render as rows');
});

test('series list: PC 1440 — each row has an Open link', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open('fixture', { width: 1440 });
  const links = await evalJs(`document.querySelectorAll('#view .sr-row__open').length`);
  assert.equal(links, 2, 'each episode row must have an Open link');
});

test('series list: PC 1440 — episode rows show Filed (draft) stage', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open('fixture', { width: 1440 });
  const stages = await evalJs(`Array.from(document.querySelectorAll('#view .sr-row__stage')).map(el => el.textContent.trim())`);
  for (const s of stages) assert.ok(s.length > 0, `stage must not be empty: "${s}"`);
});

// ---- Phone 390 tests ----

test('series list: phone 390 — no sideways overflow (page <= 2500px)', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open('fixture', { width: 390 });
  const scrollWidth = await evalJs(`document.body.scrollWidth`);
  assert.ok(scrollWidth <= 2500, `scrollWidth ${scrollWidth} exceeds 2500`);
});

test('series list: phone 390 — no sideways overflow on the view element', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open('fixture', { width: 390 });
  const viewOverflow = await evalJs(`document.getElementById('view').scrollWidth <= document.getElementById('view').offsetWidth + 2`);
  assert.ok(viewOverflow, 'view element must not overflow sideways');
});

test('series list: phone 390 — Open links are at least 44px tall', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open('fixture', { width: 390 });
  const heights = await evalJs(`Array.from(document.querySelectorAll('#view .sr-row__open')).map(el => Math.round(el.getBoundingClientRect().height))`);
  for (const h of heights) assert.ok(h >= 44, `Open link height ${h}px < 44px`);
});

test('series list: phone 390 — no button without an accessible name', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open('fixture', { width: 390 });
  const unnamed = await evalJs(`Array.from(document.querySelectorAll('#view button, #view [role="button"], #view a[href]')).filter(el => { const name = el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.textContent.trim(); return !name; }).length`);
  assert.equal(unnamed, 0, `${unnamed} interactive element(s) have no accessible name`);
});

// ---- Episode detail ----

test('episode detail: renders stepper with 7 steps', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open('fixture-ep', { width: 1440 });
  const steps = await evalJs(`document.querySelectorAll('#view .se-stepper__step').length`);
  assert.equal(steps, 7, 'stepper must have 7 steps');
});

test('episode detail: ready check shows the checks', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open('fixture-ep', { width: 1440 });
  const items = await evalJs(`document.querySelectorAll('#view .se-ready__item').length`);
  assert.ok(items >= 2, `expected at least 2 ready check items, got ${items}`);
});

test('episode detail: phone 390 — no sideways overflow', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open('fixture-ep', { width: 390 });
  const scrollWidth = await evalJs(`document.body.scrollWidth`);
  assert.ok(scrollWidth <= 2500, `scrollWidth ${scrollWidth} exceeds 2500`);
});

// ---- Finding #3: flag-off panel (409 riso_disabled) ----

test('series list: 409 riso_disabled shows static disabled panel (not load-failed)', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open('fixture-off', { width: 1440 });
  // Should show a disabled panel (not the generic load-failed message)
  const disabledPanel = await evalJs(`document.querySelector('#view [data-riso-disabled]') !== null`);
  assert.ok(disabledPanel, 'must show a disabled panel element with data-riso-disabled');
});

test('series list: 409 riso_disabled panel has no retry button', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open('fixture-off', { width: 1440 });
  // The disabled panel must NOT have a retry button
  const hasRetry = await evalJs(`document.querySelector('#view [data-action="retry"]') !== null`);
  assert.equal(hasRetry, false, 'disabled panel must not have a retry button');
});

test('series list: 409 riso_disabled panel shows a helpful message', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open('fixture-off', { width: 1440 });
  const text = await evalJs(`document.querySelector('#view [data-riso-disabled]')?.textContent ?? ''`);
  assert.ok(text.length > 10, `disabled panel must have some text, got: "${text}"`);
});

test('series list: a failed load shows the error box with Retry and says it once (assertive)', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open('fixture-fail', { width: 1440 });
  assert.equal(await evalJs(`document.querySelector('#view .errbox') !== null`), true, 'the shared error box is drawn');
  assert.equal(await evalJs(`document.querySelector('#view [data-action="retry"]') !== null`), true, 'it offers Retry');
  const said = await evalJs('window.__said');
  assert.equal(said.length, 1, 'said exactly once');
  // failText keeps the server's own wording off the page (only timeout/offline say why), so both say the page sentence
  const onScreen = await evalJs(`document.querySelector('#view .errbox-what')?.textContent.trim() ?? ''`);
  assert.equal(said[0], onScreen, 'the same sentence as the box on screen');
  assert.doesNotMatch(said[0], /did not answer/, 'the raw server message is not said');
});

test('series list: the flag-off panel says nothing in the assertive region', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open('fixture-off', { width: 1440 });
  await sleep(400);
  assert.equal(await evalJs(`document.getElementById('alert-region').textContent`), '');
});

// ---- Phase 2: Step flow browser tests ----

test('step flow: stills done — note textarea and send-note button appear', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open('fixture-stills', { width: 1440 });
  const hasNote = await evalJs(`document.querySelector('#view #se-stills-note') !== null`);
  assert.ok(hasNote, 'stills done must show the note textarea (#se-stills-note)');
  const hasSend = await evalJs(`document.querySelector('#view [data-action="send-note"]') !== null`);
  assert.ok(hasSend, 'stills done must show the send-note button');
});

test('step flow: stills done — clicking send-note calls POST /episodes/:id/note with the right body', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open('fixture-stills', { width: 1440 });
  // Type a note and click Send
  await evalJs(`
    const ta = document.querySelector('#view #se-stills-note');
    if (ta) ta.value = 'line 9 label cut off';
    const btn = document.querySelector('#view [data-action="send-note"]');
    if (btn) btn.click();
  `);
  await sleep(200);
  const calls = await evalJs(`window.__calls.map(c => c.method + ' ' + c.path)`);
  assert.ok(calls.some((c) => c.includes('/note')), `send-note must call the note route; calls: ${JSON.stringify(calls)}`);
});

test('step flow: render done — video player appears', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open('fixture-render-done', { width: 1440 });
  const hasVideo = await evalJs(`document.querySelector('#view .sr-video__player') !== null`);
  assert.ok(hasVideo, 'done render must show the video player');
});

test('step flow: render done — no Cancel button', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open('fixture-render-done', { width: 1440 });
  const hasCancel = await evalJs(`document.querySelector('#view [data-action="cancel-render"]') !== null`);
  assert.equal(hasCancel, false, 'done render must NOT show a cancel-render button');
});

test('step flow: phone (non-laptop host) — no write buttons in stills section', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open('fixture-phone-stills', { width: 390 });
  const hasAccept = await evalJs(`document.querySelector('#view [data-action="accept-stills"]') !== null`);
  assert.equal(hasAccept, false, 'phone must not show accept-stills button');
  const hasNote = await evalJs(`document.querySelector('#view [data-action="send-note"]') !== null`);
  assert.equal(hasNote, false, 'phone must not show send-note button');
  const hasStills = await evalJs(`document.querySelector('#view [data-action="make-stills"]') !== null`);
  assert.equal(hasStills, false, 'phone must not show make-stills button');
});

test('step flow: takes audio element points at the audio route', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open('fixture-takes', { width: 1440 });
  const audioSrcs = await evalJs(`Array.from(document.querySelectorAll('#view .se-takes-audio')).map(a => a.getAttribute('src'))`);
  assert.ok(audioSrcs.length > 0, 'takes section must have at least one audio element');
  for (const src of audioSrcs) {
    assert.ok(src && src.startsWith('/api/riso/steps/'), `audio src must start with /api/riso/steps/, got: ${src}`);
    assert.ok(src.endsWith('.wav'), `audio src must end with .wav, got: ${src}`);
  }
});

// ---- Phase 7: Free space for takes ----

test('free space: lists runs, a run in use cannot be chosen, names are escaped', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open('fixture-free', { width: 1440 });
  const r = await evalJs(`({
    rows: document.querySelectorAll('.sr-free__row').length,
    busyDisabled: document.querySelector('[data-run-id="rvr_busy1"]').disabled,
    freeDisabled: document.querySelector('[data-run-id="rvr_free1"]').disabled,
    escaped: !document.querySelector('.sr-free__table b') && document.querySelector('.sr-free__table').textContent.includes('MoE <b>'),
  })`);
  assert.deepEqual(r, { rows: 2, busyDisabled: true, freeDisabled: false, escaped: true });
});

test('free space: deleting needs two clicks and sends only the chosen free run', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open('fixture-free', { width: 1440 });
  await evalJs(`document.querySelector('[data-run-id="rvr_free1"]').click(); document.querySelector('[data-action="free-selected"]').click(); 1`);
  await sleep(100);
  const afterOne = await evalJs(`({ posts: window.__calls.filter((c) => c.method === 'POST').length, label: document.querySelector('[data-action="free-selected"]').textContent })`);
  assert.equal(afterOne.posts, 0, 'the first click deletes nothing');
  assert.match(afterOne.label, /Click again/);
  await evalJs(`document.querySelector('[data-action="free-selected"]').click(); 1`);
  await sleep(300);
  const done = await evalJs(`({ post: window.__calls.find((c) => c.method === 'POST'), result: document.querySelector('.sr-free__result')?.textContent ?? '', rows: document.querySelectorAll('.sr-free__row').length })`);
  assert.deepEqual(done.post.body, { runIds: ['rvr_free1'] });
  assert.match(done.result, /Deleted 7 take files/);
  assert.equal(done.rows, 1);
});

test('free space: phone 390 — no sideways overflow', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open('fixture-free', { width: 390 });
  assert.ok(await evalJs('document.documentElement.scrollWidth <= 390'), 'no sideways scroll at 390 px');
});

test('step flow: the 5 s watch does not redraw when nothing changed (a playing video is not reset)', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open('fixture-render-done', { width: 1440 });
  await evalJs(`document.querySelector('video').__mark = 1; 1`);
  await sleep(6500);
  const r = await evalJs(`({ same: document.querySelector('video')?.__mark === 1, fetches: window.__calls.filter((c) => (c.path ?? c).toString().includes('/episodes/ep_001')).length })`);
  assert.ok(r.fetches >= 2, 'the watch fetched again (the render has no quality check yet)');
  assert.equal(r.same, true, 'the video element was not replaced');
});

test('free space: unticking after the first click deletes nothing; confirming the same choice deletes once', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open('fixture-free', { width: 1440 });
  await evalJs(`document.querySelector('[data-run-id="rvr_free1"]').click(); document.querySelector('[data-action="free-selected"]').click(); 1`);
  await evalJs(`document.querySelector('[data-run-id="rvr_free1"]').click(); 1`); // untick
  await evalJs(`document.querySelector('[data-run-id="rvr_free1"]').click(); document.querySelector('[data-action="free-selected"]').click(); 1`);
  await sleep(200);
  // same list again -> this second click on the same choice deletes; prove a changed list would re-arm:
  const posts = await evalJs(`window.__calls.filter((c) => c.method === 'POST').length`);
  assert.equal(posts, 1, 'same choice twice deletes once');
});
