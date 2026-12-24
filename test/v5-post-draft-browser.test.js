// App v5 W1.4 "Never lose typing": the Post screen in a real browser (src/media/cdp.js). Typing in the caption is kept in localStorage,
// comes back when the video is opened again with "Restored your unsaved typing" and a "Use the saved version" button, is cleared by
// a successful save, and is NOT put over saved words that changed meanwhile (the notice then offers both).
// A small static server on port 0 serves public/ with the app's own security headers and answers the few API calls the screen makes.
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SECURITY_HEADERS } from '../src/web/http.js';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';
import { hashOf } from '../public/v5/core/drafts.js';

const PUBLIC = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), 'public');
const skip = !locateBrowser() ? 'no browser installed' : false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MIME = Object.freeze({ '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.json': 'application/json; charset=utf-8' });
const ID = 'cnt_draft1';
const KEY = `asm.v5.draft.${ID}.caption`;
const SAVED = 'The saved caption';
const TYPED = 'The saved caption plus my own words';

const detail = (caption, versionId) => ({
  item: { id: ID, title: 'A video', language: 'english', current_version_id: versionId, targetPlatforms: ['instagram', 'youtube'], scheduled_at: null },
  version: { id: versionId, package: { platforms: { instagram: { caption, hashtags: ['#one'], isAiGenerated: false }, youtube: { title: 'Title', description: 'Description' } } } },
  render: { id: 'rnd_draft1', duration_s: 40 },
  approvals: [],
  posts: [],
  urls: { video: null, cover: null, fb: null, fbNeedsReview: false },
});

function answers(state) {
  return {
    [`GET /api/content/${ID}`]: () => detail(state.caption, state.versionId),
    'GET /api/accounts': { youtube: { status: 'connected' }, instagram: { status: 'connected' }, facebook: { status: 'not_connected' } },
    'GET /api/settings': { settings: { publishing: { timezone: 'Asia/Kolkata', platforms: ['youtube', 'instagram'], postTimes: { youtube: '16:30' } } } },
    'GET /api/posts': [],
    [`PUT /api/content/${ID}/package`]: (body) => { state.caption = body.package.platforms.instagram.caption; state.versionId = 'v3'; return { versionId: 'v3' }; },
  };
}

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

describe('v5 Post keeps unsaved typing', { skip }, () => {
  let server;
  let browser;
  let send;
  let base;
  const errors = [];
  const state = { calls: [], caption: SAVED, versionId: 'v2' };
  state.answers = answers(state);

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
  const field = () => evalJs('document.querySelector("#cap-text")?.value ?? null');
  const kept = () => evalJs(`JSON.parse(localStorage.getItem(${JSON.stringify(KEY)}) ?? "null")`);
  const noteText = () => evalJs('document.querySelector(".draft-note")?.innerText.replace(/\\s+/g, " ").trim() ?? null');
  /** Opens the Post screen from a blank page (a real reload of the app) and waits for the caption box. */
  const open = async () => {
    await send('Page.navigate', { url: 'about:blank' });
    await send('Page.navigate', { url: `${base}/#/post/${ID}` });
    await wait('document.readyState === "complete" && document.querySelector("#cap-text") !== null');
  };
  /** Opens the caption decision when it is folded (UI3 step 5b): a folded box takes no typing. */
  const unfold = () => evalJs('document.querySelector("[data-plan=caption][aria-expanded=false]")?.click()');
  /** Types at the end of the caption box with real key input, then waits past the 500 ms write. */
  const type = async (extra) => {
    await unfold();
    await evalJs('(() => { const e = document.querySelector("#cap-text"); e.focus(); e.setSelectionRange(e.value.length, e.value.length); })()');
    await send('Input.insertText', { text: extra });
    await sleep(800);
  };
  const guards = async () => {
    assert.deepEqual(await evalJs('window.__csp'), [], 'no CSP violation');
    assert.deepEqual(errors, [], 'no script error');
    assert.equal(await evalJs('document.querySelectorAll("#view [style]").length'), 0, 'no style attribute');
  };

  before(async () => {
    server = await startServer(state);
    base = `http://127.0.0.1:${server.address().port}`;
    browser = await launchBrowser({ width: 1280, height: 900 });
    const { cdp } = browser;
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    send = (m, p = {}) => cdp.send(m, p, sessionId);
    cdp.on('Runtime.exceptionThrown', (p) => errors.push(`exception: ${p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text}`));
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__csp = []; document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(e.violatedDirective + " " + e.blockedURI));' });
    await send('Page.navigate', { url: `${base}/#/post/${ID}` });
    await wait('document.readyState === "complete"');
  });
  beforeEach(async () => {
    Object.assign(state, { caption: SAVED, versionId: 'v2' });
    state.calls.length = 0;
    await evalJs('localStorage.clear()');
  });
  after(async () => {
    await browser?.close().catch(() => {});
    await new Promise((r) => (server ? server.close(r) : r()));
  });

  it('typing is kept, comes back after a reload with the notice, and "Use the saved version" puts the saved words back', async () => {
    await open();
    assert.equal(await field(), SAVED);
    assert.equal(await noteText(), null, 'nothing to restore yet');
    await type(' plus my own words');
    const draft = await kept();
    assert.equal(draft.text, TYPED);
    assert.equal(draft.base, hashOf(SAVED));
    assert.equal(typeof draft.at, 'number');

    await open(); // the page closed and opened again
    assert.equal(await field(), TYPED, 'the typing is back');
    assert.match(await noteText(), /^Restored your unsaved typing Use the saved version$/);
    await guards();

    await click('[data-draft="discard"]');
    await wait('document.querySelector(".draft-note") === null');
    assert.equal(await field(), SAVED);
    assert.equal(await kept(), null, 'the kept typing is gone');
    await open();
    assert.equal(await field(), SAVED, 'and it does not come back');
    await guards();
  });

  it('a successful save clears the kept typing', async () => {
    await open();
    await type(' plus my own words');
    assert.equal((await kept()).text, TYPED);
    await click('[data-cap="save"]');
    await wait('document.querySelector("#p-cap .say")?.textContent.startsWith("Caption saved")');
    assert.equal(state.calls.filter((c) => c.key === `PUT /api/content/${ID}/package`)[0].body.package.platforms.instagram.caption, TYPED);
    assert.equal(await kept(), null, 'saved: nothing is kept any more');
    await open();
    assert.equal(await field(), TYPED, 'the saved words, from the server');
    assert.equal(await noteText(), null);
    await guards();
  });

  it('when the saved words changed since he typed, nothing is overwritten and the notice offers both', async () => {
    await open();
    await type(' plus my own words');
    state.caption = 'Someone edited this at the laptop';
    state.versionId = 'v3';
    await open();
    assert.equal(await field(), 'Someone edited this at the laptop', 'the saved words are shown, not replaced');
    assert.match(await noteText(), /The saved version changed after you typed this.*Bring back my typing.*Use the saved version/);
    await click('[data-draft="keep"]');
    await wait('document.querySelector(".draft-note") === null');
    assert.equal(await field(), TYPED, 'his typing is back in the box');
    await guards();
  });

  it('a save of other fields does not delete typing that was held because the saved words changed', async () => {
    await open();
    await type(' plus my own words');
    state.caption = 'Someone edited this at the laptop';
    state.versionId = 'v3';
    await open();
    assert.match(await noteText(), /saved version changed/);
    await unfold();
    await evalJs('(() => { const e = document.querySelector("#cap-tags"); e.focus(); e.setSelectionRange(e.value.length, e.value.length); })()');
    await send('Input.insertText', { text: ' #two' });
    await sleep(800);
    await click('[data-cap="save"]');
    await wait('document.querySelector("#p-cap .say")?.textContent.startsWith("Caption saved")');
    assert.equal((await kept()).text, TYPED, 'the held typing is still kept after the save');
    assert.equal(await evalJs(`localStorage.getItem("asm.v5.draft.${ID}.hashtags")`), null, 'the saved hashtags are cleared');
  });

  it('typing that has not been written yet is not lost when a save reloads the page data', async () => {
    await open();
    await unfold();
    await evalJs('(() => { const e = document.querySelector("#cap-text"); e.focus(); e.setSelectionRange(e.value.length, e.value.length); })()');
    await send('Input.insertText', { text: ' plus my own words' }); // not written yet: the 500 ms have not passed
    await click('[data-tab="youtube"]');
    await evalJs('(() => { const e = document.querySelector("#cap-title"); e.focus(); e.setSelectionRange(e.value.length, e.value.length); })()');
    await send('Input.insertText', { text: ' now' });
    await click('[data-cap="save"]');
    await wait('document.querySelector("#p-cap .say")?.textContent.startsWith("Caption saved")');
    await click('[data-tab="instagram"]');
    await wait('document.querySelector("#cap-text") !== null');
    assert.equal(await field(), TYPED, 'the Instagram typing is still there after the reload');
  });

  it('typing still works when the browser refuses storage (nothing is kept, nothing breaks)', async () => {
    await send('Page.addScriptToEvaluateOnNewDocument', { source: 'Object.defineProperty(window, "localStorage", { get() { throw new DOMException("denied", "SecurityError"); } });' });
    await open();
    await type(' plus my own words');
    assert.equal(await field(), TYPED);
    assert.equal(await evalJs('document.querySelector("#cap-text") !== null && document.querySelector(".draft-note") === null'), true);
    assert.deepEqual(errors, [], 'no script error');
  });
});
