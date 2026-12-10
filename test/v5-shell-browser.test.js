// App v5 P1A: the v5 Home in a real browser (src/media/cdp.js, headless Edge/Chrome) on a server with a throw-away data folder.
// Checks: no CSP violation or script error, the 6 looks and 4 columns in one row at 1440 and 1280, no wrapped or overflowing
// button, Tab order, the preflight band hidden when /api/preflight fails, and the prompt starting a real script job.
// Screenshots (only when V5_SHOTS_DIR is set): home-1440.png and home-1280.png, full page. V5_SHOTS_DATA may point at a
// throw-away copy of a data folder (never the live one) so the shots show real numbers.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ensureDataDirs, paths } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { createContentItem } from '../src/content/store.js';
import { SESSION_COOKIE } from '../src/web/session.js';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = process.env.V5_SHOTS_DIR ?? '';
const DATA = process.env.V5_SHOTS_DATA ? path.resolve(process.env.V5_SHOTS_DATA) : null;
const skip = !locateBrowser() ? 'no browser installed' : false;

describe('v5 Home in the browser', { skip }, () => {
  let child;
  let browser;
  let send;
  let base;
  const errors = [];

  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text}: ${r.exceptionDetails.exception?.description ?? ''}`);
    return r.result.value;
  };
  const wait = async (expression, ms = 20_000) => {
    const end = Date.now() + ms;
    for (;;) {
      if (await evalJs(expression).catch(() => false)) return;
      if (Date.now() > end) throw new Error(`Timed out: ${expression}\nPage: ${await evalJs('document.body?.innerText?.slice(0, 300)').catch(() => '')}`);
      await sleep(150);
    }
  };
  const open = async (width, height) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: `${base}/` });
    await wait('document.readyState === "complete" && document.querySelectorAll(".col").length === 4 && !document.getElementById("view").hasAttribute("aria-busy")');
    await sleep(400); // the preflight answer and the fonts
  };
  const press = async (key, code, vk, shift = false) => {
    const common = { key, code, windowsVirtualKeyCode: vk, modifiers: shift ? 8 : 0 };
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...common });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...common });
  };

  before(async () => {
    let dataDir = DATA;
    if (!dataDir) {
      ensureDataDirs();
      dataDir = paths.data;
      const db = openDatabase(path.join(dataDir, 'app.db'));
      for (const [title, state] of [['First idea for a video', 'idea'], ['A script that is ready', 'scripted'], ['A video to check', 'rendered'], ['Approved and ready', 'approved'], ['Already posted video', 'published']]) {
        createContentItem(db, { title, series: 'ai-in-30', pillar: 'tutorial', state });
      }
      db.close();
    }
    const port = 23000 + Math.floor(Math.random() * 400) * 2;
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
    cdp.on('Runtime.exceptionThrown', (p) => errors.push(`exception: ${p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text}`));
    cdp.on('Fetch.requestPaused', (p) => {
      send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 503, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: Buffer.from('{"ok":false,"data":null,"error":{"code":"down","message":"down"}}').toString('base64') }).catch(() => {});
    });
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');
    await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__csp = []; document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(e.violatedDirective + " " + e.blockedURI));' });
    await send('Network.setCookie', { name: SESSION_COOKIE, value: key, url: base, httpOnly: true, sameSite: 'Strict' });
    await send('Network.setCookie', { name: 'ui', value: '3', url: base, httpOnly: true, sameSite: 'Strict' });
  });

  after(async () => {
    await browser?.close().catch(() => {});
    child?.kill();
    await sleep(800);
  });

  for (const [width, height] of [[1440, 900], [1280, 800]]) {
    it(`at ${width}: the v5 shell, no CSP violation or error, looks and columns in one row, no wrapped button`, async () => {
      await open(width, height);
      assert.equal(await evalJs('document.querySelector("link[href=\'/v5/css/home.css\']") !== null'), true, 'the v5 shell');
      assert.equal(await evalJs('document.querySelector("link[href*=\'/v2/css\']")'), null, 'no v2 CSS');
      assert.deepEqual(await evalJs('window.__csp'), []);
      assert.deepEqual(errors, []);
      assert.equal(await evalJs('document.querySelector("h1").textContent'), "What's your next video about?");
      assert.equal(await evalJs('document.querySelectorAll(".lk").length'), 6);
      assert.equal(await evalJs('new Set([...document.querySelectorAll(".lk")].map((e) => Math.round(e.getBoundingClientRect().top))).size'), 1, 'looks in one row');
      assert.equal(await evalJs('new Set([...document.querySelectorAll(".col")].map((e) => Math.round(e.getBoundingClientRect().top))).size'), 1, 'columns in one row');
      assert.equal(await evalJs('document.documentElement.scrollWidth <= innerWidth'), true, 'no sideways scroll');
      const overflow = await evalJs('[...document.querySelectorAll("button, .chip, .tag, .kbd, .ch b")].filter((e) => e.offsetParent && (e.scrollWidth > e.clientWidth + 1 || e.getClientRects().length > 1)).map((e) => e.textContent.trim())');
      assert.deepEqual(overflow, [], 'no wrapped or cut button, chip or tag');
      const lookImgs = await evalJs('Promise.all(["face","d3a","scr","riso","clip"].map((n) => fetch("/v5/looks/" + n + ".jpg").then((r) => r.status)))');
      assert.deepEqual(lookImgs, [200, 200, 200, 200, 200]);
      const counts = await evalJs('[...document.querySelectorAll(".col .ct")].map((e) => Number(e.textContent)).reduce((a, b) => a + b, 0)');
      assert.equal(await evalJs('document.querySelector("h2.sec + .board") ? Number(document.querySelectorAll("h2.sec")[1].querySelector("span").textContent.match(/\\d+/)[0]) : -1'), counts, 'the column counts add up to the total');
      const band = await evalJs('document.querySelectorAll("#preflight .band-row").length');
      const chip = await evalJs('document.querySelector(".chip.needs")?.textContent ?? ""');
      assert.equal(chip ? Number(chip.match(/\d+/)[0]) : 0, band, 'the chip counts the band rows');
      if (SHOTS) {
        fs.mkdirSync(SHOTS, { recursive: true });
        const full = await evalJs('document.documentElement.scrollHeight');
        const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width, height: Math.max(height, full), scale: 1 } });
        fs.writeFileSync(path.join(SHOTS, `home-${width}.png`), Buffer.from(shot.data, 'base64'));
      }
    });
  }

  it('at 390 (phone): no sideways scroll, nothing past the edge, no overlap, videos stacked, 2 looks per row', async () => {
    await open(390, 844);
    assert.equal(await evalJs('document.documentElement.scrollWidth <= 390'), true, `no sideways scroll (page is ${await evalJs('document.documentElement.scrollWidth')} px)`);
    const past = await evalJs('[...document.querySelectorAll(".top *, .band *, .looks *, .board *")].filter((e) => e.getClientRects().length && (e.getBoundingClientRect().right > 390.5 || e.getBoundingClientRect().left < -0.5)).map((e) => e.className + ":" + e.textContent.trim().slice(0, 20))');
    assert.deepEqual(past, [], 'nothing in the top bar, band, looks or board sticks out of the screen');
    const clipped = await evalJs('[...document.querySelectorAll(".lk .tag, .vi .chip, .top .chip, .ch b, .vi b")].filter((e) => e.offsetParent && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.trim())');
    assert.deepEqual(clipped, [], 'no chip or title is cut');
    assert.equal(await evalJs('getComputedStyle(document.querySelector(".kbd")).display'), 'none', 'the Ctrl K hint is hidden');
    const rects = await evalJs('(() => { const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; }; return { search: r(".search"), tr: r(".top .tr"), brand: r(".brand") }; })()');
    const hit = (a, b) => a && b && a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
    assert.equal(hit(rects.search, rects.tr), false, 'search and the needs pill do not overlap');
    assert.equal(hit(rects.brand, rects.tr), false, 'brand and the needs pill do not overlap');
    assert.ok(rects.search[2] - rects.search[0] > 300, 'the search box is wide enough to type in');
    assert.equal(await evalJs('new Set([...document.querySelectorAll(".col")].map((e) => Math.round(e.getBoundingClientRect().top))).size'), 4, 'one video column per row');
    assert.ok(await evalJs('[...document.querySelectorAll(".col")].every((e) => e.getBoundingClientRect().width > 300)'), 'each column is full width');
    assert.equal(await evalJs('new Set([...document.querySelectorAll(".lk")].map((e) => Math.round(e.getBoundingClientRect().left))).size'), 2, '2 looks per row');
    assert.equal(await evalJs('(() => { const t = document.querySelector(".txtcard > span"); const g = document.querySelector(".txtcard .tag"); if (!t || !g) return true; const a = t.getBoundingClientRect(); const b = g.getBoundingClientRect(); return a.bottom <= b.top + 0.5; })()'), true, 'the sample text sits above its chip');
    const stacked = await evalJs('[...document.querySelectorAll(".band-row")].filter((e) => e.querySelector(".fix")).every((e) => e.querySelector(".fix").getBoundingClientRect().top >= e.querySelector("b").getBoundingClientRect().bottom - 1)');
    assert.equal(stacked, true, 'a banner fix sits under its message');
    assert.equal(await evalJs('(() => { const h = document.querySelector("h2.sec"); const s = h.querySelector("span"); const r = document.createRange(); r.selectNodeContents(h.firstChild); return s.getBoundingClientRect().top >= r.getBoundingClientRect().bottom - 1; })()'), true, 'the heading note sits under the heading');
    assert.deepEqual(errors, []);
    if (SHOTS) {
      fs.mkdirSync(SHOTS, { recursive: true });
      const full = await evalJs('document.documentElement.scrollHeight');
      const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: 390, height: Math.max(844, full), scale: 1 } });
      fs.writeFileSync(path.join(SHOTS, 'home-390.png'), Buffer.from(shot.data, 'base64'));
    }
  });

  it('Tab order: skip link, search, (needs chip), topic, Write the script, then the board', async () => {
    await open(1440, 900);
    const seen = [];
    for (let i = 0; i < 6; i += 1) {
      await press('Tab', 'Tab', 9);
      seen.push(await evalJs('(() => { const e = document.activeElement; const r = e.getBoundingClientRect(); return (e.id || e.className || e.tagName) + (r.width > 0 && r.height > 0 ? "" : " (hidden)"); })()'));
    }
    const order = seen.filter((s) => s !== 'chip warn needs');
    assert.deepEqual(order.slice(0, 4), ['skip', 'search', 'topic', 'btn k'], seen.join(' > '));
    assert.ok(!seen.some((s) => s.endsWith('(hidden)')), seen.join(' > '));
  });

  it('the preflight band is hidden when /api/preflight fails', async () => {
    await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/preflight*' }] });
    try {
      await open(1440, 900);
      assert.equal(await evalJs('document.getElementById("preflight")'), null);
      assert.equal(await evalJs('document.querySelector(".chip.needs")'), null);
      assert.equal(await evalJs('document.querySelectorAll(".lk").length'), 6, 'the page still works');
    } finally {
      await send('Fetch.disable');
    }
  });

  it('the prompt: a short topic is refused in words; a good one starts a real script (POST /api/topics, then /produce)', async () => {
    await open(1440, 900);
    await evalJs('document.getElementById("topic").focus()');
    await press('Enter', 'Enter', 13);
    await wait('document.querySelector(".say.bad")?.textContent === "Write a topic of 5 to 120 characters."');
    const title = `Browser test topic ${Date.now()}`;
    await send('Input.insertText', { text: title });
    await press('Enter', 'Enter', 13);
    await wait(`document.querySelector(".say")?.textContent.startsWith('Writing the script for "${title}"')`);
    assert.equal(await evalJs('document.getElementById("topic").value'), '');
    await wait(`[...document.querySelectorAll(".col")][0].textContent.includes(${JSON.stringify(title)})`);
    const item = await evalJs(`fetch("/api/content").then((r) => r.json()).then((j) => j.data.find((i) => i.title === ${JSON.stringify(title)}) ?? null)`);
    assert.ok(item, 'a content item was made');
    assert.deepEqual(errors, []);
  });

  it('the top-bar search filters My videos by title', async () => {
    await open(1440, 900);
    await evalJs('document.getElementById("search").focus()');
    await send('Input.insertText', { text: 'zzz-no-such-video' });
    await wait('document.querySelector(".board-state")?.textContent.includes("No video matches")');
    await evalJs('(() => { const s = document.getElementById("search"); s.value = ""; s.dispatchEvent(new Event("input")); })()');
    await wait('document.querySelectorAll(".col").length === 4');
  });
});
