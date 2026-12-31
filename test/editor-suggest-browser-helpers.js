// Shared by the R5 P5a browser tests: one tiny local server (the app's public files plus a fixture page) and one real browser
// (Edge/Chrome through src/media/cdp.js). The fixture page mounts the Suggest edits panel on a stand-in `fetch`
// (window.__S says what the "server" answers, window.__calls records every request), or, with __S.passthrough, on real
// routes of a test database that the caller hangs on `hooks.router`. No app server, no live data, no network, no AI.
import './helpers.js';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';
import { fail } from '../src/web/http.js';

const PUBLIC = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), 'public');
export const skip = !locateBrowser() ? 'no browser installed' : false;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// What the stand-in server answers in the tests: a ready proposal of three changes (two with diffs) and two skipped reasons.
export const cutDiff = {
  id: 'cut:line:s2:1', kind: 'cut', labelKey: 'diff.cut.drop_line', sceneId: 's2', before: { status: 'kept', text: 'toh matlab matlab yeh' }, after: { status: 'dropped', text: 'toh matlab matlab yeh' },
  takeRange: { takeId: 't1', from: 12.4, to: 13.1, clock: 'take' }, words: [{ text: 'matlab', start: 12.4, end: 12.7 }], deltaSeconds: -0.7, oldRange: { from: 9, to: 9.7 }, newRange: null, estimated: true, command: 'line.decision',
};
export const capDiff = {
  id: 'captions:override:4', kind: 'captions_text', labelKey: 'diff.captions.text', cueIndex: 4, before: { text: 'Gemni is free', startMs: 21000, endMs: 22000 }, after: { text: 'Gemini is free', startMs: 21000, endMs: 22000 },
  words: [{ op: 'removed', text: 'Gemni' }, { op: 'added', text: 'Gemini' }, { op: 'same', text: 'is' }, { op: 'same', text: 'free' }], checkAgainstVoice: true, oldRange: { from: 21, to: 22 }, newRange: null, estimated: false, command: 'caption.override',
};
export const items = [
  { index: 0, kind: 'line.decision', why: 'The word matlab is said twice', flags: [], command: { type: 'line.decision', lineId: 's2:1', decision: 'drop' }, diff: [cutDiff] },
  { index: 1, kind: 'caption.override', why: 'Spelling of Gemini', flags: ['check against voice'], command: { type: 'caption.override', cueIndex: 4, text: 'Gemini is free' }, diff: [capDiff] },
  { index: 2, kind: 'pace.set', why: 'A little faster keeps people watching', flags: [], command: { type: 'pace.set', speed: 1.03 } },
];
export const skipped = [{ index: 3, reason: 'Point 9 does not exist', kind: 'scene.layout', target: 'P9' }, { index: null, reason: 'Cuts the hook line', kind: null, target: null }];
export const ready = (over = {}, proposal = {}) => ({
  id: 'job_1', status: 'succeeded', request: 'cut the slips', at: '2026-11-25T10:00:00Z', state: 'ready',
  proposal: { baseVersionId: 'v1', draftRev: 3, request: 'cut the slips', items, skipped, reply: 'Done.', by: 'gemini', model: 'm', truncated: {}, ...proposal }, ...over,
});
export const error = (status, code, message = 'server words', details) => ({ status, error: { code, message, ...(details ? { details } : {}) } });

const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.svg': 'image/svg+xml' };

const PAGE = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="csrf-token" content="fixture"><meta name="viewport" content="width=device-width,initial-scale=1">'
  + '<link rel="stylesheet" href="/css/app.css"><link rel="stylesheet" href="/css/editor.css"><link rel="stylesheet" href="/css/editor-workspace.css"></head>'
  + '<body><main id="view"><div class="ew" data-ew-step="cut"><div class="ew-body"><nav class="ew-steps" aria-label="Editor steps"></nav><div class="ew-main"><section id="host" class="ew-suggest" data-ew-suggest hidden></section></div></div></div></main>'
  + '<div id="toasts"></div><script type="module" src="/fixture.js"></script></body></html>';

// The stand-in server. Routes: GET proposal, POST propose, POST proposal/accept, POST proposal/skip. All are 404 "not enabled" when S.enabled is false.
/** Who reads his words, of which takes, as the server says with every view; an ask sends it back. */
export const READS = Object.freeze({ reader: 'google', files: [{ id: 'ast_1', rev: 0 }], takes: 'a'.repeat(64) });
const FIXTURE_JS = `
import { mountSuggest } from '/js/views/editor-suggest.js';
const realFetch = window.fetch.bind(window);
window.__calls = [];
window.__S = { enabled: true, view: { status: 'none' } };
window.__applied = 0;
const reply = (status, ok, payload) => ({ status, json: async () => (ok ? { ok: true, data: payload } : { ok: false, error: payload }) });
window.fetch = async (url, o = {}) => {
  if (window.__S.passthrough) { window.__calls.push({ method: o.method ?? 'GET', url, body: o.body ? JSON.parse(o.body) : null }); return realFetch(url, o); }
  const S = window.__S;
  const method = o.method ?? 'GET';
  const body = o.body ? JSON.parse(o.body) : null;
  window.__calls.push({ method, url, body });
  const route = String(url).split('/editor/')[1] ?? '';
  if (S.drop?.includes(method + ' ' + route)) throw new TypeError('Failed to fetch'); // a dropped connection: the browser's own words
  if (!S.enabled) return reply(404, false, { code: 'suggest_not_enabled', message: 'AI suggestions are not switched on' });
  if (method === 'GET' && route === 'proposal') {
    S.polls = (S.polls ?? 0) + 1;
    if (S.getError) return reply(S.getError.status, false, S.getError.error);
    if (S.next && S.polls > (S.afterPolls ?? 1)) S.view = S.next;
    return reply(200, true, { ...${JSON.stringify(READS)}, ...S.view });
  }
  if (route === 'propose') {
    if (S.proposeError) return reply(S.proposeError.status, false, S.proposeError.error);
    if (S.alreadyRunning) return reply(202, true, { jobId: S.view.id, status: 'running', alreadyRunning: true });
    S.polls = 0; S.view = S.afterPropose ?? { id: 'job_2', status: 'running', request: body.request, at: 'now' };
    return reply(202, true, { jobId: 'job_2', status: 'running', alreadyRunning: false });
  }
  if (route === 'proposal/accept') {
    if (S.acceptError) return reply(S.acceptError.status, false, S.acceptError.error);
    S.view = { ...S.view, state: 'accepted' };
    return reply(200, true, { rev: 4, proposal: { id: body.proposalId, picked: body.pick } });
  }
  if (route === 'proposal/skip') {
    if (S.skipError) return reply(S.skipError.status, false, S.skipError.error);
    S.view = { ...S.view, state: 'skipped' };
    return reply(200, true, { proposal: { id: body.proposalId, state: 'skipped' } });
  }
  return reply(404, false, { code: 'not_found', message: 'Not found' });
};
// a stand-in for the video: it only records what the panel does to it
window.__video = { currentTime: 0, playing: false, handlers: {}, play() { this.playing = true; return Promise.resolve(); }, pause() { this.playing = false; },
  addEventListener(n, f) { this.handlers[n] = f; }, removeEventListener(n) { delete this.handlers[n]; }, scrollIntoView() {} };
window.__mount = (opts = {}) => {
  window.__panel?.destroy();
  window.__panel = mountSuggest(document.getElementById('host'), { id: 'c1', onApplied: () => { window.__applied += 1; }, video: () => (opts.noVideo ? null : window.__video), pollMs: 120, slowMs: 700, ...opts });
  return window.__panel.ready.then(() => true);
};
window.__ready = true;
`;

let booting = null;
/** hooks.router: real routes (a test database) tried before the public files; hooks.pages: extra generated pages, path -> [type, body]. */
export const hooks = { router: null, pages: {} };

function startServer() {
  const generated = { '/fixture.html': ['text/html', PAGE], '/fixture.js': ['text/javascript', FIXTURE_JS] };
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x');
      const gen = generated[url.pathname] ?? hooks.pages[url.pathname];
      if (gen) { res.writeHead(200, { 'content-type': gen[0] }); res.end(gen[1]); return; }
      const match = hooks.router?.match(req.method, url.pathname);
      if (match) { await match.handler(req, res, match.params, url); return; }
      const file = path.join(PUBLIC, path.normalize(decodeURIComponent(url.pathname)));
      if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
      res.end(fs.readFileSync(file));
    } catch (err) { fail(res, err); }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` })));
}

const KEYS = { Tab: [9, 'Tab'], ' ': [32, 'Space'], Enter: [13, 'Enter'] };

/** The shared browser and server; call close() once, in test.after. */
export function boot() {
  booting ??= (async () => {
    const { server, base } = await startServer();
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
    const waitFor = async (expression, ms = 6000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) { if (await evalJs(expression).catch(() => false)) return; await sleep(60); }
      assert.fail(`timed out waiting for: ${expression}\\npage says: ${(await evalJs('document.body.innerText').catch(() => '')).slice(0, 400)}`);
    };
    /** Go to a page of the local server at `width` (a phone below 600). */
    const goto = async (pathname, { width = 1440, reduced = false } = {}) => {
      await send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 600 });
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }] });
      await send('Page.navigate', { url: `${base}${pathname}?n=${Math.random()}` });
    };
    /** Open the fixture page at `width`, set what the stand-in server answers (`scenario`), and mount the panel. */
    const open = async ({ width = 1440, scenario = {}, mountOptions = {}, reduced = false } = {}) => {
      await goto('/fixture.html', { width, reduced });
      await waitFor('window.__ready === true', 15000);
      await evalJs(`window.__S = { enabled: true, view: { status: 'none' }, ...${JSON.stringify(scenario)} }`);
      await evalJs(`window.__mount(${JSON.stringify(mountOptions)})`);
    };
    const press = async (key, modifiers = 0) => {
      const [code, name] = KEYS[key];
      const k = { key, code: name, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code, modifiers };
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...k, ...(key === ' ' ? { text: ' ' } : {}), ...(key === 'Enter' ? { text: '\r' } : {}) });
      if (key === ' ' || key === 'Enter') await send('Input.dispatchKeyEvent', { type: 'char', text: key === ' ' ? ' ' : '\r', ...k });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
      await sleep(80);
    };
    const type = async (text) => { await send('Input.insertText', { text }); await sleep(40); };
    const close = async () => { await browser.close().catch(() => {}); server.close(); };
    return { evalJs, waitFor, open, goto, press, type, close, base, send };
  })();
  return booting;
}

/** Register the one close for the file: call at the top level of each test file. */
export const closeAfter = (after) => after(async () => { if (booting) await (await booting).close(); });
