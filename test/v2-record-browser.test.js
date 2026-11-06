// R4-V2 P6.5 browser test for recording mode (written and syntax-checked by the builder; the merge captain runs it in the integration worktree).
// The real record route and the real stylesheet draw a 6-line Hinglish script and the plan's gates are measured:
// Space = next line, Left = previous line, Esc = back to the video page; exactly ONE primary button on every screen; the bars and the rail are
// hidden (the CSS on :root[data-route="record"]); the line is 44/56 type on a laptop; at 390 the page is <= 1,000 px tall (v4: 924), nothing
// scrolls sideways and every button is 44 px. No app server, no network. Run (PowerShell, integration worktree):
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-record-browser.test.js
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
const LIMIT = { pagePhone: 1000, target: 44, bigPx: 44, bigLine: 56 };

// The shell bars are in the fixture so the test proves the CSS hides them. The route is the real one; only the data is a fixture.
const FIXTURE_HTML = '<!doctype html><html lang="en" data-look="reelpop" data-theme="light" data-route="record"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/v2/css/fixture.css"></head><body><nav class="tabbar">Tabs</nav><header class="topbar">Top</header><nav class="bottomnav">Bottom</nav><main id="view" data-kind="v2" tabindex="-1"></main><div id="announce-polite"></div><div id="alert-region"></div><script type="module" src="/fixture.js"></script></body></html>';

const FIXTURE_JS = `
import { render } from '/v2/features/record/record.route.js';
const qs = new URLSearchParams(location.search);
const lines = ['Claude ko kya yaad hai, ye ek minute mein check karo.', 'Settings kholo, phir Memory par jao.', 'Wahan jo likha hai wo sab tumhare baare mein hai.', 'Kuch galat ho to ek click mein hata do.', 'Ye sab free hai, aur 30 second lagte hain.', 'Try karo aur batao kya mila.'];
window.__went = [];
history.replaceState(null, '', '#/record/v1');
const page = document.createElement('div');
await render(page, ['v1'], {}, {
  load: async () => ({ item: { id: 'v1', title: 'Claude memory check', language: 'hinglish' }, version: { package: { scenes: lines.map((narration) => ({ narration })) } } }),
  wake: async () => ({ release: async () => {} }), go: (h) => { window.__went.push(h); },
});
document.getElementById('view').append(page);
window.__ready = true;
`;

function startFixtureServer() {
  const v2css = fs.readFileSync(path.join(PUBLIC, 'v2', 'css', 'v2.css'), 'utf8');
  // the captain adds the record.css import to v2.css; until then the fixture adds it so the page is the real thing
  const cssText = v2css.includes('features/record.css') ? v2css : `${v2css}\n@import url('./features/record.css') layer(features);`;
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
    const open = async ({ width = 1440 } = {}) => {
      await send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 600 });
      await send('Page.navigate', { url: `${base}/fixture.html?n=${Math.random()}` });
      for (let i = 0; i < 100; i += 1) {
        if (await evalJs('window.__ready === true').catch(() => false)) break;
        await sleep(150);
      }
      assert.equal(await evalJs('window.__ready === true'), true, 'the fixture page drew');
      await sleep(300);
    };
    // A real key press (not a synthetic event): Input.dispatchKeyEvent goes through the browser's own key handling, so Space on a focused button really clicks.
    const KEYS = { ' ': [32, 'Space'], ArrowLeft: [37, 'ArrowLeft'], Escape: [27, 'Escape'], Tab: [9, 'Tab'] };
    const press = async (key) => {
      const [code, name] = KEYS[key];
      const base = { key, code: name, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code };
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base, ...(key === ' ' ? { text: ' ' } : {}) });
      if (key === ' ') await send('Input.dispatchKeyEvent', { type: 'char', text: ' ', ...base });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
      await sleep(150);
    };
    return { evalJs, open, press, close: async () => { await browser.close().catch(() => {}); server.close(); } };
  })();
  return booting;
}
test.after(async () => { if (booting) await (await booting).close(); });

const LINE = 'document.querySelector(".pp-rec__line")?.textContent ?? ""';
const COUNT = 'document.querySelector(".pp-rec__count")?.textContent ?? ""';
const PRIMARY = 'document.querySelectorAll("#view .btn-primary").length';

test('desktop 1440: the first line is 44/56 type, the counter and the film (one frame per line) show, exactly one primary button, the bars are hidden', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  assert.match(await evalJs(LINE), /^Claude ko kya yaad hai/);
  assert.equal(await evalJs(COUNT), 'Line 1 of 6');
  assert.equal(await evalJs('document.querySelectorAll(".pp-rec__frame").length'), 6);
  assert.equal(await evalJs('document.querySelectorAll(".pp-rec__frame.is-now").length'), 1);
  assert.equal(await evalJs(PRIMARY), 1, 'one primary button');
  assert.match(await evalJs('document.querySelector("#view .btn-primary").textContent'), /Next line/);
  assert.equal(await evalJs('document.querySelectorAll("#view h1").length'), 1);
  assert.equal(await evalJs('getComputedStyle(document.querySelector(".pp-rec__line")).fontSize'), `${LIMIT.bigPx}px`);
  assert.equal(await evalJs('getComputedStyle(document.querySelector(".pp-rec__line")).lineHeight'), `${LIMIT.bigLine}px`);
  assert.equal(await evalJs('document.querySelector(".pp-rec__line").getAttribute("lang")'), 'hi-Latn', 'a Hinglish line is marked');
  for (const bar of ['.tabbar', '.topbar', '.bottomnav']) assert.equal(await evalJs(`getComputedStyle(document.querySelector("${bar}")).display`), 'none', `${bar} is hidden on the recording route`);
});

test('Space goes to the next line, Left goes back, Esc leaves to the video page', { skip }, async () => {
  const { evalJs, open, press } = await boot();
  await open({ width: 1440 });
  await press(' ');
  assert.equal(await evalJs(COUNT), 'Line 2 of 6');
  assert.match(await evalJs(LINE), /^Settings kholo/);
  await press(' ');
  assert.equal(await evalJs(COUNT), 'Line 3 of 6', 'the second Space works too, with the Next button focused after a repaint');
  await press('ArrowLeft');
  assert.equal(await evalJs(COUNT), 'Line 2 of 6');
  await press('Escape');
  assert.deepEqual(await evalJs('window.__went'), ['#/videos/v1']);
});

test('Space moves exactly ONE line even when the Next button has the focus (the key and the click are not both taken)', { skip }, async () => {
  const { evalJs, open, press } = await boot();
  await open({ width: 1440 });
  await evalJs('document.querySelector("[data-action=next]").focus()');
  await press(' ');
  assert.equal(await evalJs(COUNT), 'Line 2 of 6');
});

test('after the last line: "That was the last line", one primary "Add the takes" to the takes tab', { skip }, async () => {
  const { evalJs, open, press } = await boot();
  await open({ width: 1440 });
  for (let i = 0; i < 6; i += 1) await press(' ');
  assert.match(await evalJs('document.querySelector(".pp-rec__done").textContent'), /That was the last line/);
  assert.equal(await evalJs(PRIMARY), 1);
  assert.equal(await evalJs('document.querySelector("#view .btn-primary").getAttribute("href")'), '#/videos/v1?tab=takes');
  assert.equal(await evalJs('document.querySelectorAll(".pp-rec__frame.is-done").length'), 6, 'the film is complete');
  await press('ArrowLeft');
  assert.equal(await evalJs(COUNT), 'Line 6 of 6');
});

test('phone 390: the page is <= 1,000 px tall, no sideways overflow, every button is 44 px, the hint is not shown', { skip }, async () => {
  const { evalJs, open, press } = await boot();
  await open({ width: 390 });
  for (let step = 0; step < 7; step += 1) {
    const page = await evalJs('document.documentElement.scrollHeight');
    assert.ok(page <= LIMIT.pagePhone, `step ${step}: the page is ${page} px tall at 390 (limit ${LIMIT.pagePhone}, v4 924)`);
    assert.equal(await evalJs('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), true, `step ${step}: no sideways overflow`);
    assert.equal(await evalJs(`[...document.querySelectorAll("#view .btn")].filter((el) => el.getBoundingClientRect().height > 0 && el.getBoundingClientRect().height < ${LIMIT.target}).length`), 0, `step ${step}: every button is 44 px`);
    assert.equal(await evalJs(PRIMARY), 1, `step ${step}: one primary`);
    await press(' ');
  }
  assert.equal(await evalJs('getComputedStyle(document.querySelector(".pp-rec__hint")).display'), 'none');
});
