// App v5 W1.4 "Never lose typing": the Make screen's "What the clip shows" box in a real browser (src/media/cdp.js). The words are kept in
// localStorage per line, come back after a reload with "Restored your unsaved typing" and a "Use the saved version" button, and are cleared
// when the shot is sent. A small static server serves public/ with the app's own security headers and answers the calls the screen makes.
import { after, before, beforeEach, describe, it } from 'node:test';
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
const skip = !locateBrowser() ? 'no browser installed' : false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MIME = Object.freeze({ '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json; charset=utf-8' });
const TYPED = 'Two hands move paper cards on a desk';

/** The make answer with the second line an AI clip that has no shot written yet (so the box shows). */
function clipMake() {
  const m = structuredClone(FIX.make);
  m.lines[1].look = 'clip';
  m.availability.clip = { available: true, reason: 'Ready.', fix: '', waits: 'none' };
  m.shots = [...m.shots.filter((s) => s.lineId !== m.lines[1].lineId), { lineId: m.lines[1].lineId, look: 'clip', state: 'none', progress: null, minutesLeft: null, position: null, ahead: [], previewUrl: null, seconds: null, error: null, needsShot: true }];
  return m;
}
const LINE = clipMake().lines[1].lineId;
const KEY = `asm.v5.draft.${ID}.shot-${LINE}`;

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
        const parsed = body ? JSON.parse(body) : null;
        state.calls.push({ key, body: parsed });
        const a = state.answers[key];
        if (a === undefined) return json(res, 404, { ok: false, data: null, error: { code: 'not_found', message: 'Not found' } });
        return json(res, 200, { ok: true, data: typeof a === 'function' ? a(parsed) : a, error: null });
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

describe('v5 Make keeps the typing in "What the clip shows"', { skip }, () => {
  let server;
  let browser;
  let send;
  let base;
  const errors = [];
  const state = { calls: [] };
  state.answers = {
    [`GET /api/content/${ID}/make`]: () => clipMake(),
    [`GET /api/content/${ID}/looks/estimates`]: FIX.estimates,
    'GET /api/preflight': FIX.preflight,
    [`GET /api/assets/${FIX.make.voice.assetId}/waveform`]: FIX.waveform,
    [`POST /api/content/${ID}/shots/${LINE}/remake`]: { shot: { lineId: LINE, look: 'clip', state: 'queued', position: 1, ahead: [] }, job: { id: 'job_fixture1', status: 'queued' } },
  };

  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text}: ${r.exceptionDetails.exception?.description ?? ''}`);
    return r.result.value;
  };
  const wait = async (expression, ms = 15_000) => {
    const end = Date.now() + ms;
    for (;;) {
      if (await evalJs(expression).catch(() => false)) return;
      if (Date.now() > end) throw new Error(`Timed out: ${expression}\nPage: ${await evalJs('document.body?.innerText?.slice(0, 400)').catch(() => '')}`);
      await sleep(100);
    }
  };
  const click = (selector) => evalJs(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const box = () => evalJs('document.querySelector("#mk-shot-text")?.value ?? null');
  const kept = () => evalJs(`JSON.parse(localStorage.getItem(${JSON.stringify(KEY)}) ?? "null")`);
  const noteText = () => evalJs('document.querySelector(".mk-shottext .draft-note")?.innerText.replace(/\\s+/g, " ").trim() ?? null');
  /** Opens the Make screen from a blank page (a real reload) and selects the clip line so its box shows. */
  const open = async () => {
    await send('Page.navigate', { url: 'about:blank' });
    await send('Page.navigate', { url: `${base}/#/make/${ID}` });
    await wait(`document.readyState === "complete" && document.querySelector('[data-shot="${LINE}"]') !== null`);
    await click(`[data-shot="${LINE}"]`);
    await wait('document.querySelector("#mk-shot-text") !== null');
  };
  const type = async (words) => {
    await evalJs('(() => { const e = document.querySelector("#mk-shot-text"); e.focus(); e.setSelectionRange(e.value.length, e.value.length); })()');
    await send('Input.insertText', { text: words });
    await sleep(800); // past the 500 ms write
  };
  const guards = async () => {
    assert.deepEqual(await evalJs('window.__csp'), [], 'no CSP violation');
    assert.deepEqual(errors, [], 'no script error');
    assert.equal(await evalJs('document.querySelectorAll("#view [style]").length'), 0, 'no style attribute');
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
    await send('Page.navigate', { url: `${base}/#/make/${ID}` });
    await wait('document.readyState === "complete"');
  });
  beforeEach(async () => {
    state.calls.length = 0;
    await evalJs('localStorage.clear()');
  });
  after(async () => {
    await browser?.close().catch(() => {});
    await new Promise((r) => (server ? server.close(r) : r()));
  });

  it('typing is kept, comes back after a reload with the notice, and "Use the saved version" empties the box', async () => {
    await open();
    assert.equal(await box(), '');
    assert.equal(await noteText(), null);
    await type(TYPED);
    const draft = await kept();
    assert.equal(draft.text, TYPED);
    assert.equal(typeof draft.at, 'number');

    await open(); // the page closed and opened again
    assert.equal(await box(), TYPED, 'the typing is back');
    assert.match(await noteText(), /^Restored your unsaved typing Use the saved version$/);
    await guards();

    await click('[data-shotdraft="discard"]');
    await wait('document.querySelector(".mk-shottext .draft-note") === null');
    assert.equal(await box(), '');
    assert.equal(await kept(), null);
    await open();
    assert.equal(await box(), '', 'and it does not come back');
    await guards();
  });

  it('sending the shot clears the kept typing', async () => {
    await open();
    await type(TYPED);
    assert.equal((await kept()).text, TYPED);
    await click('[data-act="remake"]');
    const sent = async () => state.calls.filter((c) => c.key === `POST /api/content/${ID}/shots/${LINE}/remake`);
    for (let i = 0; i < 100 && (await sent()).length === 0; i += 1) await sleep(100);
    assert.equal((await sent())[0].body.shot, TYPED);
    for (let i = 0; i < 50 && (await kept()) !== null; i += 1) await sleep(100);
    assert.equal(await kept(), null, 'sent: nothing is kept any more');
    await guards();
  });
});
