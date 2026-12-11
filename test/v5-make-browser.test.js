// App v5 P1D (PR D4): the v5 Make screen in a real browser (src/media/cdp.js, headless Edge/Chrome). The make read model (D2)
// is not built yet, so a small static server on port 0 serves public/ with the app's own security headers (strict CSP) and
// answers the API from test/fixtures/v5-make.json. Every call the page makes is recorded.
// Checks: no CSP violation or script error, no style attribute, no violet, the board draws real frames.
// Screenshot only when V5_SHOTS_DIR is set: make-1440.png (full page, shot 4 selected).
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SECURITY_HEADERS } from '../src/web/http.js';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(root, 'public');
const FIX = JSON.parse(fs.readFileSync(path.join(root, 'test/fixtures/v5-make.json'), 'utf8'));
const ID = FIX.contentId;
const SHOTS = process.env.V5_SHOTS_DIR ?? '';
const skip = !locateBrowser() ? 'no browser installed' : false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MIME = Object.freeze({ '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json; charset=utf-8' });
const VIOLET = '(() => { const hsl = (r, g, b) => { r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2; if (mx === mn) return [0, 0, l]; const d = mx - mn; const s = l > .5 ? d / (2 - mx - mn) : d / (mx + mn); const h = mx === r ? ((g - b) / d + (g < b ? 6 : 0)) * 60 : mx === g ? ((b - r) / d + 2) * 60 : ((r - g) / d + 4) * 60; return [h, s, l]; }; const bad = []; for (const e of document.querySelectorAll("#view *")) { const cs = getComputedStyle(e); for (const p of ["color", "background-color", "border-top-color", "outline-color", "fill", "stroke"]) { const m = cs[p] && cs[p].match(/rgba?\\((\\d+), (\\d+), (\\d+)(?:, ([\\d.]+))?\\)/); if (!m || (m[4] !== undefined && Number(m[4]) === 0)) continue; const [h, s, l] = hsl(+m[1], +m[2], +m[3]); if (h >= 250 && h <= 330 && s >= .3 && l > .1 && l < .8) bad.push(e.tagName + "." + e.className + " " + p + " " + cs[p]); } } return bad.slice(0, 10); })()';

/** The fake API: { 'METHOD /path': data | (body, url) => data }. Unknown calls are a 404 in the app's envelope. */
function apiAnswers() {
  return {
    [`GET /api/content/${ID}/make`]: FIX.make,
    [`GET /api/content/${ID}/looks/estimates`]: FIX.estimates,
    'GET /api/preflight': FIX.preflight,
    [`GET /api/assets/${FIX.make.voice.assetId}/waveform`]: FIX.waveform,
    [`POST /api/content/${ID}/looks/mix`]: FIX.mixAnswer,
  };
}

/** Serves public/ (the v5 shell at "/") with the app's security headers, and the fake API. Listens on port 0. */
function startServer(state) {
  const send = (res, status, type, body) => { res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(body); };
  const json = (res, status, payload) => send(res, status, MIME['.json'], JSON.stringify(payload));
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname.startsWith('/api/')) {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        const key = `${req.method} ${url.pathname}`;
        state.calls.push({ key, search: url.search, body: body ? JSON.parse(body) : null });
        const a = state.answers[key];
        if (a === undefined) return json(res, 404, { ok: false, data: null, error: { code: 'not_found', message: 'Not found' } });
        const data = typeof a === 'function' ? a(body ? JSON.parse(body) : null, url) : a;
        return data?.__status ? json(res, data.__status, { ok: false, data: null, error: data.error }) : json(res, 200, { ok: true, data, error: null });
      });
      return;
    }
    if (url.pathname === '/') return send(res, 200, MIME['.html'], fs.readFileSync(path.join(PUBLIC, 'v5/index.html'), 'utf8').replace('__CSRF_TOKEN__', 'test-token'));
    const file = path.resolve(PUBLIC, `.${decodeURIComponent(url.pathname)}`);
    if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return send(res, 404, 'text/plain', 'not found');
    return send(res, 200, MIME[path.extname(file)] ?? 'application/octet-stream', fs.readFileSync(file));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

describe('v5 Make in the browser', { skip }, () => {
  let server;
  let browser;
  let send;
  let base;
  const errors = [];
  const state = { calls: [], answers: apiAnswers() };

  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text}: ${r.exceptionDetails.exception?.description ?? ''}`);
    return r.result.value;
  };
  const wait = async (expression, ms = 20_000) => {
    const end = Date.now() + ms;
    for (;;) {
      if (await evalJs(expression).catch(() => false)) return;
      if (Date.now() > end) throw new Error(`Timed out: ${expression}\nPage: ${await evalJs('document.body?.innerText?.slice(0, 400)').catch(() => '')}`);
      await sleep(120);
    }
  };
  /** A real mouse click in the middle of the element (scrolled into view). */
  const click = async (selector) => {
    const box = await evalJs(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({ block: 'center', inline: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    assert.ok(box, `no element ${selector}`);
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 });
  };
  const READY = 'document.querySelectorAll(".mk-shot").length === 8 && document.querySelector(".mk-bar") !== null && [...document.images].every((i) => i.complete && i.naturalWidth > 0) && document.fonts.status === "loaded"';
  const openMake = async (width = 1440, height = 900) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: `${base}/#/make/${ID}` });
    await wait(`document.readyState === "complete" && (${READY})`);
    await sleep(300);
  };
  const shoot = async (name, width, height) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    await evalJs('window.scrollTo(0, 0)');
    const full = await evalJs('document.documentElement.scrollHeight');
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width, height: Math.max(height, full), scale: 1 } });
    fs.writeFileSync(path.join(SHOTS, name), Buffer.from(shot.data, 'base64'));
  };

  before(async () => {
    server = await startServer(state);
    base = `http://127.0.0.1:${server.address().port}`;
    browser = await launchBrowser({ width: 1440, height: 900 });
    const { cdp } = browser;
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    send = (m, p = {}) => cdp.send(m, p, sessionId);
    cdp.on('Runtime.exceptionThrown', (p) => errors.push(`exception: ${p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text}`));
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__csp = []; document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(e.violatedDirective + " " + e.blockedURI));' });
  });

  after(async () => {
    await browser?.close().catch(() => {});
    await new Promise((r) => (server ? server.close(r) : r()));
  });

  it('at 1440: the storyboard with real frames, shot 4 selected; no CSP violation, script error, style attribute or violet', async () => {
    await openMake(1440, 900);
    await click('[data-shot="l4"]');
    await wait('document.querySelector("[data-shot=\\"l4\\"]").getAttribute("aria-pressed") === "true" && document.querySelector("#mk-sel-h")?.textContent.startsWith("Shot 4")');
    await wait(READY);
    await sleep(400); // the selection lift settles
    assert.deepEqual(await evalJs('window.__csp'), []);
    assert.deepEqual(errors, []);
    assert.equal(await evalJs('document.querySelectorAll("#view [style]").length'), 0);
    assert.deepEqual(await evalJs(VIOLET), []);
    assert.equal(await evalJs('[...document.querySelectorAll(".mk-shot img")].filter((i) => i.naturalWidth > 0).length'), 8, 'every card shows a real frame');
    assert.equal(await evalJs('document.querySelector(".mk-shot.on .mk-say").textContent'), 'India mein free hai, bina subscription.');
    assert.ok(state.calls.some((c) => c.key === `GET /api/content/${ID}/make`));
    await shoot('make-1440.png', 1440, 900);
  });
});
