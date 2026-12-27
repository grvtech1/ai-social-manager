// App v5 P1D (PR D4): the v5 Make screen in a real browser (src/media/cdp.js, headless Edge/Chrome). The make read model (D2)
// is not built yet, so a small static server on port 0 serves public/ with the app's own security headers (strict CSP) and
// answers the API from test/fixtures/v5-make.json. Every call the page makes is recorded.
// Checks: no CSP violation, script error, style attribute or violet; real frames; select a shot (click, strip, keys); Mix with
// its AI PICK note and Undo; One look (the list, his choice without an AI tag); a remake shows "Next after shot 7"; a refused
// remake shows its Fix; Play all; no wrapped or cut button at 1440, 1280 and 390; at 390 no sideways page scroll, the shot
// row scrolls inside its card, tap targets of 40 px or more, writes off with "Change this at the laptop".
// Screenshots only when V5_SHOTS_DIR is set: make-1440.png, make-1280.png, make-390.png (full page), make-play-1440.png and
// make-onelook-1440.png.
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SECURITY_HEADERS } from '../src/web/http.js';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';
import { pace } from './v5-mouse-pace.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(root, 'public');
const FIX = JSON.parse(fs.readFileSync(path.join(root, 'test/fixtures/v5-make.json'), 'utf8'));
const ID = FIX.contentId;
const SHOTS = process.env.V5_SHOTS_DIR ?? '';
const skip = !locateBrowser() ? 'no browser installed' : false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MIME = Object.freeze({ '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json; charset=utf-8' });
const VIOLET = '(() => { const hsl = (r, g, b) => { r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2; if (mx === mn) return [0, 0, l]; const d = mx - mn; const s = l > .5 ? d / (2 - mx - mn) : d / (mx + mn); const h = mx === r ? ((g - b) / d + (g < b ? 6 : 0)) * 60 : mx === g ? ((b - r) / d + 2) * 60 : ((r - g) / d + 4) * 60; return [h, s, l]; }; const bad = []; for (const e of document.querySelectorAll("#view *")) { const cs = getComputedStyle(e); for (const p of ["color", "background-color", "border-top-color", "outline-color", "fill", "stroke"]) { const m = cs[p] && cs[p].match(/rgba?\\((\\d+), (\\d+), (\\d+)(?:, ([\\d.]+))?\\)/); if (!m || (m[4] !== undefined && Number(m[4]) === 0)) continue; const [h, s, l] = hsl(+m[1], +m[2], +m[3]); if (h >= 250 && h <= 330 && s >= .3 && l > .1 && l < .8) bad.push(e.tagName + "." + e.className + " " + p + " " + cs[p]); } } return bad.slice(0, 10); })()';
// A button, chip or tag whose words run onto a second line or past its edge (text node rects on more than one row).
// Rows are text rects whose middles are more than 8 px apart (a count beside a label sits a pixel or two off, not a row).
// A name of 1 px is there for a screen reader only (the step row on a phone): it is not on the screen, so it cannot wrap.
const WRAPPED = '[...document.querySelectorAll("#view .btn, #view .mk-mode button, #view .tag, #view .mk-chip, #view .mk-use, #view .mk-hand, #view .pick .u, #view .st")].filter((e) => e.offsetParent).filter((e) => { const mids = []; const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) { if (!n.textContent.trim() || n.parentElement.closest(".mk-th") || n.parentElement.offsetWidth <= 1) continue; const r = document.createRange(); r.selectNodeContents(n); for (const b of r.getClientRects()) if (b.width > 0) mids.push(b.top + b.height / 2); } mids.sort((a, b) => a - b); const rows = mids.filter((m, i) => i === 0 || m - mids[i - 1] > 8).length; return rows > 1 || e.scrollWidth > e.clientWidth + 1; }).map((e) => e.textContent.trim())';
const REFUSED = Object.freeze({ code: 'shot_queue_full', message: 'Three shots of this video are waiting already.', hint: 'Wait for one to finish, then make this shot again.' });
const SIGNED_OUT = Object.freeze({ code: 'unauthenticated', message: 'Open the dashboard with scripts\\start.ps1 (it signs this browser in)' });

/** The make answer after a remake of lineId: that shot waits behind shot 7 (the job making now). */
const queuedBehind7 = (make, lineId) => {
  const next = structuredClone(make);
  const line = next.lines.find((l) => l.lineId === lineId);
  next.shots = [...next.shots.filter((s) => s.lineId !== lineId), { lineId, look: line.look, state: 'queued', position: 2, ahead: [{ type: 'shot.render', contentId: ID, lineId: 'l7' }] }];
  return next;
};

/** The fake API over `state` (state.make is the make answer now). Unknown calls are a 404 in the app's envelope. */
function apiAnswers(state) {
  const remake = (lineId) => () => {
    if (state.refuseRemake) return { __status: 409, error: REFUSED };
    state.make = queuedBehind7(state.make, lineId);
    return { shot: { lineId, look: state.make.lines.find((l) => l.lineId === lineId).look, state: 'queued', position: 2, ahead: [{ type: 'shot.render', contentId: ID, lineId: 'l7' }] }, job: { id: 'job_fixture1', status: 'queued' } };
  };
  const makeRead = () => {
    if (state.makeFail > 0) { state.makeFail -= 1; return { __status: 500, error: { code: 'internal', message: 'The app had a problem.' } }; }
    if (state.makeStop) return { __status: 401, error: SIGNED_OUT };
    return state.make;
  };
  return {
    [`GET /api/content/${ID}/make`]: makeRead,
    [`POST /api/content/${ID}/looks/plan`]: () => { state.make = { ...state.make, unplanned: 0 }; return { planned: 2, pickId: 'pck_fixture00000009' }; },
    [`GET /api/content/${ID}/looks/estimates`]: FIX.estimates,
    'GET /api/preflight': FIX.preflight,
    [`GET /api/assets/${FIX.make.voice.assetId}/waveform`]: FIX.waveform,
    [`POST /api/content/${ID}/looks/mix`]: (body) => (body?.mode === 'one' ? { ...FIX.mixAnswer, pickId: 'pck_fixture00000003', skipped: [] } : FIX.mixAnswer),
    'POST /api/ai-picks/pck_fixture00000002/undo': { restored: 7, kept: ['sc_fixture_3'] },
    [`POST /api/content/${ID}/shots/l2/remake`]: remake('l2'),
    [`POST /api/content/${ID}/shots/l3/remake`]: remake('l3'),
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
        const parsed = body ? JSON.parse(body) : null;
        state.calls.push({ key, search: url.search, body: parsed });
        const a = state.answers[key];
        if (a === undefined) return json(res, 404, { ok: false, data: null, error: { code: 'not_found', message: 'Not found' } });
        const data = typeof a === 'function' ? a(parsed, url) : a;
        const answer = () => (data?.__status ? json(res, data.__status, { ok: false, data: null, error: data.error }) : json(res, 200, { ok: true, data, error: null }));
        return state.delay?.[key] ? setTimeout(answer, state.delay[key]) : answer(); // a slow answer keeps the page busy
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
  const state = { calls: [], make: structuredClone(FIX.make), refuseRemake: false };
  state.answers = apiAnswers(state);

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
  const text = (sel) => evalJs(`document.querySelector(${JSON.stringify(sel)})?.innerText.replace(/\\s+/g, " ").trim() ?? null`);
  /** A real mouse click in the middle of the element (scrolled into view). */
  const click = async (selector) => {
    const box = await evalJs(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({ block: 'center', inline: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    assert.ok(box, `no element ${selector}`);
    await pace(evalJs, selector);
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 });
  };
  const press = async (key, code, vk) => {
    for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: vk });
  };
  const callsTo = (key) => state.calls.filter((c) => c.key === key);
  const READY = 'document.querySelectorAll(".mk-shot").length === 8 && document.querySelector(".mk-bar") !== null && [...document.images].every((i) => i.complete && i.naturalWidth > 0) && document.fonts.status === "loaded"';
  const selected = () => evalJs('document.querySelector(".mk-shot[aria-pressed=\\"true\\"]")?.dataset.shot');
  const focused = () => evalJs('document.activeElement?.dataset?.shot ?? null');
  /** Opens #/make/<fixture> on a fresh fake answer (change(make) may alter it). */
  /** Opens #/make/<fixture> on a fresh fake answer (change(make) may alter it) and waits for `until`. */
  const openTo = async (until, { width = 1440, height = 900, change = (m) => m, makeFail = 0 } = {}) => {
    state.make = change(structuredClone(FIX.make));
    Object.assign(state, { refuseRemake: false, makeFail, makeStop: false, delay: {} });
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: 'about:blank' });
    await send('Page.navigate', { url: `${base}/#/make/${ID}` });
    await wait(`document.readyState === "complete" && (${until})`);
  };
  const openMake = async (width = 1440, height = 900, change = (m) => m) => {
    // Lazy frames inside the sideways shot row may not start loading on their own at 390; load them all before checking.
    await openTo(`(document.querySelectorAll("img[loading=lazy]").forEach((i) => { i.loading = "eager"; }), ${READY})`, { width, height, change });
    await sleep(300);
  };
  const shoot = async (name, width, height, { full = true } = {}) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    if (full) await evalJs('window.scrollTo(0, 0)');
    const tall = full ? Math.max(height, await evalJs('document.documentElement.scrollHeight')) : height;
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: full, clip: { x: 0, y: 0, width, height: tall, scale: 1 } });
    fs.writeFileSync(path.join(SHOTS, name), Buffer.from(shot.data, 'base64'));
  };
  const guards = async () => {
    assert.deepEqual(await evalJs('window.__csp'), [], 'no CSP violation');
    assert.deepEqual(errors, [], 'no script error');
    assert.equal(await evalJs('document.querySelectorAll("#view [style]").length'), 0, 'no style attribute');
    assert.deepEqual(await evalJs(VIOLET), [], 'no violet');
    assert.deepEqual(await evalJs(WRAPPED), [], 'no wrapped or cut button, chip or tag');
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
  beforeEach(() => { state.calls.length = 0; });

  after(async () => {
    await browser?.close().catch(() => {});
    await new Promise((r) => (server ? server.close(r) : r()));
  });

  it('at 1440: real frames, shot 4 selected; queued and making words on a solid chip; the guards hold', async () => {
    await openMake(1440, 900);
    await click('[data-shot="l4"]');
    await wait('document.querySelector("#mk-sel-h")?.textContent.startsWith("Shot 4")');
    await wait(READY);
    await sleep(400); // the selection lift settles
    await guards();
    assert.equal(await evalJs('[...document.querySelectorAll(".mk-shot img")].filter((i) => i.naturalWidth > 0).length'), 8, 'every card shows a real frame');
    assert.equal(await text('[data-shot="l8"] .mk-sc'), 'Next after shot 7');
    assert.equal(await text('[data-shot="l7"] .mk-sc .mk-ot'), 'Making...', 'the server sends no percent, so none is shown');
    assert.equal(await text('[data-shot="l7"] .mk-sc .mk-od'), 'about 1 min');
    assert.equal(await evalJs('document.querySelector("[data-shot=\\"l7\\"] svg.mk-pb.busy[role=progressbar]:not([aria-valuenow])") !== null'), true, 'a moving bar, never a made-up percent');
    assert.equal(await evalJs('getComputedStyle(document.querySelector("[data-shot=\\"l8\\"] .mk-sc")).backgroundColor'), 'rgb(255, 253, 246)', 'a solid paper chip (--card)');
    assert.ok(callsTo(`GET /api/content/${ID}/make`).length >= 1);
    await shoot('make-1440.png', 1440, 900);
  });

  it('select a shot by click, by its strip segment and with the keys (arrows, Home, End); the focus follows', async () => {
    await openMake();
    await click('[data-shot="l2"]');
    await wait('document.querySelector("#mk-sel-h")?.textContent.startsWith("Shot 2")');
    assert.equal(await selected(), 'l2');
    await press('ArrowRight', 'ArrowRight', 39);
    await wait('document.querySelector("#mk-sel-h")?.textContent.startsWith("Shot 3")');
    assert.equal(await focused(), 'l3');
    await press('End', 'End', 35);
    await wait('document.querySelector("#mk-sel-h")?.textContent.startsWith("Shot 8")');
    assert.equal(await focused(), 'l8');
    await press('ArrowRight', 'ArrowRight', 39);
    assert.equal(await selected(), 'l8', 'stops at the end');
    await press('Home', 'Home', 36);
    await wait('document.querySelector("#mk-sel-h")?.textContent.startsWith("Shot 1")');
    assert.equal(await evalJs('[...document.querySelectorAll(".mk-shot")].filter((b) => b.tabIndex === 0).map((b) => b.dataset.shot).join()'), 'l1', 'one card in the Tab order');
    await click('[data-seg="l5"]');
    await wait('document.querySelector("#mk-sel-h")?.textContent.startsWith("Shot 5")');
    assert.equal(await text('.mk-note'), 'Each change remakes the Paper drawings for the whole video (one run).');
    assert.equal(callsTo(`POST /api/content/${ID}/looks/mix`).length, 0, 'selecting writes nothing');
  });

  it('Mix: one call with every rev, the AI PICK note with what was left out, and Undo names the video', async () => {
    await openMake();
    await click('[data-mode="mix"]');
    await wait('document.querySelector(".mk-note-row .pick .k") !== null');
    const [mix] = callsTo(`POST /api/content/${ID}/looks/mix`);
    assert.deepEqual(mix.body, { mode: 'mix', revs: { l1: 2, l2: 2, l3: 2, l4: 2, l5: 3, l6: 2, l7: 2, l8: 2 }, versionId: 'ver_makefixture01' }); // the version the page shows (P01)
    assert.equal((await text('.mk-note-row .pick .k')).toLowerCase(), 'ai pick');
    assert.ok((await text('.mk-note-row')).includes('Mixed the looks, except what is listed here.'), 'a Mix that left a line out does not claim "no two shots look the same"');
    assert.ok((await text('.mk-skip')).includes('AI clip left out'));
    await click('.mk-note-row [data-undo="pck_fixture00000002"]');
    await wait('document.querySelector(".mk-note-row")?.textContent.includes("Put back as it was.")');
    const [undo] = callsTo('POST /api/ai-picks/pck_fixture00000002/undo');
    assert.equal(undo.search, `?content=${ID}`);
    assert.deepEqual(undo.body, {});
    assert.ok((await text('.mk-note-row')).includes('One of your own picks was kept.'));
    await guards();
  });

  it('One look for all: the short list (Paper last, AI clip off with its reason and Fix), then his choice without an AI tag', async () => {
    await openMake();
    await click('[data-mode="one"]');
    await wait('document.querySelector(".mk-one") !== null');
    assert.equal(await evalJs('[...document.querySelectorAll("[data-one]")].map((b) => b.dataset.one).join()'), 'face,3d,screen,text,riso,clip');
    assert.equal(await evalJs('document.querySelector("[data-one=\\"clip\\"]").disabled'), true);
    assert.ok((await text('.mk-one .dim')).includes('Fix: Try again after the hours reset on Monday'));
    await guards();
    await shoot('make-onelook-1440.png', 1440, 900);
    await press('Escape', 'Escape', 27);
    await wait('document.querySelector(".mk-one") === null');
    await click('[data-mode="one"]');
    await wait('document.querySelector(".mk-one") !== null');
    await click('[data-one="text"]');
    await wait('document.querySelector(".mk-note-row")?.textContent.includes("Every line now uses Text card.")');
    const [one] = callsTo(`POST /api/content/${ID}/looks/mix`);
    assert.equal(one.body.mode, 'one');
    assert.equal(one.body.look, 'text');
    assert.equal(await evalJs('document.querySelector(".mk-note-row .pick .k")'), null, 'his own choice: no AI tag');
    assert.equal(await evalJs('document.querySelector(".mk-note-row [data-undo=\\"pck_fixture00000003\\"]") !== null'), true);
  });

  it('a remake: the card turns queued "Next after shot 7"; the page polls only while a shot waits', async () => {
    await openMake();
    await click('[data-shot="l2"]');
    await wait('document.querySelector("#mk-sel-h")?.textContent.startsWith("Shot 2")');
    await click('[data-act="remake"]');
    await wait('document.querySelector("[data-shot=\\"l2\\"] .mk-sc")?.textContent.includes("after shot 7")');
    const [r] = callsTo(`POST /api/content/${ID}/shots/l2/remake`);
    assert.deepEqual(r.body, { versionId: 'ver_makefixture01' }, 'only the version the page shows: the shot keeps its look');
    assert.equal(await evalJs('document.querySelector("[data-act=\\"remake\\"]").getAttribute("aria-disabled")'), 'true', 'off while it waits (and still focusable)');
    assert.equal(await text('#mk-remake-why'), 'This shot is being made now.');
    const before = callsTo(`GET /api/content/${ID}/make`).length;
    await sleep(3400);
    assert.ok(callsTo(`GET /api/content/${ID}/make`).length > before, 'polled while a shot waits');
    await guards();
  });

  it('an AI clip line with no shot written: the box "What the clip shows" sits above Make this shot, and his words go with the click', async () => {
    const clipLine = (m) => {
      m.lines[1].look = 'clip';
      m.availability.clip = { available: true, reason: 'Ready.', fix: '', waits: 'none' };
      m.shots = [...m.shots.filter((s) => s.lineId !== 'l2'), { lineId: 'l2', look: 'clip', state: 'none', progress: null, minutesLeft: null, position: null, ahead: [], previewUrl: null, seconds: null, error: null, needsShot: true }];
      return m;
    };
    await openMake(1440, 900, clipLine);
    await click('[data-shot="l2"]');
    await wait('document.querySelector("#mk-shot-text") !== null');
    assert.equal(await text('label[for="mk-shot-text"]'), 'What the clip shows');
    assert.equal(await text('#mk-shot-hint'), 'Who or what, doing what, where. No names or web addresses.');
    assert.equal(await evalJs('document.querySelector("#mk-shot-text").getBoundingClientRect().bottom <= document.querySelector("[data-act=\\"remake\\"]").getBoundingClientRect().top'), true, 'above the button');
    await click('#mk-shot-text');
    await send('Input.insertText', { text: 'Two hands move paper cards on a desk' });
    await click('[data-act="remake"]');
    await wait('document.querySelector("[data-shot=\\"l2\\"] .mk-sc")?.textContent.includes("after shot 7")');
    assert.deepEqual(callsTo(`POST /api/content/${ID}/shots/l2/remake`)[0].body, { shot: 'Two hands move paper cards on a desk', versionId: 'ver_makefixture01' });
    await guards();
  });

  it('typing in "What the clip shows" survives a poll redraw: the caret stays where it was, so the text is whole and in order', async () => {
    const clipLine = (m) => {
      m.lines[1].look = 'clip';
      m.availability.clip = { available: true, reason: 'Ready.', fix: '', waits: 'none' };
      m.shots = [...m.shots.filter((s) => s.lineId !== 'l2'), { lineId: 'l2', look: 'clip', state: 'none', progress: null, minutesLeft: null, position: null, ahead: [], previewUrl: null, seconds: null, error: null, needsShot: true }];
      return m;
    };
    await openMake(1440, 900, clipLine);
    await click('[data-shot="l2"]');
    await wait('document.querySelector("#mk-shot-text") !== null');
    await click('#mk-shot-text');
    await send('Input.insertText', { text: 'Two hands move cards' });
    await evalJs('document.querySelector("#mk-shot-text").setSelectionRange(9, 9)'); // after "Two hands"
    const polls = callsTo(`GET /api/content/${ID}/make`).length;
    const until = Date.now() + 8000;
    while (callsTo(`GET /api/content/${ID}/make`).length <= polls && Date.now() < until) await sleep(100);
    assert.ok(callsTo(`GET /api/content/${ID}/make`).length > polls, 'a poll came while he was typing');
    await sleep(400); // the redraw that follows the poll
    assert.equal(await evalJs('document.activeElement?.id'), 'mk-shot-text', 'the focus stays in the box');
    await send('Input.insertText', { text: ' big' });
    assert.equal(await evalJs('document.querySelector("#mk-shot-text").value'), 'Two hands big move cards');
    await click('[data-act="remake"]');
    await wait('document.querySelector("[data-shot=\\"l2\\"] .mk-sc")?.textContent.includes("after shot 7")');
    assert.deepEqual(callsTo(`POST /api/content/${ID}/shots/l2/remake`)[0].body, { shot: 'Two hands big move cards', versionId: 'ver_makefixture01' });
    await guards();
  });

  it('a refused remake shows the server\'s words and a visible Fix; the card is unchanged', async () => {
    await openMake();
    state.refuseRemake = true;
    await click('[data-shot="l3"]');
    await wait('document.querySelector("#mk-sel-h")?.textContent.startsWith("Shot 3")');
    await click('[data-act="remake"]');
    await wait('document.querySelector(".mk-side .mk-err") !== null');
    const said = await text('.mk-side .mk-err');
    assert.ok(said.includes('Three shots of this video are waiting already.'), said);
    assert.ok(said.includes('Fix: Wait for one to finish, then make this shot again.'), said);
    assert.equal(await evalJs('document.querySelector("[data-shot=\\"l3\\"] .mk-ov")'), null, 'still ready');
    await guards();
  });

  it('Play all: a 9:16 preview labelled as not the final video, moving on the voice times; Escape closes it', async () => {
    await openMake();
    await click('[data-act="play"]');
    await wait('document.querySelector(".mk-play") !== null');
    assert.equal(await text('#mk-play-h'), 'Preview of the shots, not the final video');
    await sleep(900);
    assert.ok((await text('.mk-pclock')).startsWith('Shot 1 of 8 · 0:00'));
    assert.equal(await evalJs('document.querySelector(".mk-tl").classList.contains("playing")'), true, 'the playhead shows');
    assert.equal(await evalJs('document.activeElement?.dataset.act'), 'play-toggle');
    await guards();
    await shoot('make-play-1440.png', 1440, 900, { full: false });
    await press('Escape', 'Escape', 27);
    await wait('document.querySelector(".mk-play") === null');
    assert.equal(await evalJs('document.activeElement?.dataset.act'), 'play', 'the focus goes back to Play all');
  });

  it('Play all: Tab stays inside the preview and Escape closes it from any button in it', async () => {
    await openMake();
    await click('[data-act="play"]');
    await wait('document.querySelector(".mk-play") !== null && document.activeElement?.dataset.act === "play-toggle"');
    const inside = [];
    for (let i = 0; i < 4; i += 1) {
      await press('Tab', 'Tab', 9);
      inside.push(await evalJs('document.querySelector(".mk-play").contains(document.activeElement)'));
    }
    assert.deepEqual(inside, [true, true, true, true], 'the focus never leaves the preview');
    await evalJs('document.querySelector("[data-act=\\"play-close\\"]").focus()');
    await press('Escape', 'Escape', 27);
    await wait('document.querySelector(".mk-play") === null');
  });

  it('Play all: after a click on the empty backdrop (focus on the page body) Tab comes back inside and Escape still closes', async () => {
    await openMake();
    await click('[data-act="play"]');
    await wait('document.querySelector(".mk-play") !== null');
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: 12, y: 880, button: 'left', clickCount: 1 });
    await evalJs('document.activeElement.blur()'); // wherever the click put it, the focus now sits on the page body
    assert.equal(await evalJs('document.activeElement === document.body'), true, 'the focus is on the body');
    await press('Tab', 'Tab', 9);
    assert.equal(await evalJs('document.querySelector(".mk-play").contains(document.activeElement)'), true, 'Tab comes back inside the preview');
    await evalJs('document.activeElement.blur()');
    await press('Escape', 'Escape', 27);
    await wait('document.querySelector(".mk-play") === null', 3000);
  });

  it('a failed first load: Try again opens the screen (once, even on a double click)', async () => {
    await openTo('document.querySelector("[data-act=\\"reload\\"]") !== null', { makeFail: 1 });
    assert.ok((await text('.mk-state')).includes('The app had a problem.'));
    await evalJs('(() => { const b = document.querySelector("[data-act=\\"reload\\"]"); b.click(); b.click(); })()');
    await wait(READY);
    assert.equal(callsTo(`GET /api/content/${ID}/make`).length, 2, 'the failed read and one more');
  });

  it('a read that cannot be understood shows the load error with Try again, never "This script has no lines"', async () => {
    await openTo('document.querySelector("[data-act=\\"reload\\"]") !== null || document.querySelector(".mk-state") !== null', { change: () => ({ nonsense: true }) });
    const said = await text('.mk-state');
    assert.ok(said.includes('the answer from the app could not be read'), said);
    assert.ok(!said.includes('no lines'), said);
    assert.equal(await evalJs('document.querySelector("[data-act=\\"reload\\"]") !== null'), true);
  });

  it('lines with no look: nothing is planned just by opening; "Pick looks for them" plans once and reads again', async () => {
    await openMake(1440, 900, (m) => ({ ...m, unplanned: 2 }));
    await sleep(300);
    assert.equal(callsTo(`POST /api/content/${ID}/looks/plan`).length, 0, 'opening the page writes nothing');
    assert.ok((await text('.mk-plan')).includes('2 lines have no look yet.'));
    const reads = callsTo(`GET /api/content/${ID}/make`).length;
    await click('[data-act="plan"]');
    await wait('document.querySelector(".mk-plan") === null');
    assert.equal(callsTo(`POST /api/content/${ID}/looks/plan`).length, 1);
    assert.ok(callsTo(`GET /api/content/${ID}/make`).length > reads, 'read again after the plan');
  });

  it('after a refused change the screen reads the shots again (so a stale rev does not repeat forever)', async () => {
    await openMake();
    state.refuseRemake = true;
    await click('[data-shot="l3"]');
    await wait('document.querySelector("#mk-sel-h")?.textContent.startsWith("Shot 3")');
    const reads = callsTo(`GET /api/content/${ID}/make`).length;
    await click('[data-act="remake"]');
    await wait('document.querySelector(".mk-side .mk-err") !== null');
    await sleep(300);
    assert.ok(callsTo(`GET /api/content/${ID}/make`).length > reads, 'read again after the refusal');
    assert.ok((await text('.mk-side .mk-err')).includes('Fix:'), 'the error and its Fix stay on screen');
  });

  it('the focus stays on the button after Mix (keys) and Make it again (mouse), so Escape and Tab keep working', async () => {
    await openMake();
    await evalJs('document.querySelector("[data-mode=\\"mix\\"]").focus()');
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) });
    await wait('document.querySelector(".mk-note-row .pick .k") !== null');
    await sleep(200);
    assert.equal(await evalJs('document.activeElement?.dataset.mode ?? document.activeElement?.tagName'), 'mix');
    await click('[data-shot="l2"]');
    await wait('document.querySelector("#mk-sel-h")?.textContent.startsWith("Shot 2")');
    await click('[data-act="remake"]');
    await wait('document.querySelector("[data-shot=\\"l2\\"] .mk-sc")?.textContent.includes("after shot 7")');
    await sleep(200);
    assert.equal(await evalJs('document.activeElement?.dataset.act ?? document.activeElement?.tagName'), 'remake');
  });

  it('a double click never sends a change twice: the note Undo and a shot\'s Try again', async () => {
    await openMake();
    await click('[data-mode="mix"]');
    await wait('document.querySelector(".mk-note-row [data-undo]") !== null');
    await evalJs('(() => { const b = document.querySelector(".mk-note-row [data-undo]"); b.click(); b.click(); })()');
    await wait('document.querySelector(".mk-note-row")?.textContent.includes("Put back as it was.")');
    await sleep(300);
    assert.equal(callsTo('POST /api/ai-picks/pck_fixture00000002/undo').length, 1, 'one Undo');
    await openMake(1440, 900, (m) => { Object.assign(m.shots.find((s) => s.lineId === 'l2'), { state: 'failed', error: { message: 'The 3D engine stopped.', fix: 'Free some memory, then try again.' } }); return m; });
    await evalJs('(() => { const b = document.querySelector("[data-retry=\\"l2\\"]"); b.click(); b.click(); })()');
    await wait('document.querySelector("[data-shot=\\"l2\\"] .mk-sc")?.textContent.includes("after shot 7")');
    await sleep(300);
    assert.equal(callsTo(`POST /api/content/${ID}/shots/l2/remake`).length, 1, 'one remake');
  });

  it('a paused shot shows "Waiting" with its reason on the paper chip, with no progress bar and no Try again', async () => {
    await openMake(1440, 900, (m) => { Object.assign(m.shots.find((s) => s.lineId === 'l2'), { state: 'paused', reason: 'Waits for free space on C:.' }); return m; });
    await wait('document.querySelector("[data-shot=\\"l2\\"] .mk-ov.q") !== null');
    const chip = await text('[data-shot="l2"] .mk-ov.q');
    assert.ok(chip.includes('Waiting') && chip.includes('Waits for free space on C:.'), chip);
    assert.equal(await evalJs('document.querySelector("[data-shot=\\"l2\\"] [role=progressbar], [data-retry=\\"l2\\"]")'), null);
  });

  it('the states the server sends for a shot that is not made, waits or failed: each renders its words, a Fix where it fails, and Try again works', async () => {
    const put = (m) => { const by = new Map(Object.values(FIX.shotStates).filter((s) => s?.lineId).map((s) => [s.lineId, structuredClone(s)])); m.shots = m.shots.map((s) => by.get(s.lineId) ?? s); return m; };
    await openMake(1440, 900, put);
    await sleep(300);
    await guards();
    // none (Paper drawing, no job): the frame with its ribbon, no overlay, never shown as ready
    assert.equal((await text('[data-shot="l5"] .mk-rib')).toLowerCase(), 'not made yet', 'the ribbon is drawn in capitals');
    assert.equal(await evalJs('document.querySelector("[data-shot=\\"l5\\"] .mk-ov, [data-retry=\\"l5\\"]")'), null);
    assert.ok((await evalJs('document.querySelector("[data-shot=\\"l5\\"]").getAttribute("aria-label")')).includes('Not made yet'));
    // paused (the server sends no reason: the plain sentence), no bar and no Try again
    const paused = await text('[data-shot="l2"] .mk-ov.q');
    assert.ok(paused.startsWith('Waiting') && paused.includes('Waits for the second drive or free space on the main drive.'), paused);
    assert.equal(await evalJs('document.querySelector("[data-shot=\\"l2\\"] [role=progressbar], [data-retry=\\"l2\\"]")'), null);
    // failed: the reason, a visible Fix line and Try again; the failed words are the ones the Real screen job saves
    const failed = await text('[data-shot="l3"] .mk-ov.bad');
    assert.ok(failed.includes('Could not make this shot'), failed);
    assert.ok(failed.includes(FIX.shotStates.failed.error.message), failed);
    assert.ok(failed.includes(`Fix: ${FIX.shotStates.failed.error.fix}`), failed);
    assert.ok(await evalJs('document.querySelector("[data-retry=\\"l3\\"]") !== null'));
    // the readout counts only what is ready: l1, l4 and l6
    assert.ok((await text('#view')).includes('3 of 8 ready'));
    await shoot('make-states-1440.png', 1440, 900);
    await click('[data-retry="l3"]');
    await wait('document.querySelector("[data-shot=\\"l3\\"] .mk-sc")?.textContent.includes("after shot 7")');
    assert.equal(callsTo(`POST /api/content/${ID}/shots/l3/remake`).length, 1);
    assert.deepEqual(callsTo(`POST /api/content/${ID}/shots/l3/remake`)[0].body, { versionId: 'ver_makefixture01' }, 'Try again sends only the version it shows: the shot keeps its look');
  });

  it('polling stops on a 4xx (signed out): the server\'s words show with a Fix and no more reads are sent', async () => {
    await openMake();
    await sleep(500);
    state.makeStop = true;
    await wait('document.querySelector(".mk-band.bad") !== null', 8000);
    const said = await text('.mk-band.bad');
    assert.ok(said.includes('Stopped refreshing the shots'), said);
    assert.ok(said.includes('start.ps1'), said);
    assert.ok(said.includes('Fix:'), said);
    const reads = callsTo(`GET /api/content/${ID}/make`).length;
    await sleep(3600);
    assert.equal(callsTo(`GET /api/content/${ID}/make`).length, reads, 'no more reads after a 4xx');
    state.makeStop = false;
    // signed in again: a change that goes through reads the shots once and starts the polling again (a shot is active)
    await click('[data-shot="l2"]');
    await wait('document.querySelector("#mk-sel-h")?.textContent.startsWith("Shot 2")');
    await click('[data-act="remake"]');
    await wait('document.querySelector("[data-shot=\\"l2\\"] .mk-sc")?.textContent.includes("after shot 7")', 8000);
    assert.equal(await evalJs('document.querySelector(".mk-band.bad")'), null, 'the stopped band is gone');
    const after = callsTo(`GET /api/content/${ID}/make`).length;
    assert.ok(after > reads, 'read once after the change');
    await sleep(3600);
    assert.ok(callsTo(`GET /api/content/${ID}/make`).length > after, 'polling runs again');
  });

  it('a click on a control that waits (aria-disabled while a change is on its way) does nothing', async () => {
    await openMake();
    state.delay = { [`POST /api/content/${ID}/looks/mix`]: 1200 };
    await click('[data-mode="mix"]');
    await wait('document.querySelector("[data-look=\\"screen\\"]")?.getAttribute("aria-disabled") === "true"');
    await evalJs('document.querySelector("[data-look=\\"screen\\"]").click()');
    await wait('document.querySelector(".mk-note-row .pick .k") !== null');
    await sleep(400);
    assert.equal(state.calls.filter((c) => c.key.startsWith('PUT ')).length, 0, 'no look was picked while busy');
  });

  it('at 1280: one row of 8 cards, the six looks, no wrapped button', async () => {
    await openMake(1280, 800);
    await click('[data-shot="l4"]');
    await wait('document.querySelector("#mk-sel-h")?.textContent.startsWith("Shot 4")');
    await sleep(400);
    await guards();
    assert.equal(await evalJs('new Set([...document.querySelectorAll(".mk-shot")].map((b) => Math.round(b.getBoundingClientRect().top))).size'), 1, 'one row');
    assert.equal(await evalJs('document.querySelector(".mk-scroll").scrollWidth <= document.querySelector(".mk-scroll").clientWidth + 1'), true, 'all 8 fit');
    assert.equal(await evalJs('new Set([...document.querySelectorAll(".mk-opt")].map((b) => Math.round(b.getBoundingClientRect().top))).size'), 1, 'six looks in one row');
    await shoot('make-1280.png', 1280, 800);
  });

  it('at 390 on the phone: reading works, writes are off with "Change this at the laptop", no sideways scroll, 40 px targets', async () => {
    await openMake(390, 844, (m) => ({ ...m, canWrite: false }));
    await guards();
    assert.equal(await evalJs('document.documentElement.scrollWidth <= window.innerWidth'), true, 'no sideways page scroll');
    assert.equal(await evalJs('(() => { const s = document.querySelector(".mk-scroll"); return s.scrollWidth > s.clientWidth; })()'), true, 'the shot row scrolls inside its card');
    assert.equal(await text('.mk-laptop'), 'Change this at the laptop');
    assert.deepEqual(await evalJs('[...document.querySelectorAll("#view .st")].slice(-3).map((e) => e.textContent.trim())'), ['3Edit, if you like', '4Check', '5Post'], 'the later steps keep their names for a screen reader (this video has no takes to cut, so Edit is said to be optional)');
    assert.equal(await evalJs('["[data-act=\\"remake\\"]", "[data-mode=\\"mix\\"]", "[data-mode=\\"one\\"]", "[data-look=\\"screen\\"]"].every((s) => document.querySelector(s).disabled)'), true, 'writes are off');
    const small = await evalJs('[...document.querySelectorAll("#view button, #view a")].filter((e) => e.offsetParent).map((e) => { const r = e.getBoundingClientRect(); return { t: (e.textContent.trim() || e.dataset.shot || e.className).slice(0, 30), w: Math.round(r.width), h: Math.round(r.height) }; }).filter((b) => b.w < 40 || b.h < 40)');
    assert.deepEqual(small, [], 'every tap target is 40 px or more');
    await click('[data-shot="l6"]');
    await wait('document.querySelector("#mk-sel-h")?.textContent.startsWith("Shot 6")');
    await evalJs('document.querySelector(".mk-scroll").scrollLeft = 0');
    await shoot('make-390.png', 390, 844);
  });

  // Next: Check (P1D D8). Every line a look that can go into the video (Your face, Text card, Real screen) and every shot made.
  const allReady = (m) => {
    const looks = ['face', 'text', 'screen', 'face', 'text', 'face', 'screen', 'text'];
    m.lines.forEach((l, i) => { l.look = looks[i]; l.source = 'owner'; });
    m.shots = m.lines.map((l) => ({ lineId: l.lineId, look: l.look, state: 'ready', progress: null, minutesLeft: null, position: null, ahead: [], previewUrl: l.look === 'text' ? null : '/v5/looks/scr.jpg', seconds: 5, error: null }));
    return m;
  };

  // P01 A3: a demo of three steps. Step 3 has no page of its own (Capture required); his Text card on step 5 is a real step (Source check).
  const withProof = (m) => {
    const x = allReady(m);
    x.lines[1].evidence = { kind: 'page', status: 'ok' };
    x.lines[2].evidence = { kind: 'page', status: 'capture_required' };
    x.lines[4].evidence = { kind: 'page', status: 'source_check' };
    return x;
  };
  const CAPTURE_NEXT = 'Capture required for shot 3: it is a demo step with no page or recording of its own.';
  const SOURCE = 'Source check: this is a real step, shown with the look you chose. Check it still shows what you say.';

  it('P01 A3: Capture required on its shot, Next: Check off and naming it, at 1440, 390 and 320 with no sideways scroll', async () => {
    for (const [width, height] of [[1440, 900], [390, 844], [320, 700]]) {
      await openMake(width, height, withProof);
      await guards();
      assert.equal(await evalJs('document.documentElement.scrollWidth <= window.innerWidth'), true, `no sideways page scroll at ${width}`);
      assert.ok((await text('[data-shot="l3"]')).includes('Capture required'), await text('[data-shot="l3"]'));
      assert.equal(await evalJs(NO_NEXT), true, 'no Next that cannot be pressed');
      assert.equal(await text('#mk-next-why'), CAPTURE_NEXT);
      await shoot(`make-proof-${width}.png`, width, height);
    }
    await evalJs(OPEN_STUCK);
    await sleep(300);
    assert.equal(callsTo(APPLY).length, 0, 'the button that opens the shot sends nothing');
  });

  it('P01 A3 with the keys: on the waiting step Make it again is off with Capture required; his look on a real step says Source check', async () => {
    await openMake(1440, 900, withProof);
    await click('[data-shot="l2"]');
    await wait('document.querySelector("#mk-sel-h")?.textContent.startsWith("Shot 2")');
    await press('ArrowRight', 'ArrowRight', 39);
    await wait('document.querySelector("#mk-sel-h")?.textContent.startsWith("Shot 3")');
    assert.equal(await focused(), 'l3');
    assert.ok((await text('#mk-remake-why')).startsWith('Capture required.'), await text('#mk-remake-why'));
    await evalJs('document.querySelector("[data-act=\\"remake\\"]").click()');
    await sleep(300);
    assert.equal(callsTo(`POST /api/content/${ID}/shots/l3/remake`).length, 0, 'no job is asked for the waiting step');
    await press('ArrowRight', 'ArrowRight', 39);
    await press('ArrowRight', 'ArrowRight', 39);
    await wait('document.querySelector("#mk-sel-h")?.textContent.startsWith("Shot 5")');
    assert.ok((await evalJs('document.querySelector("[data-shot=\\"l5\\"]").closest(".mk-cell").innerText')).includes(SOURCE), 'the card says it in words');
    assert.ok((await text('.mk-info')).includes(SOURCE), 'and the panel too');
    await guards();
    await shoot('make-proof-keys-1440.png', 1440, 900);
  });
  const NO_NEXT = 'document.querySelector(".mk-next [data-act=next]") === null';
  const OPEN_STUCK = 'document.querySelector(".mk-next .btn.k")?.click()';
  const revsOf = (m) => Object.fromEntries(m.lines.map((l) => [l.lineId, l.rev]));
  const APPLY = `POST /api/content/${ID}/looks/apply`;

  it('Next: Check is off with its reason while a shot uses 3D or Paper drawing, and on when every shot can go in', async () => {
    await openMake();
    assert.equal(await evalJs(NO_NEXT), true);
    assert.ok((await text('#mk-next-why')).includes('cannot go into the video yet'), await text('#mk-next-why'));
    assert.ok(!(await text('#mk-head')).includes('next update'));
    await evalJs(OPEN_STUCK);
    await sleep(300);
    assert.equal(callsTo(APPLY).length, 0, 'opening the stuck shot sends nothing');
    await openMake(1440, 900, allReady);
    assert.equal(await evalJs('document.querySelector("[data-act=\\"next\\"]").disabled'), false);
    assert.equal(await text('#mk-next-why'), 'This puts the shots into your video.');
    await guards();
  });

  it('Next: Check sends the revs of every line once and goes to the Check screen of the video', async () => {
    state.answers[APPLY] = () => ({ versionId: 'ver_fixture1', job: { id: 'job_render1', status: 'queued' } });
    await openMake(1440, 900, allReady);
    await click('[data-act="next"]');
    await wait(`location.hash === "#/review/${ID}"`, 8000);
    assert.equal(callsTo(APPLY).length, 1);
    assert.deepEqual(callsTo(APPLY)[0].body, { revs: revsOf(allReady(structuredClone(FIX.make))), versionId: 'ver_makefixture01' });
  });

  it('on an approved video the warning shows with a visible Confirm; Confirm sends confirm:true and goes to Check; Cancel sends nothing', async () => {
    const asked = { message: 'Putting these looks into the video needs a new OK. Your scheduled post will stop.', hint: 'Confirm to go on, or leave the looks as they are.' };
    state.answers[APPLY] = (body) => (body?.confirm === true ? { versionId: 'ver_fixture2', job: null } : { __status: 409, error: { code: 'needs_confirm', ...asked } });
    await openMake(1440, 900, allReady);
    await click('[data-act="next"]');
    await wait('document.querySelector("[data-act=\\"apply-confirm\\"]") !== null', 8000);
    assert.equal(await evalJs('location.hash'), `#/make/${ID}`, 'it stays until he confirms');
    assert.ok((await text('.mk-bands .confirm')).includes('Your scheduled post will stop.'));
    assert.equal(await evalJs('(() => { const b = document.querySelector("[data-act=\\"apply-confirm\\"]"); const r = b.getBoundingClientRect(); return r.width > 40 && r.height >= 40 && getComputedStyle(b).visibility === "visible" && !b.disabled; })()'), true, 'a visible button, not hover-only');
    await guards();
    await click('[data-act="apply-cancel"]');
    await wait('document.querySelector("[data-act=\\"apply-confirm\\"]") === null');
    assert.equal(callsTo(APPLY).length, 1, 'Cancel sends nothing');
    await click('[data-act="next"]');
    await wait('document.querySelector("[data-act=\\"apply-confirm\\"]") !== null', 8000);
    await click('[data-act="apply-confirm"]');
    await wait(`location.hash === "#/review/${ID}"`, 8000);
    assert.deepEqual(callsTo(APPLY).map((c) => c.body?.confirm === true), [false, false, true]);
  });

  it('a refusal (a shot was not made) shows its words and its Fix in a band and stays on the screen', async () => {
    state.answers[APPLY] = () => ({ __status: 409, error: { code: 'shots_not_made', message: 'Shots 5 and 7 are not made yet.', hint: 'Make them on this screen, or choose another look for them.' } });
    await openMake(1440, 900, allReady);
    await click('[data-act="next"]');
    await wait('document.querySelector(".mk-band.bad") !== null', 8000);
    const said = await text('.mk-band.bad');
    assert.ok(said.includes('Shots 5 and 7 are not made yet.') && said.includes('Fix:') && said.includes('Make them on this screen'), said);
    assert.equal(await evalJs('location.hash'), `#/make/${ID}`);
  });

  it('a Real screen shot whose page is gone: the card says "Remake to capture again", Next: Check turns off, and Try again takes the mark off', async () => {
    state.answers[APPLY] = () => ({ __status: 409, error: { code: 'no_page_for_line', message: 'Shot 3 has no captured page to show.', hint: 'Make this shot again, or choose another look for it.', details: { shots: ['l3'] } } });
    await openMake(1440, 900, allReady);
    await click('[data-act="next"]');
    await wait('(document.querySelector("[data-shot=\\"l3\\"]")?.textContent ?? "").includes("Remake to capture again")', 8000);
    assert.equal(await evalJs(NO_NEXT), true, 'Next: Check is gone until the shot is made');
    assert.ok((await text('#mk-next-why')).includes('Shot 3 is not made yet.'), await text('#mk-next-why'));
    assert.ok((await text('.mk-band.bad')).includes('Shot 3 has no captured page to show.'), 'the head band says it too');
    assert.equal(callsTo(APPLY).length, 1);
    await guards();
    await click('[data-retry="l3"]');
    await wait('!(document.querySelector("[data-shot=\\"l3\\"]")?.textContent ?? "").includes("Remake to capture again")', 8000);
    assert.equal(callsTo(`POST /api/content/${ID}/shots/l3/remake`).length, 1);
  });

  // Last: it leaves the Make screen for Home, whose answers this fake server does not have.
  it('after leaving the screen no more /make polls are sent', async () => {
    await openMake();
    await sleep(400);
    await evalJs('location.hash = "#/home"');
    await wait('document.querySelector(".make-page") === null');
    const reads = callsTo(`GET /api/content/${ID}/make`).length;
    await sleep(3600);
    assert.equal(callsTo(`GET /api/content/${ID}/make`).length, reads, 'the poll stopped with the screen');
  });
});
