// Settings > Voice and video > Reel engine in a real browser: the 3D reels switch and its status card, drawn through the REAL settings route
// (settings.route.js: header, section menu, save bar), the real voice view and the real stylesheets, against a small fake API served by this file
// (no app server, no real data, no Chrome engine). Checks: the sixth tab after Recordings, the switch and its words, every status state (Ready,
// Switch is off, Not set up yet with what is missing, Could not check after a 500, 401 or 403), no path of this PC on the page, the switch saves
// through the page's save bar and Ctrl+S and the status follows, a phone sees it read-only with "Only on the laptop" and never asks the laptop-only
// route, and at 390, 1280 and 1440: no sideways scroll, every target at least 44 px, labels that point at their controls.
// Set REEL_SHOTS_DIR to also write screenshots (390 and 1280, light and dark) there.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-settings-reel-browser.test.js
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
const MIN_TARGET = 44;
const MAX_HEIGHT_PHONE = 2500;
const SHOTS = process.env.REEL_SHOTS_DIR || '';
const LAPTOP_ONLY = { ok: false, error: { code: 'laptop_only', message: 'Do this on the laptop: the reel engine runs a browser and local programs there.' } };
const NUMBERS = { minFreeDiskMB: 600, minFreeMemoryMB: 3000, cacheMaxMB: 400, lockWaitMinutes: 5 };
const SETTINGS = { brand: { name: 'AI PopUp' }, production: { voice: { provider: 'kokoro', kokoroVoice: 'af_heart', kokoroSpeed: 1.1 } }, engineReels: { enabled: false, ...NUMBERS } };

// The icon sprite of the real shell (public/v2/index.html), so the fixture draws the same icons the app does.
const SPRITE = (/<svg class="u-sr-only"[\s\S]*?<\/svg>/.exec(fs.readFileSync(path.join(PUBLIC, 'v2', 'index.html'), 'utf8')) ?? [''])[0];
const FIXTURE_HTML = `<!doctype html><html lang="en" data-look="reelpop" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/v2/css/fixture.css"></head><body>${SPRITE}<div id="announce-polite" class="u-sr-only" aria-live="polite"></div><div id="alert-region" class="u-sr-only" role="alert"></div><main id="view" data-kind="v2"></main><script type="module" src="/fixture.js"></script></body></html>`;
const FIXTURE_JS = `
const q = new URLSearchParams(location.search);
if (q.get('theme')) document.documentElement.setAttribute('data-theme', q.get('theme'));
location.hash = '#/settings/voice?tab=' + (q.get('tab') || 'reel');
const view = document.getElementById('view');
const page = document.createElement('div');
const mod = await import('/v2/features/settings/settings.route.js');
// a phone is the Tailscale address: the route asks the host name, as the server does
window.__handle = await mod.render(page, ['voice'], { tab: q.get('tab') || 'reel' }, q.get('phone') === '1' ? { hostname: 'pc.tail1234.ts.net' } : {});
view.replaceChildren(page);
await new Promise((r) => setTimeout(r, 500));
window.__ready = true;
`;

function startFixtureServer() {
  const v2css = fs.readFileSync(path.join(PUBLIC, 'v2', 'css', 'v2.css'), 'utf8');
  const imports = ['./components/primitives.css layer(components)', './components/widgets.css layer(components)', './features/settings.css layer(features)', './features/settings-rules.css layer(features)'].filter((i) => !v2css.includes(i.split(' ')[0].replace('./', '')));
  const cssText = imports.length ? v2css.replace(/(@layer [^;]+;)/, `$1\n${imports.map((i) => `@import url('${i.split(' ')[0]}') ${i.split(' ').slice(1).join(' ')};`).join('\n')}`) : v2css;
  const calls = []; // every write
  const gets = []; // every read
  const fresh = () => ({ phone: false, settings: structuredClone(SETTINGS), missing: [], root: true, mode: 'ok' });
  let state = fresh();
  const ok = (res, data, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true, data })); };
  const refuse = (res, status, error) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(error)); };
  const body = (req) => new Promise((resolve) => { let s = ''; req.on('data', (c) => { s += c; }); req.on('end', () => resolve(s ? JSON.parse(s) : null)); });
  const merge = (a, b) => { for (const [k, v] of Object.entries(b)) { a[k] = v && typeof v === 'object' && !Array.isArray(v) ? merge(a[k] ?? {}, v) : v; } return a; };
  const status = () => ({ enabled: state.settings.engineReels.enabled, settings: NUMBERS, rootReady: state.root, missingTools: state.missing, jobs: [] });
  const api = async (req, res, url) => {
    const p = url.pathname;
    const data = req.method === 'GET' ? null : await body(req);
    if (req.method === 'GET') gets.push(p); else calls.push({ method: req.method, path: p, body: data });
    if (state.phone && (req.method !== 'GET' || p.startsWith('/api/engine-reels'))) return refuse(res, 403, LAPTOP_ONLY);
    if (req.method === 'GET') {
      if (p === '/api/settings') return ok(res, { settings: state.settings, problems: [], aiPause: null, brandMemory: {} });
      if (p === '/api/engine-reels/status') {
        if (state.mode === '401') return refuse(res, 401, { ok: false, error: { code: 'unauthorized', message: 'Sign in again' } });
        if (state.mode === '403') return refuse(res, 403, { ok: false, error: { code: 'forbidden', message: 'No' } });
        if (state.mode === '500') return refuse(res, 500, { ok: false, error: { code: 'boom', message: 'Server error at C:\\Users\\Gaurav\\data' } });
        return ok(res, status());
      }
      if (p === '/api/voices/kokoro') return ok(res, { modelReady: true, voices: [] });
      if (p === '/api/settings/voice-ref') return ok(res, { ready: false });
      if (p === '/api/voices') return ok(res, []);
      return ok(res, {});
    }
    if (p === '/api/settings' && req.method === 'PUT') { merge(state.settings, data); return ok(res, state.settings); }
    return ok(res, {});
  };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const json = (v) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
    if (url.pathname === '/__calls') return json(calls);
    if (url.pathname === '/__gets') return json(gets);
    if (url.pathname === '/__reset') {
      calls.length = 0; gets.length = 0; state = fresh();
      const q = url.searchParams;
      state.phone = q.get('phone') === '1';
      if (q.get('enabled') === '1') state.settings.engineReels.enabled = true;
      if (q.get('missing') !== null) state.missing = q.get('missing') === '__null__' ? null : q.get('missing').split(',').filter(Boolean);
      if (q.get('root') === '0') state.root = false;
      if (q.get('mode')) state.mode = q.get('mode');
      res.writeHead(200); res.end('ok'); return undefined;
    }
    if (url.pathname.startsWith('/api/')) return api(req, res, url);
    const generated = { '/fixture.html': ['text/html', FIXTURE_HTML], '/fixture.js': ['text/javascript', FIXTURE_JS], '/v2/css/fixture.css': ['text/css', cssText] }[url.pathname];
    if (generated) { res.writeHead(200, { 'content-type': generated[0] }); res.end(generated[1]); return undefined; }
    const file = path.join(PUBLIC, path.normalize(decodeURIComponent(url.pathname)));
    if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end('not found'); return undefined; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    res.end(fs.readFileSync(file));
    return undefined;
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
    const writes = async () => (await fetch(`${base}/__calls`)).json();
    const reads = async () => (await fetch(`${base}/__gets`)).json();
    /** Opens the Reel engine tab at `width` px. `set` shapes the fake server: { enabled, missing, root, mode }. phone: the fake answers laptop_only and the route asks the host name. */
    const open = async ({ width = 1440, phone = false, theme = '', set = {} } = {}) => {
      const q = new URLSearchParams({ phone: phone ? '1' : '0' });
      if (set.enabled) q.set('enabled', '1');
      if (set.missing !== undefined) q.set('missing', set.missing === null ? '__null__' : set.missing.join(',')); // null = the server could not read a program name
      if (set.root === false) q.set('root', '0');
      if (set.mode) q.set('mode', set.mode);
      await fetch(`${base}/__reset?${q}`);
      await send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 600 });
      await send('Page.navigate', { url: `${base}/fixture.html?n=${Math.random()}&tab=reel&phone=${phone ? 1 : 0}${theme ? `&theme=${theme}` : ''}` });
      for (let i = 0; i < 100; i += 1) {
        if (await evalJs('window.__ready === true').catch(() => false)) break;
        await sleep(150);
      }
      assert.equal(await evalJs('window.__ready === true'), true, 'the Reel engine tab drew');
      await evalJs('new Promise((r) => setTimeout(r, 150))'); // the status answer lands after the first draw
    };
    const shot = async (file) => {
      const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, Buffer.from(data, 'base64'));
    };
    const click = (selector) => evalJs(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const text = (selector) => evalJs(`document.querySelector(${JSON.stringify(selector)})?.textContent?.trim() ?? null`);
    return { evalJs, open, click, text, shot, writes, reads, close: async () => { await browser.close().catch(() => {}); server.close(); } };
  })();
  return booting;
}
test.after(async () => { if (booting) await (await booting).close(); });

const CHIP = '#pps-reel-status .pp-set-chip';
const overflowX = 'document.documentElement.scrollWidth > document.documentElement.clientWidth';
const statusOf = async ({ evalJs, text }) => ({ word: await text(CHIP), tone: await evalJs(`document.querySelector("${CHIP}")?.dataset.tone`), note: await text('#pps-reel-note'), noteHidden: await evalJs('document.getElementById("pps-reel-note")?.hidden'), where: await evalJs('[...document.querySelectorAll("section[aria-labelledby=pps-reel-h] .hint")].some((p) => /local-tools file/.test(p.textContent))') });

test('the Reel engine is the sixth tab, after Recordings, opened by ?tab=reel; the switch has its name, a calm explanation and an off start', { skip }, async () => {
  const s = await boot();
  await s.open();
  assert.deepEqual(await s.evalJs('[...document.querySelectorAll("#view [role=tab]")].map((t) => t.textContent.trim())'), ['Voice', 'Captions', 'Video', 'Sound and cuts', 'Recordings', 'Reel engine']);
  assert.equal(await s.evalJs('document.querySelector("#view [role=tab][aria-selected=true]").dataset.tab'), 'reel');
  assert.equal(await s.evalJs('document.querySelectorAll("#view h1").length'), 1);
  assert.equal(await s.evalJs('document.querySelector("#view h1").textContent'), 'Voice and video');
  const sw = '#pps-engineReels-enabled';
  assert.equal(await s.evalJs(`document.querySelector("${sw}").getAttribute("role")`), 'switch');
  assert.equal(await s.evalJs(`document.querySelector("${sw}").getAttribute("aria-checked")`), 'false');
  assert.equal(await s.text('#pps-engineReels-enabled-l'), 'Reel engine (3D reels)');
  assert.match(await s.text('#pps-engineReels-enabled-hint'), /3D reels from a reel folder on this PC.*opens Chrome.*memory and disk space.*off until you turn it on.*never publishes anything/);
  assert.equal(await s.text('#pps-reel-h'), 'Is it ready?');
  assert.match(await s.text('section[aria-labelledby="pps-reel-h"] p:last-of-type'), /\/\?ui=1.*Studio.*Poori AI video/);
  assert.equal(await s.evalJs(overflowX), false);
});

test('labels point at controls: the switch is named by its label and described by the hint and the status line, and every id they use exists', { skip }, async () => {
  const s = await boot();
  await s.open({ set: { missing: ['chrome'], enabled: true } });
  const sw = await s.evalJs(`(() => { const b = document.getElementById("pps-engineReels-enabled"); const ids = (a) => (b.getAttribute(a) || "").split(" ").filter(Boolean); return JSON.stringify({ labelled: ids("aria-labelledby").map((i) => !!document.getElementById(i)), described: ids("aria-describedby").map((i) => [i, !!document.getElementById(i)]), name: b.getAttribute("aria-labelledby") }); })()`);
  const r = JSON.parse(sw);
  assert.deepEqual(r.labelled, [true]);
  assert.ok(r.described.length >= 2 && r.described.every(([, there]) => there), JSON.stringify(r.described));
  assert.ok(r.described.some(([id]) => id === 'pps-reel-status'), 'the status line is read with the switch');
  assert.equal(await s.evalJs('document.querySelector("#pps-reel-h").closest("section").getAttribute("aria-labelledby")'), 'pps-reel-h');
});

for (const [name, set, want] of [
  ['switch on, nothing missing: Ready (green)', { enabled: true }, { word: 'Ready', tone: 'ok', noteHidden: true, where: false }],
  ['switch off: Switch is off (neutral)', {}, { word: 'Switch is off', tone: 'off', note: 'Turn the switch on and save to use it.', where: false }],
  ['on, the Chrome program missing: Not set up yet (amber) and where it is set', { enabled: true, missing: ['chrome'] }, { word: 'Not set up yet', tone: 'warn', note: 'The Chrome program was not found.', where: true }],
  ['on, two programs missing: both named in one sentence', { enabled: true, missing: ['chrome', 'rhubarb'] }, { word: 'Not set up yet', tone: 'warn', note: 'The Chrome program and the lip-sync tool were not found.', where: true }],
  ['on, only the reels folder missing: no "where programs are named" line', { enabled: true, root: false }, { word: 'Not set up yet', tone: 'warn', note: 'The reels folder was not found.', where: false }],
  ['on, a program name that is not valid (the server sent null)', { enabled: true, missing: null },{ word: 'Not set up yet', tone: 'warn', note: 'A reel engine setting or a program name is not valid.', where: true }],
  ['the status call fails with 500: Could not check, no scary text', { enabled: true, mode: '500' }, { word: 'Could not check', tone: 'off', note: 'Reload the page to check again.', where: false }],
  ['the status call is refused with 401: Could not check', { enabled: true, mode: '401' }, { word: 'Could not check', tone: 'off', where: false }],
  ['the status call is refused with 403: Could not check', { enabled: true, mode: '403' }, { word: 'Could not check', tone: 'off', where: false }],
]) {
  test(`status: ${name}`, { skip }, async () => {
    const s = await boot();
    await s.open({ set });
    const got = await statusOf(s);
    for (const [k, v] of Object.entries(want)) assert.equal(got[k], v, `${name}: ${k}`);
    assert.equal(await s.evalJs('document.querySelectorAll("#pps-reel-status .pp-set-chip svg, #pps-reel-status .pp-set-chip .i").length > 0'), true, 'an icon comes with the word (colour is never the only signal)');
    const page = await s.evalJs('document.getElementById("view").innerText');
    assert.doesNotMatch(page, /[A-Za-z]:\\|Server error|Sign in again|boom|forbidden|unauthorized|undefined|null/, 'no path of this PC, no server text');
  });
}

test('a path or a made-up name in the status never reaches the page (only ids the page knows become words)', { skip }, async () => {
  const s = await boot();
  await s.open({ set: { enabled: true, missing: ['chrome', 'C:\\Users\\Gaurav\\secret.exe', '<img src=x>'] } });
  const page = await s.evalJs('document.getElementById("view").innerHTML');
  assert.doesNotMatch(page, /secret\.exe|C:\\Users|<img src=x/);
  assert.doesNotMatch(await s.evalJs('document.getElementById("view").innerText'), /[A-Za-z]:\\/);
  assert.equal(await s.text('#pps-reel-note'), 'The Chrome program was not found.');
});

test('the switch saves through the page: it counts as one change, Save sends only engineReels.enabled, the status follows, and the page says it', { skip }, async () => {
  const s = await boot();
  await s.open();
  assert.equal((await statusOf(s)).word, 'Switch is off');
  await s.click('#pps-engineReels-enabled');
  assert.equal(await s.evalJs('document.getElementById("pps-engineReels-enabled").getAttribute("aria-checked")'), 'true');
  await s.evalJs('new Promise((r) => setTimeout(r, 150))');
  assert.match(await s.text('#view .savebar'), /1 unsaved change/);
  assert.equal((await statusOf(s)).word, 'Switch is off', 'the status says what is SAVED until Save is pressed');
  await s.click('#view .savebar [data-action=save]');
  await s.evalJs('new Promise((r) => setTimeout(r, 600))');
  const puts = (await s.writes()).filter((c) => c.method === 'PUT');
  assert.deepEqual(puts.map((c) => [c.path, c.body]), [['/api/settings', { engineReels: { enabled: true } }]]);
  assert.equal(await s.text('#pps-status'), 'Saved 1 change.');
  assert.equal((await statusOf(s)).word, 'Ready', 'the status was read again after the save');
  assert.equal(await s.text('#announce-polite'), 'Saved 1 change.', 'the page says Saved first and the status sentence does not cancel it');
  await s.evalJs('new Promise((r) => setTimeout(r, 1300))');
  assert.equal(await s.text('#announce-polite'), 'Reel engine: Ready.', 'then the new state is said, because it changed');
  assert.equal(await s.evalJs('document.querySelectorAll("#view .savebar").length'), 0);
});

test('saving a change to another field of Voice and video says Saved and nothing about the reel engine (the card did not change)', { skip }, async () => {
  const s = await boot();
  await s.open({ set: { enabled: true } });
  await s.evalJs('(() => { const e = document.getElementById("pps-production-voice-kokoroSpeed"); e.value = "1.2"; e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true })); })()');
  await s.evalJs('new Promise((r) => setTimeout(r, 1900))');
  assert.deepEqual((await s.writes()).filter((c) => c.method === 'PUT').map((c) => c.body), [{ production: { voice: { kokoroSpeed: 1.2 } } }]);
  assert.equal(await s.text('#announce-polite'), 'Saved 1 change.');
  assert.equal((await statusOf(s)).word, 'Ready');
});

test('Ctrl+S saves the switch too, and switching it off again is one more change and one more save', { skip }, async () => {
  const s = await boot();
  await s.open({ set: { enabled: true } });
  assert.equal((await statusOf(s)).word, 'Ready');
  await s.click('#pps-engineReels-enabled');
  assert.equal(await s.evalJs('document.getElementById("pps-engineReels-enabled").getAttribute("aria-checked")'), 'false');
  await s.evalJs('document.getElementById("pps-engineReels-enabled").dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true }))');
  await s.evalJs('new Promise((r) => setTimeout(r, 600))');
  assert.deepEqual((await s.writes()).filter((c) => c.method === 'PUT').map((c) => c.body), [{ engineReels: { enabled: false } }]);
  assert.equal(await s.text('#pps-status'), 'Saved 1 change.');
  assert.equal((await statusOf(s)).word, 'Switch is off');
});

test('a phone: the switch cannot be changed, the status says Only on the laptop, the laptop-only route is never asked and nothing is sent', { skip }, async () => {
  const s = await boot();
  await s.open({ width: 390, phone: true, set: { enabled: true } });
  assert.equal(await s.evalJs('document.getElementById("pps-engineReels-enabled").disabled'), true);
  assert.equal(await s.evalJs('document.getElementById("pps-engineReels-enabled").getAttribute("aria-disabled")'), 'true');
  const got = await statusOf(s);
  assert.deepEqual([got.word, got.tone], ['Only on the laptop', 'off']);
  assert.match(got.note, /reel engine runs on the laptop/);
  assert.equal(await s.evalJs('document.querySelector(".pps-note[data-tone=info]")?.innerText ?? ""'), 'Settings can only be changed on the laptop. A phone cannot change settings, secrets or accounts, so this page is read-only here.');
  assert.deepEqual((await s.reads()).filter((p) => p.startsWith('/api/engine-reels')), [], 'a phone does not ask the laptop-only route');
  const before = await s.evalJs('document.getElementById("pps-engineReels-enabled").getAttribute("aria-checked")');
  await s.click('#pps-engineReels-enabled');
  assert.equal(await s.evalJs('document.getElementById("pps-engineReels-enabled").getAttribute("aria-checked")'), before, 'a click does not flip it');
  assert.equal(await s.evalJs('document.querySelectorAll("#view .savebar").length'), 0, 'no change, no save bar');
  assert.deepEqual(await s.writes(), []);
  assert.equal(await s.evalJs(overflowX), false);
});

for (const width of [390, 1280, 1440]) {
  test(`at ${width}: the Reel engine tab has no sideways scroll, every target is at least ${MIN_TARGET} px, and the tab stays short`, { skip }, async () => {
    const s = await boot();
    await s.open({ width, set: { enabled: true, missing: ['chrome', 'rhubarb'] } });
    const m = JSON.parse(await s.evalJs(`JSON.stringify({
      h: document.getElementById('view').scrollHeight,
      wide: ${overflowX},
      small: [...document.querySelectorAll('#view .pp-tabs__panel:not([hidden]) :is(button, .switch, select, input:not([type=hidden])), #view .pps-nav-link, #view [role=tab]')].filter((e) => e.getClientRects().length && e.getBoundingClientRect().height < ${MIN_TARGET} - 0.5).map((e) => (e.id || e.className || e.tagName) + ' ' + Math.round(e.getBoundingClientRect().height)),
      clipped: [...document.querySelectorAll('#view .pps-cards, #view .pps-card, #view .pps-switch')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.className),
    })`));
    assert.equal(m.wide, false, 'sideways scroll');
    assert.deepEqual(m.small, [], 'targets under 44 px');
    assert.deepEqual(m.clipped, [], 'a box that is wider than itself');
    if (width < 600) assert.ok(m.h <= MAX_HEIGHT_PHONE, `${m.h} px is taller than ${MAX_HEIGHT_PHONE}`);
  });
}

test('the status card shows no scrollbar-sized text: at 390 the note and the hints wrap inside the card', { skip }, async () => {
  const s = await boot();
  await s.open({ width: 390, set: { enabled: true, missing: ['chrome', 'puppeteer', 'python', 'rhubarb', 'rig'] } });
  assert.equal(await s.text('#pps-reel-note'), 'The Chrome program, the helper that drives Chrome, Python, the lip-sync tool and the presenter rig folder were not found.');
  assert.equal(await s.evalJs('[...document.querySelectorAll("#pps-reel-h ~ p")].every((p) => p.scrollWidth <= p.clientWidth + 1)'), true);
  assert.equal(await s.evalJs('document.querySelector("#pps-reel-h ~ p code.pps-nowrap").getClientRects().length'), 1, 'the classic address /?ui=1 is not broken across two lines');
});

test('screenshots (only when REEL_SHOTS_DIR is set): every state, 390 and 1280, light and dark', { skip: skip || (SHOTS ? false : 'set REEL_SHOTS_DIR to write screenshots') }, async () => {
  const s = await boot();
  const states = { ready: { enabled: true }, off: {}, 'not-set-up': { enabled: true, missing: ['chrome', 'rhubarb'] }, 'could-not-check': { enabled: true, mode: '500' } };
  for (const theme of ['light', 'dark']) {
    for (const width of [390, 1280]) {
      for (const [name, set] of Object.entries(states)) {
        await s.open({ width, theme, set });
        await s.shot(path.join(SHOTS, `reel-${name}-${width}-${theme}.png`));
      }
    }
    await s.open({ width: 390, theme, phone: true, set: { enabled: true } });
    await s.shot(path.join(SHOTS, `reel-phone-390-${theme}.png`));
  }
  assert.ok(fs.existsSync(path.join(SHOTS, 'reel-ready-1280-dark.png')));
});
