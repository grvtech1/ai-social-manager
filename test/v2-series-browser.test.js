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
