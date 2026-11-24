// Hallmark A2 (focus): the old teleprompter is a full-screen dialog. Focus moves into it on open, Tab stays inside it, Esc and the close
// button close it, and focus goes back to the button that opened it. It has an accessible name and says it is modal. Space on a focused
// tool button presses that button (it does not also step to the next line). Real keys through the browser; no app server, no network.
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v1-teleprompter-browser.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';

const PUBLIC = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), 'public');
const skip = !locateBrowser() ? 'no browser installed' : false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };

const FIXTURE_HTML = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/css/app.css"></head>'
  + '<body><button id="opener" type="button">Open the prompter</button><script type="module" src="/fixture.js"></script></body></html>';
const FIXTURE_JS = `
import { openTeleprompter } from '/js/views/teleprompter.js';
const pkg = { scenes: [{ narration: 'First line here. Second line here.' }, { narration: 'Third line here.' }] };
window.__close = null;
document.getElementById('opener').addEventListener('click', () => { window.__close = openTeleprompter(pkg); });
window.__ready = true;
`;

function startFixtureServer() {
  const generated = { '/fixture.html': ['text/html', FIXTURE_HTML], '/fixture.js': ['text/javascript', FIXTURE_JS] };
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
      await evalJs('document.getElementById("opener").focus()');
      await evalJs('document.getElementById("opener").click()');
      await sleep(200);
    };
    const KEYS = { ' ': [32, 'Space'], Escape: [27, 'Escape'], Tab: [9, 'Tab'] };
    const press = async (key, modifiers = 0) => {
      const [code, name] = KEYS[key];
      const k = { key, code: name, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code, modifiers };
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...k, ...(key === ' ' ? { text: ' ' } : {}) });
      if (key === ' ') await send('Input.dispatchKeyEvent', { type: 'char', text: ' ', ...k });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
      await sleep(150);
    };
    return { evalJs, open, press, close: async () => { await browser.close().catch(() => {}); server.close(); } };
  })();
  return booting;
}
test.after(async () => { if (booting) await (await booting).close(); });

const ACTIVE_IN = '!!document.activeElement?.closest(".prompter")';
const ACTIVE_ID = 'document.activeElement?.id ?? ""';
const WHERE = 'document.querySelector("[data-where]")?.textContent ?? ""';
const OPEN = '!!document.querySelector(".prompter")';

test('desktop: the dialog has a name and is modal, and focus moves into it on open', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  assert.equal(await evalJs(OPEN), true);
  assert.equal(await evalJs('document.querySelector(".prompter").getAttribute("role")'), 'dialog');
  assert.equal(await evalJs('document.querySelector(".prompter").getAttribute("aria-modal")'), 'true');
  assert.equal(await evalJs('document.querySelector(".prompter").getAttribute("aria-label")'), 'Teleprompter');
  assert.equal(await evalJs(ACTIVE_IN), true, 'focus is inside the dialog');
});

test('desktop: Esc closes it and focus goes back to the button that opened it', { skip }, async () => {
  const { evalJs, open, press } = await boot();
  await open({ width: 1440 });
  await press('Escape');
  assert.equal(await evalJs(OPEN), false);
  assert.equal(await evalJs(ACTIVE_ID), 'opener');
});

test('desktop: Tab does not leave the dialog', { skip }, async () => {
  const { evalJs, open, press } = await boot();
  await open({ width: 1440 });
  await press('Tab');
  assert.equal(await evalJs(ACTIVE_IN), true);
  await press('Tab', 8);
  assert.equal(await evalJs(ACTIVE_IN), true);
  assert.equal(await evalJs('document.getElementById("opener") === document.activeElement'), false);
});

test('desktop: Space still steps to the next line', { skip }, async () => {
  const { evalJs, open, press } = await boot();
  await open({ width: 1440 });
  assert.match(await evalJs(WHERE), /line 1 of 3/);
  await press(' ');
  assert.match(await evalJs(WHERE), /line 2 of 3/);
});

test('phone 390: Tab stays on the tool buttons, Space on the Close button closes (no extra step), focus returns to the opener', { skip }, async () => {
  const { evalJs, open, press } = await boot();
  await open({ width: 390 });
  assert.equal(await evalJs(ACTIVE_IN), true);
  await press('Tab');
  assert.equal(await evalJs('document.activeElement?.dataset?.act ?? ""'), 'back', 'the first tool button');
  await press('Tab', 8);
  assert.equal(await evalJs('document.activeElement?.dataset?.act ?? ""'), 'close', 'Shift+Tab on the first wraps to the last tool button');
  await press('Tab');
  assert.equal(await evalJs('document.activeElement?.dataset?.act ?? "none"'), 'back', 'Tab on the last one wraps to the first');
  await evalJs('document.querySelector("[data-act=close]").focus()');
  await press(' ');
  assert.equal(await evalJs(OPEN), false, 'Space on Close closes');
  assert.equal(await evalJs(ACTIVE_ID), 'opener');
});

test('phone 390: Space on the Back button does not also step forward', { skip }, async () => {
  const { evalJs, open, press } = await boot();
  await open({ width: 390 });
  await evalJs('document.querySelector("[data-act=bigger]").focus()');
  await press(' ');
  assert.match(await evalJs(WHERE), /line 1 of 3/, 'the Bigger button was pressed; the line did not move');
});
