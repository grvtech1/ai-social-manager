// App v5 W1.3: the first screen. With 3 setup rows the card's main button stays above the fold (390x844 and 1440x900),
// setup is said ONCE, by the chip in the top bar, until its list is opened (mouse or keyboard), and a blocking row makes the chip stronger.
// Real headless browser (src/media/cdp.js) on a server with a throw-away data folder; /api/preflight is answered by the test.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SESSION_COOKIE } from '../src/web/session.js';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const skip = !locateBrowser() ? 'no browser installed' : false;

const ROWS = Object.freeze([
  { id: 'disk', level: 'warn', message: 'Your disk is nearly full, so new videos may fail to save.', fix: 'Free some space on the main drive, then try again.' },
  { id: 'voice', level: 'warn', message: 'The voice for your videos is not set up yet, so a video cannot get its sound.', fix: 'Open Settings and set the voice up.' },
  { id: 'account', level: 'block', message: 'No account is connected, so a finished video cannot be posted anywhere.', fix: 'Connect an account in Settings.' },
]);

describe('v5 first screen in the browser', { skip }, () => {
  let child;
  let browser;
  let send;
  let base;
  let checks = ROWS;
  const dataDir = process.env.ASM_DATA_DIR;

  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text}: ${r.exceptionDetails.exception?.description ?? ''}`);
    return r.result.value;
  };
  const wait = async (expression, ms = 20_000) => {
    const end = Date.now() + ms;
    for (;;) {
      if (await evalJs(expression).catch(() => false)) return;
      if (Date.now() > end) throw new Error(`Timed out: ${expression}`);
      await sleep(150);
    }
  };
  const open = async (width, height, rows = ROWS) => {
    checks = rows;
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: `${base}/` });
    await wait('document.readyState === "complete" && document.querySelectorAll(".dy").length === 7 && !document.getElementById("view").hasAttribute("aria-busy")');
    await wait(rows.length ? 'document.querySelector(".top .needs") !== null' : 'document.querySelector("#now-h") !== null');
    await sleep(300); // fonts
  };
  const press = async (key, code, vk, text) => {
    const common = { key, code, windowsVirtualKeyCode: vk };
    await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...common, ...(text ? { text } : {}) });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...common });
  };
  const bottomOf = (selector) => evalJs(`Math.round(document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().bottom)`);

  before(async () => {
    const port = 23900 + Math.floor(Math.random() * 40) * 2;
    base = `http://127.0.0.1:${port}`;
    child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], {
      cwd: root, stdio: 'ignore',
      env: { ...process.env, ASM_PORT: String(port), ASM_SHARE_PORT: String(port + 1), ASM_DATA_DIR: dataDir, ASM_NO_WORKER: '1', ASM_OFFLINE: '1', ASM_DISABLE_WHISPER: '1', ASM_NO_MODEL_DOWNLOADS: '1' },
    });
    for (let i = 0; i < 80; i += 1) {
      try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* starting */ }
      await sleep(300);
    }
    const key = fs.readFileSync(path.join(dataDir, 'session.key'), 'utf8').trim();
    browser = await launchBrowser({ width: 1440, height: 900 });
    const { cdp } = browser;
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    send = (m, p = {}) => cdp.send(m, p, sessionId);
    cdp.on('Fetch.requestPaused', (p) => {
      const body = Buffer.from(JSON.stringify({ ok: true, data: { checks }, error: null })).toString('base64');
      send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body }).catch(() => {});
    });
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');
    await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/preflight*' }] });
    await send('Network.setCookie', { name: SESSION_COOKIE, value: key, url: base, httpOnly: true, sameSite: 'Strict' });
    await send('Network.setCookie', { name: 'ui', value: '3', url: base, httpOnly: true, sameSite: 'Strict' });
  });

  after(async () => {
    await browser?.close().catch(() => {});
    child?.kill();
    await sleep(800);
  });

  for (const [width, height] of [[390, 844], [1440, 900]]) {
    it(`at ${width}x${height} with 3 setup rows: said once, in the top bar, and the card with its main button is above the fold`, async (t) => {
      await open(width, height);
      const button = await bottomOf('.hnow .btn.y, #prompt .btn');
      t.diagnostic(`main button bottom y=${button} (screen ${height} px)`);
      assert.equal(await evalJs('(document.body.innerText.match(/Setup/g) ?? []).length'), 1, 'said once');
      assert.match(await evalJs('document.querySelector(".top .needs").textContent.trim()'), /^Setup: 3 to do, 1 blocks making videos$/);
      assert.ok(await evalJs('document.querySelector(".top .needs").getBoundingClientRect().height >= 44'), 'a touch target of at least 44 px');
      assert.equal(await evalJs('document.querySelector(".top .needs .sr").getBoundingClientRect().width <= 1'), true, 'the spoken part takes no room');
      assert.equal(await evalJs('document.querySelectorAll(".band-row").length'), 3, 'the rows are in the page');
      assert.equal(await evalJs('[...document.querySelectorAll(".band-row")].some((e) => e.checkVisibility())'), false, 'but hidden until the chip is opened');
      assert.ok(button <= height, `the main button (an empty Home: the one of the new video box) ends at ${button}`);
      assert.equal(await evalJs('document.documentElement.scrollWidth <= innerWidth'), true, 'no sideways scroll');
    });
  }

  it('the chip opens the list from the keyboard, shows focus, and lists every row with its fix; closing it gives the chip the focus back', async () => {
    await open(1440, 900);
    await evalJs('document.querySelector(".top .needs").focus()');
    assert.equal(await evalJs('getComputedStyle(document.activeElement).outlineStyle !== "none" && parseFloat(getComputedStyle(document.activeElement).outlineWidth) > 0'), true, 'focus is visible');
    assert.equal(await evalJs('document.querySelector("#preflight").open'), false);
    await press('Enter', 'Enter', 13, '\r');
    await wait('document.querySelector("#preflight").open === true');
    const shown = await evalJs('[...document.querySelectorAll(".band-row")].map((e) => e.innerText.replace(/\\s+/g, " ").trim())');
    assert.equal(shown.length, 3);
    for (const r of ROWS) assert.ok(shown.some((s) => s.includes(r.message) && s.includes(r.fix)), `row shown: ${r.message}`);
    assert.ok(shown[0].includes(ROWS[2].message), 'the blocking row is first');
    await press(' ', 'Space', 32, ' ');
    await wait('document.querySelector("#preflight").open === false && document.activeElement.classList.contains("needs")');
  });

  it('at 390 an opened row has its fix under its message, and nothing sticks out', async () => {
    await open(390, 844);
    await evalJs('document.querySelector(".top .needs").click()');
    const stacked = await evalJs('[...document.querySelectorAll(".band-row")].map((e) => e.querySelector(".fix").getBoundingClientRect().top >= e.querySelector("b").getBoundingClientRect().bottom - 1)');
    assert.deepEqual(stacked, [true, true, true]);
    const past = await evalJs('[...document.querySelectorAll(".band *")].filter((e) => e.getClientRects().length && (e.getBoundingClientRect().right > 390.5 || e.getBoundingClientRect().left < -0.5)).map((e) => e.className)');
    assert.deepEqual(past, []);
  });

  it('a blocking row makes the chip stronger than warnings alone; no rows means no chip', async () => {
    await open(1440, 900);
    assert.match(await evalJs('document.querySelector(".top .needs").className'), /\bblock\b/);
    const strong = await evalJs('parseFloat(getComputedStyle(document.querySelector(".top .needs")).borderTopWidth)');
    await open(1440, 900, ROWS.slice(0, 2));
    assert.doesNotMatch(await evalJs('document.querySelector(".top .needs").className'), /\bblock\b/);
    assert.match(await evalJs('document.querySelector(".top .needs").textContent.trim()'), /^Setup: 2 to do$/);
    assert.ok(strong > await evalJs('parseFloat(getComputedStyle(document.querySelector(".top .needs")).borderTopWidth)'), 'the blocking chip has a thicker edge');
    await open(1440, 900, []);
    assert.equal(await evalJs('document.querySelector(".top .needs")'), null);
    assert.equal(await evalJs('document.getElementById("preflight")'), null);
  });

  it('the top bar "needs you" link opens the list', async () => {
    await open(1440, 900);
    await wait('document.querySelector(".chip.needs") !== null');
    await evalJs('document.querySelector(".chip.needs").click()');
    await wait('document.querySelector("#preflight").open === true');
  });

  it('the link works from another screen too: it goes to Home and opens the list there', async () => {
    await open(1440, 900);
    await evalJs('location.hash = "#/videos"');
    await wait('document.querySelector("#videos-slot") !== null && document.querySelector(".chip.needs") !== null');
    await evalJs('document.querySelector(".chip.needs").click()');
    await wait('document.querySelector("#preflight")?.open === true');
    assert.equal(await evalJs('document.activeElement.classList.contains("band-chip")'), true);
  });
});
