// W3.2 S4: the Review screen in a real browser (src/media/cdp.js) against the real offline server on a seeded throw-away data
// folder (test/v5-w32-server-helper.mjs). Phone (390) and laptop (1440) width, keyboard only. Every request the page makes is
// recorded at the browser's network layer (CDP Network.requestWillBeSent: fetch, XHR, beacons, forms, media and navigations):
// pressing every control sends nothing but GET.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';
import { SESSION_COOKIE } from '../src/web/session.js';

const skip = !locateBrowser() ? 'no browser installed' : false;
const SPY = `window.__csp = [];
document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective));`;

async function openBrowser(t, server) {
  const browser = await launchBrowser({ width: 1440, height: 900 });
  t.after(() => browser.close().catch(() => {}));
  const { cdp } = browser;
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params = {}) => cdp.send(method, params, sessionId);
  const errors = [];
  cdp.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
  cdp.on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error') errors.push(p.args?.map((a) => a.value ?? a.description).join(' ')); });
  const calls = [];
  cdp.on('Network.requestWillBeSent', (p) => calls.push([p.request.method, p.request.url]));
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Network.setCookie', { name: SESSION_COOKIE, value: server.key, url: server.base });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: SPY });
  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const wait = async (expression, ms = 20_000) => {
    const end = Date.now() + ms;
    for (;;) {
      if (await evalJs(expression).catch(() => false)) return;
      if (Date.now() > end) throw new Error(`Timed out: ${expression}\nPage: ${await evalJs('document.body?.innerText?.slice(0, 400)').catch(() => '')}`);
      await sleep(100);
    }
  };
  const size = (width) => send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 600 });
  const go = async (hash, ready) => {
    await send('Page.navigate', { url: 'about:blank' });
    await send('Page.navigate', { url: `${server.base}/?ui=3${hash}` });
    await wait(ready);
  };
  const key = async (k, code, keyCode, shift = false) => {
    // Enter must carry its text to activate a button, as a real key press does.
    const text = k === 'Enter' ? { text: '\r' } : {};
    for (const type of [k === 'Enter' ? 'keyDown' : 'rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: keyCode, modifiers: shift ? 8 : 0, ...(type === 'keyUp' ? {} : text) });
  };
  const guards = async (width) => {
    assert.deepEqual(await evalJs('window.__csp'), [], 'no CSP violation');
    assert.deepEqual(errors, [], 'no console error');
    assert.equal(await evalJs('document.querySelectorAll("#view [style]").length'), 0, 'no style attribute');
    assert.ok(await evalJs('document.documentElement.scrollWidth') <= width, 'no sideways scroll');
  };
  const writes = () => calls.filter(([m]) => m !== 'GET' && m !== 'HEAD');
  return { send, evalJs, wait, size, go, key, guards, writes, calls };
}

const FOCUSABLE = '#view a[href], #view button:not([disabled]), #view summary, #view video[controls]';

test('Review: the exact video first, plain checks, keyboard only, and nothing but GET', { skip, timeout: 240_000 }, async (t) => {
  const { startW32Server } = await import('./v5-w32-server-helper.mjs');
  const { seedW32 } = await import('./v5-w32-seed.mjs');
  const seed = await seedW32();
  const server = await startW32Server(t);
  assert.notEqual(new URL(server.base).port, '8787');
  const page = await openBrowser(t, server);
  const id = seed.review.camera.open;

  for (const width of [390, 1440]) {
    await page.size(width);
    await page.go(`#/review/${id}`, 'document.querySelector(".review-video") !== null');
    await page.wait('document.querySelector(".review-video").readyState >= 1'); // loadedmetadata
    const box = await page.evalJs('(() => { const r = document.querySelector(".review-video").getBoundingClientRect(); return { w: r.width, h: r.height, top: r.top + scrollY }; })()');
    assert.ok(Math.abs(box.w / box.h - 0.5625) < 0.02, `video box ratio ${box.w}x${box.h}`);
    if (width === 390) assert.ok(box.top + box.h <= 844 || box.top < 844, `video top ${box.top}`);
    const text = await page.evalJs('document.querySelector("#view").innerText');
    assert.match(text, /This is the exact video that will be posted: version \d+/);
    assert.match(text, /\d+ passed, \d+ warnings?, \d+ for you to check/);
    assert.match(text, /To approve for now, use the older app\./);
    assert.equal(await page.evalJs('document.querySelectorAll("#view input[type=checkbox], #view [role=checkbox]").length'), 0);

    // Every control is at least 44 px tall and Tab reaches each one.
    const small = await page.evalJs(`[...document.querySelectorAll(${JSON.stringify(FOCUSABLE)})].filter((e) => e.tagName !== 'VIDEO' && e.getBoundingClientRect().height < 44).map((e) => e.outerHTML.slice(0, 80))`);
    assert.deepEqual(small, [], 'controls under 44 px');
    const want = await page.evalJs(`document.querySelectorAll(${JSON.stringify(FOCUSABLE)}).length`);
    await page.evalJs('document.activeElement?.blur(); window.__seen = new Set(); document.addEventListener("focusin", (e) => { if (e.target.closest("#view")) window.__seen.add(e.target); });');
    for (let i = 0; i < 60; i += 1) await page.key('Tab', 'Tab', 9);
    assert.equal(await page.evalJs(`[...document.querySelectorAll(${JSON.stringify(FOCUSABLE)})].filter((e) => !window.__seen.has(e)).length`), 0, `Tab reaches all ${want} controls`);

    // "Go to the first check" moves the focus there, by keyboard, and ticks nothing.
    await page.evalJs('document.querySelector("[data-first]").focus()');
    await page.key('Enter', 'Enter', 13);
    await page.wait('document.activeElement?.hasAttribute("data-check")');
    await page.evalJs('document.querySelectorAll("#view summary").forEach((s) => s.click())');
    await page.guards(width);
    assert.ok(page.calls.some(([, u]) => u.includes('/api/content/')), 'the spy sees the page load');
    assert.deepEqual(page.writes(), [], 'nothing but GET');
  }

  // A held video says where it stands; a deleted file says it is missing; Home opens Review in one click.
  await page.go(`#/review/${seed.held}`, 'document.querySelector(".rv-stands") !== null');
  assert.match(await page.evalJs('document.querySelector(".rv-stands").innerText'), /Approval needed again/);
  // A deleted file: either the player failed and says so (and is hidden), or the page knew before and has no player.
  await page.go(`#/review/${seed.deleted}`, `(document.querySelector(".rv-missing:not([hidden])") && document.querySelector(".review-video").hidden)
    || (!document.querySelector(".review-video") && /missing/.test(document.querySelector(".rv-page .say.bad")?.innerText ?? ""))`);
  await page.guards(1440);
  // No usable id: one sentence and a way back, both 44 px.
  await page.go('#/review/not%20an%20id', 'document.querySelector(".rv-page .board-state") !== null');
  assert.deepEqual(await page.evalJs('[...document.querySelectorAll(".rv-page .board-state .btn")].filter((e) => e.getBoundingClientRect().height < 44).length'), 0, 'way back under 44 px');
  // Home shows 3 videos a column: any video in review it shows opens Review.
  await page.go('#/home', 'document.querySelector(".board a.vl[href^=\'#/review/\']") !== null');
  await page.evalJs('document.querySelector(".board a.vl[href^=\'#/review/\']").click()');
  await page.wait('document.querySelector(".review-video") !== null');
  await page.guards(1440);
  assert.deepEqual(page.writes(), [], 'nothing but GET');
});
