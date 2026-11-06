// R4-V2 P3-B1 browser test (integration worktree only; the merge captain runs it): the problems band against the numbers of
// plan 3.1: first child of the page, closed on every load, <= 110 px tall at 1440 and <= 170 px at 390 (v5 measured 94 / 168),
// on a phone at most 3 rows plus "Show all N" (and nothing is dropped from the page), hidden at 0 rows, Details opens the
// explanations with aria-expanded in step. The page is a fixture drawn with the real primitives and stylesheet; no app server.
// Run (PowerShell, from the integration worktree): node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-problems-band-browser.test.js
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
const MAX_DESKTOP = 110;
const MAX_PHONE = 170;

const FIXTURE_HTML = '<!doctype html><html lang="en" data-look="reelpop" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/v2/css/fixture.css"></head><body><main id="view" data-kind="v2"></main><div id="announce-polite"></div><div id="alert-region"></div><script type="module" src="/fixture.js"></script></body></html>';
// ?rows=N draws N problems after a page header; the band is the first child, as on Today.
const FIXTURE_JS = `
import { problemsBand, bindProblemsBand } from '/v2/ui/problems-band.js';
import { pageHeader } from '/v2/ui/page-header.js';
const n = Number(new URLSearchParams(location.search).get('rows') ?? 3);
const rows = Array.from({ length: n }, (_, i) => ({ severity: i % 2 ? 'warning' : 'danger', icon: 'alert', short: 'Problem number ' + (i + 1) + ' needs a fix', detail: 'This is the longer explanation for problem ' + (i + 1) + ', shown only behind Details.', button: { label: 'Fix', action: 'fix' + (i + 1) } }));
document.getElementById('view').innerHTML = String(problemsBand({ rows, jobsLine: '3 jobs failed in the last 24 h' })) + String(pageHeader({ strip: 'Today', title: 'Your videos', accentWord: 'videos' }));
bindProblemsBand(document);
window.__ready = true;
`;

function startFixtureServer() {
  const v2css = fs.readFileSync(path.join(PUBLIC, 'v2', 'css', 'v2.css'), 'utf8');
  // the captain adds the primitives import to v2.css; until then the fixture adds it so the page is the real thing
  const cssText = v2css.includes('components/primitives.css') ? v2css : v2css.replace(/(@layer [^;]+;)/, "$1\n@import url('./components/primitives.css') layer(components);");
  const generated = { '/fixture.html': ['text/html', FIXTURE_HTML], '/fixture.js': ['text/javascript', FIXTURE_JS], '/v2/css/fixture.css': ['text/css', cssText] };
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
    /** Loads the fixture with `rows` problems at `width` px (a phone width gets touch emulation) and waits for the draw. */
    const open = async ({ rows, width }) => {
      await send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 600 });
      await send('Page.navigate', { url: `${base}/fixture.html?n=${Math.random()}&rows=${rows}` });
      for (let i = 0; i < 100; i += 1) {
        if (await evalJs('window.__ready === true').catch(() => false)) break;
        await sleep(150);
      }
      assert.equal(await evalJs('window.__ready === true'), true, 'the fixture page drew');
      await sleep(300);
    };
    return { evalJs, open, close: async () => { await browser.close().catch(() => {}); server.close(); } };
  })();
  return booting;
}
test.after(async () => { if (booting) await (await booting).close(); });

const bandHeight = 'Math.round(document.getElementById("pband").getBoundingClientRect().height)';
const visibleItems = '[...document.querySelectorAll("#pband .pitem")].filter((el) => el.getBoundingClientRect().height > 0).length';

test('desktop 1440: the band is the first child of the page, closed, and at most 110 px tall', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ rows: 3, width: 1440 });
  assert.equal(await evalJs('document.getElementById("view").firstElementChild.id'), 'pband', 'first child of the page (X4)');
  assert.equal(await evalJs('document.getElementById("pband").dataset.open'), 'false');
  assert.equal(await evalJs('document.querySelector("#pband .pband-tog").getAttribute("aria-expanded")'), 'false');
  const h = await evalJs(bandHeight);
  assert.ok(h <= MAX_DESKTOP, `band is ${h} px tall at 1440 (limit ${MAX_DESKTOP}, v5 measured 94)`);
  assert.equal(await evalJs(visibleItems), 3);
  assert.equal(await evalJs('getComputedStyle(document.querySelector("#pband .pi-s")).display'), 'none', 'explanations are behind Details');
});

test('phone 390: 3 problems fit in 170 px; 5 problems show 3 rows and "Show all 5", and nothing is dropped from the page', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ rows: 3, width: 390 });
  const h3 = await evalJs(bandHeight);
  assert.ok(h3 <= MAX_PHONE, `band is ${h3} px tall at 390 (limit ${MAX_PHONE}, v5 measured 168)`);
  await open({ rows: 5, width: 390 });
  assert.equal(await evalJs(visibleItems), 3, 'a phone shows 3 rows');
  assert.equal(await evalJs('document.querySelectorAll("#pband .pitem").length'), 5, 'all 5 are in the page');
  assert.equal(await evalJs('document.querySelector("#pband .pband-all").textContent.trim()'), 'Show all 5');
  assert.equal(await evalJs('getComputedStyle(document.querySelector("#pband .pband-all")).display !== "none"'), true);
  const h5 = await evalJs(bandHeight);
  assert.ok(h5 <= MAX_PHONE, `band with 5 problems is ${h5} px tall at 390 (limit ${MAX_PHONE})`);
  await evalJs('document.querySelector("#pband .pband-all").click()');
  assert.equal(await evalJs(visibleItems), 5, 'Show all reveals every problem');
  assert.equal(await evalJs('document.querySelector("#pband .pband-all").getAttribute("aria-expanded")'), 'true');
});

test('Details opens the explanations and keeps aria-expanded in step; a new load is closed again', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ rows: 3, width: 1440 });
  await evalJs('document.querySelector("#pband .pband-tog").click()');
  assert.equal(await evalJs('document.getElementById("pband").dataset.open'), 'true');
  assert.equal(await evalJs('document.querySelector("#pband .pband-tog").getAttribute("aria-expanded")'), 'true');
  assert.equal(await evalJs('getComputedStyle(document.querySelector("#pband .pi-s")).display'), 'block');
  assert.equal(await evalJs('document.querySelector("#pband .pband-tog").firstChild.textContent'), 'Hide details');
  await open({ rows: 3, width: 1440 });
  assert.equal(await evalJs('document.getElementById("pband").dataset.open'), 'false', 'closed on every load');
});

test('0 problems: no band at all', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ rows: 0, width: 1440 });
  assert.equal(await evalJs('document.getElementById("pband")'), null);
  assert.equal(await evalJs('document.getElementById("view").firstElementChild.tagName'), 'HEADER');
});
