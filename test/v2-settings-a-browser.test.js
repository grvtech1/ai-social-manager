// R4-V2 P7-S1 browser test (integration worktree only; the merge captain runs it; the builder wrote it and ran `node --check` only).
// Settings part 1 (Accounts, System, AI) drawn through the REAL route of P7-S2 (settings.route.js: header, section menu, save bar), the real view
// modules and the real stylesheets, against a small fake API served by this file
// (no app server, no real data). Checks: labels and aria-describedby, the save bar only after a change, Stop all publishing starts on Cancel, a key is
// sent once and never shown, a phone sees every page read-only with the laptop reason, each section stays under 2,500 px at 390, no sideways overflow,
// 44 px targets on a phone, and the PC layout (1440): account cards side by side, one h1, tabs with the right ARIA.
// Needs public/v2/css/v2.css to import features/settings.css and features/settings-rules.css (the captain adds the lines; until then the fixture adds them).
// Run (PowerShell, from the integration worktree): node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-settings-a-browser.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';
import { APP_DIR } from '../scripts/owner-paths.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(root, 'public');
const skip = !locateBrowser() ? 'no browser installed' : false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const MAX_HEIGHT_PHONE = 2500;
const SECRET = 'sk-BROWSER-TEST-KEY-987654';
const LAPTOP_ONLY = { ok: false, error: { code: 'laptop_only', message: 'Do this on the laptop: a phone cannot change secrets, settings, accounts, Telegram, sources, backups or pairing' } };

const SETTINGS = {
  brand: { name: 'AI PopUp', handles: { instagram: 'aipop_up', youtube: 'aipopup' } }, production: { voice: { provider: 'kokoro' } },
  ai: { provider: 'gemini', freeFallbacks: true, fallbackChain: ['gemini', 'openrouter'], cacheResponses: true, gemini: { model: 'gemini-3.8-flash', freeTier: true, inputPerMTok: 0, outputPerMTok: 0 },
    fallbackModels: { gemini: 'gemini-3.7-flash', openrouter: 'x:free', groq: 'openai/gpt-oss-20b', cloudflare: '@cf/openai/gpt-oss-20b' },
    taskProviders: { ideas: 'gemini', extract: 'gemini', script: 'gemini', imagepost: 'gemini', scene: 'gemini', comments: 'gemini' },
    anthropic: { effort: 'high', maxTokens: 16000 }, openaiCompatible: { baseUrl: 'https://api.openai.com/v1', inputPerMTok: 1, outputPerMTok: 2 }, local: { baseUrl: 'http://127.0.0.1:11434', contextTokens: 4096, maxOutputTokens: 1024, threads: 2, timeoutSeconds: 120 } },
  budget: { dailyUsd: 1, monthlyUsd: 10, perJobMaxUsd: 1 }, backup: { keep: 7, dailyTime: '03:15', copyToDir: '', pruneRendersAfterDays: 14 },
  cloud: { enabled: true, accelerator: 'NvidiaTeslaT4', batchDelayMinutes: 5, maxWaitMinutes: 120, fallbackToLaptop: true, keepOnKaggle: false },
};
const ACCOUNTS = { mode: 'publish_approved', youtube: { status: 'connected', account_name: 'Asha', token_expires_at: '2027-01-01T00:00:00Z', clientConfigured: true, requestedScopes: [] }, instagram: { status: 'expired', appConfigured: true, details: {} }, facebook: { status: 'disconnected', appConfigured: false, requestedScopes: [], details: {} } };
// What the older publishing page (Accounts > More tools) shows with real data: posts with long titles, links and errors, and a weekly bundle with the folder it was written to.
const LOCAL_FOLDER = path.join(APP_DIR, 'data', 'exports', 'week-2026-11-09');
const POSTS = [
  { id: 'p1', content_id: 'c1', title: 'Ek AI sawaal = kitni bijli? Purana 10x number, naya naap, aur India ke data centers', mode: 'api', platform: 'youtube', state: 'failed', scheduled_at: '2026-11-08T12:30:00Z', published_at: null, remote_url: null, cover: 'failed: the platform refused the thumbnail', last_error: 'YouTube reply failed: quotaExceeded for the daily limit of this project', recovery_hint: 'Try again after midnight Pacific time.', attemptsLog: [{ attempt_no: 1, started_at: '2026-11-07T10:00:00Z', outcome: 'failed', error: 'quotaExceeded' }], needsManualCheck: false },
  { id: 'p2', content_id: 'c2', title: 'Government agencies driving AI adoption in India: GitHub\u2019s Sharryn Napier', mode: 'api', platform: 'instagram', state: 'published', scheduled_at: '2026-11-02T12:30:00Z', published_at: '2026-11-02T12:31:00Z', remote_url: 'https://www.instagram.com/reel/DRxyzAbCdEfGhIjKlMnOpQrStUvWxYz0123456789/', cover: 'set', last_error: null, recovery_hint: null, attemptsLog: [], needsManualCheck: false },
  { id: 'p3', content_id: 'c3', title: 'Apple MacBook Pro mein pehli baar touch screen', mode: 'manual', platform: 'youtube', state: 'scheduled', scheduled_at: '2026-11-09T12:30:00Z', published_at: null, remote_url: null, cover: null, last_error: null, recovery_hint: null, attemptsLog: [], needsManualCheck: false },
];
const BUNDLES = [{ data: { videos: 3, start: '2026-11-09', end: '2026-11-15', spare: 1, dir: LOCAL_FOLDER, problems: ['Reel 2 (Ek AI sawaal = kitni bijli): the video file is missing', 'Reel 3 (Cursor marketplace pe nakli Claude Code extension): no thumbnail'] } }];
const SECRETS = [{ name: 'gemini_api_key', label: 'Gemini API key', group: 'AI', configured: true, updatedAt: '2026-11-01T00:00:00Z' }, { name: 'groq_api_key', label: 'Groq API key', group: 'AI', configured: false }];
const OPS = { ops: { emergencyStop: false, paused: { worker: false, scheduler: false, paidGeneration: false, publishing: false } }, worker: { running: true, current: null }, lastSchedulerTick: '2026-11-06T09:00:00Z', sleepGaps: [], vault: { configured: false }, backups: [{ name: 'b1', createdAt: '2026-11-05T00:00:00Z', databaseOnly: true, size: 5e6 }] };

const FIXTURE_HTML = '<!doctype html><html lang="en" data-look="reelpop" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/v2/css/fixture.css"></head><body><div id="announce-polite" class="u-sr-only" aria-live="polite"></div><div id="alert-region" class="u-sr-only" role="alert"></div><main id="view" data-kind="v2"></main><script type="module" src="/fixture.js"></script></body></html>';
const FIXTURE_JS = `
const q = new URLSearchParams(location.search);
location.hash = '#/settings/' + q.get('section') + (q.get('tab') ? '?tab=' + q.get('tab') : '');
const view = document.getElementById('view');
const page = document.createElement('div');
const mod = await import('/v2/features/settings/settings.route.js');
// a phone is the Tailscale address: the route asks the host name, as the server does
window.__handle = await mod.render(page, [q.get('section')], q.get('tab') ? { tab: q.get('tab') } : {}, q.get('phone') === '1' ? { hostname: 'pc.tail1234.ts.net' } : {});
view.replaceChildren(page);
await new Promise((r) => setTimeout(r, 600));
window.__ready = true;
`;

function startFixtureServer() {
  const v2css = fs.readFileSync(path.join(PUBLIC, 'v2', 'css', 'v2.css'), 'utf8');
  const imports = ['./components/primitives.css layer(components)', './components/widgets.css layer(components)', './features/settings.css layer(features)', './features/settings-rules.css layer(features)'].filter((i) => !v2css.includes(i.split(' ')[0].replace('./', '')));
  const cssText = imports.length ? v2css.replace(/(@layer [^;]+;)/, `$1\n${imports.map((i) => `@import url('${i.split(' ')[0]}') ${i.split(' ').slice(1).join(' ')};`).join('\n')}`) : v2css;
  const calls = [];
  const state = { phone: false, settings: structuredClone(SETTINGS), secrets: structuredClone(SECRETS), ops: structuredClone(OPS) };
  const ok = (res, data, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true, data })); };
  const laptopOnly = (res) => { res.writeHead(403, { 'content-type': 'application/json' }); res.end(JSON.stringify(LAPTOP_ONLY)); };
  const body = (req) => new Promise((resolve) => { let s = ''; req.on('data', (c) => { s += c; }); req.on('end', () => resolve(s ? JSON.parse(s) : null)); });
  const merge = (a, b) => { for (const [k, v] of Object.entries(b)) { a[k] = v && typeof v === 'object' && !Array.isArray(v) ? merge(a[k] ?? {}, v) : v; } return a; };
  const api = async (req, res, url) => {
    const p = url.pathname;
    const method = req.method;
    const data = method === 'GET' ? null : await body(req);
    if (method !== 'GET') calls.push({ method, path: p, body: data });
    if (state.phone && (method !== 'GET' || p === '/api/telegram' || p === '/api/phone')) return laptopOnly(res);
    if (method === 'GET') {
      if (p === '/api/telegram') return ok(res, {});
      if (p === '/api/settings') return ok(res, { settings: state.settings, problems: [], aiPause: null, brandMemory: {} });
      if (p === '/api/accounts') return ok(res, ACCOUNTS);
      if (p === '/api/phone') return ok(res, { tailscale: { installed: true, running: true, httpsReady: true }, serving: true, host: 'pc.ts.net', url: 'https://pc.ts.net', devices: [{ id: 'd1', name: 'Pixel 7', createdAt: '2026-10-01T00:00:00Z', lastSeenAt: '2026-11-05T00:00:00Z' }] });
      if (p === '/api/secrets') return ok(res, state.secrets);
      if (p === '/api/ai/models') return ok(res, { models: [{ id: 'gemini-3.8-flash', price: { inputPerMTok: 0.3, outputPerMTok: 2.5 } }, { id: 'gemini-3.7-flash', price: { freeTier: true } }], source: 'live', note: 'Fresh from Google', keySet: true });
      if (p === '/api/ai/health') return ok(res, { legs: [] });
      if (p === '/api/production/tools') return ok(res, { localAi: { ready: false, note: 'Not installed' }, speech: { ready: true, note: 'Ready' }, ffmpeg: { ready: true, note: 'Ready' } });
      if (p === '/api/ops') return ok(res, state.ops);
      if (p === '/api/posts') return ok(res, POSTS);
      if (p === '/api/bundles') return ok(res, BUNDLES);
      if (p === '/api/jobs') return ok(res, []);
      return ok(res, {});
    }
    if (p === '/api/settings') { merge(state.settings, data); return ok(res, state.settings); }
    if (p === '/api/secrets/gemini_api_key' && method === 'PUT') { res.writeHead(500, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: false, error: { code: 'boom', message: 'Server error' } })); return undefined; }
    if (p.startsWith('/api/secrets/') && method === 'PUT') { const row = state.secrets.find((s) => `/api/secrets/${s.name}` === p); if (row) row.configured = true; }
    if (p === '/api/ops/emergency-stop') { state.ops.ops.emergencyStop = data.on; return ok(res, { emergencyStop: data.on }); }
    return ok(res, {});
  };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/__calls') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(calls)); return; }
    if (url.pathname === '/__reset') { calls.length = 0; state.phone = url.searchParams.get('phone') === '1'; state.settings = structuredClone(SETTINGS); state.secrets = structuredClone(SECRETS); state.ops = structuredClone(OPS); res.writeHead(200); res.end('ok'); return; }
    if (url.pathname.startsWith('/api/')) return api(req, res, url);
    const generated = { '/fixture.html': ['text/html', FIXTURE_HTML], '/fixture.js': ['text/javascript', FIXTURE_JS], '/v2/css/fixture.css': ['text/css', cssText] }[url.pathname];
    if (generated) { res.writeHead(200, { 'content-type': generated[0] }); res.end(generated[1]); return; }
    const file = path.join(PUBLIC, path.normalize(decodeURIComponent(url.pathname)));
    if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}`, calls })));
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
    const calls = async () => (await fetch(`${base}/__calls`)).json();
    /** Opens a section at `width` px. phone: the fake server answers laptop_only, as the real one does for a paired phone. */
    const open = async ({ section, tab = '', width = 1440, phone = false }) => {
      await fetch(`${base}/__reset?phone=${phone ? 1 : 0}`);
      await send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 600 });
      await send('Page.navigate', { url: `${base}/fixture.html?n=${Math.random()}&section=${section}&tab=${tab}&phone=${phone ? 1 : 0}` });
      for (let i = 0; i < 100; i += 1) {
        if (await evalJs('window.__ready === true').catch(() => false)) break;
        await sleep(150);
      }
      assert.equal(await evalJs('window.__ready === true'), true, `${section} ${tab} drew`);
    };
    const click = (selector) => evalJs(`document.querySelector(${JSON.stringify(selector)}).click()`);
    return { evalJs, open, click, calls, close: async () => { await browser.close().catch(() => {}); server.close(); } };
  })();
  return booting;
}
test.after(async () => { if (booting) await (await booting).close(); });

const unlabelled = `[...document.querySelectorAll('#view input:not([type=hidden]):not([type=radio]), #view select, #view textarea')].filter((el) => !el.labels?.length && !el.getAttribute('aria-label') && !el.getAttribute('aria-labelledby')).length`;
const overflowX = 'document.documentElement.scrollWidth > document.documentElement.clientWidth';

test('Accounts at 1440: one h1, tabs with the right ARIA, three account cards side by side, every field labelled', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ section: 'accounts' });
  assert.equal(await evalJs('document.querySelectorAll("#view h1").length'), 1);
  assert.equal(await evalJs('document.querySelector("[role=tablist]").getAttribute("aria-label").length > 0'), true);
  assert.equal(await evalJs('document.querySelectorAll("[role=tab][aria-selected=true]").length'), 1);
  assert.equal(await evalJs('document.querySelectorAll("[role=tabpanel]:not([hidden])").length'), 1);
  const tops = await evalJs('[...document.querySelectorAll("#acct-youtube, #acct-instagram, #acct-facebook")].map((e) => Math.round(e.getBoundingClientRect().top))');
  assert.equal(new Set(tops).size, 1, `the three account cards share one row at 1440 (tops ${tops})`);
  assert.equal(await evalJs(unlabelled), 0, 'every control has a name');
  assert.equal(await evalJs(overflowX), false);
});

test('Accounts: Disconnect asks first and the question starts on Cancel; Cancel sends nothing', { skip }, async () => {
  const { evalJs, open, click, calls } = await boot();
  await open({ section: 'accounts' });
  await click('#acct-youtube [data-action="acct-disconnect"]');
  await sleep(300);
  assert.equal(await evalJs('document.activeElement.getAttribute("data-dialog-role")'), 'cancel');
  assert.equal(await evalJs('document.querySelector("dialog.pp-dialog").getAttribute("role")'), 'alertdialog');
  await click('dialog [data-dialog-role="cancel"]');
  await sleep(300);
  assert.equal((await calls()).filter((c) => c.path.includes('disconnect')).length, 0);
});

test('Keys: a key is sent once in one PUT, the field is emptied, and the value is nowhere on the page', { skip }, async () => {
  const { evalJs, open, click, calls } = await boot();
  await open({ section: 'ai', tab: 'secrets' });
  assert.equal(await evalJs('document.querySelector("#secret-groq_api_key").value'), '');
  await evalJs(`(() => { const i = document.querySelector('#secret-groq_api_key'); i.value = ${JSON.stringify(SECRET)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await click('[data-secret-row="groq_api_key"] [data-action="secret-save"]');
  await sleep(700);
  const puts = (await calls()).filter((c) => c.method === 'PUT' && c.path === '/api/secrets/groq_api_key');
  assert.equal(puts.length, 1);
  assert.deepEqual(puts[0].body, { value: SECRET });
  assert.equal(await evalJs(`document.documentElement.innerText.includes(${JSON.stringify(SECRET)}) || document.documentElement.outerHTML.includes(${JSON.stringify(SECRET)})`), false, 'the key is not on the page, not even in an attribute');
  assert.equal(await evalJs('document.querySelectorAll("#view input[type=password]").length > 0'), true);
  assert.equal(await evalJs('[...document.querySelectorAll("#view input[type=password]")].every((i) => i.value === "")'), true);
});

test('Keys: Replace asks first (Cancel is the default); a failed save is drawn in the row and says the old key is still in use', { skip }, async () => {
  const { evalJs, open, click, calls } = await boot();
  await open({ section: 'ai', tab: 'secrets' });
  await evalJs(`(() => { const i = document.querySelector('#secret-gemini_api_key'); i.value = ${JSON.stringify(SECRET)}; })()`);
  await click('[data-secret-row="gemini_api_key"] [data-action="secret-save"]');
  await sleep(300);
  assert.equal(await evalJs('document.activeElement.getAttribute("data-dialog-role")'), 'cancel');
  await click('dialog [data-dialog-role="cancel"]');
  await sleep(300);
  assert.equal((await calls()).filter((c) => c.path.startsWith('/api/secrets/')).length, 0, 'Cancel sends nothing');
  await evalJs(`document.querySelector('#secret-gemini_api_key').value = ${JSON.stringify(SECRET)}`);
  await click('[data-secret-row="gemini_api_key"] [data-action="secret-save"]');
  await sleep(300);
  await click('dialog [data-dialog-role="confirm"]');
  await sleep(700);
  const text = await evalJs(`document.querySelector('[data-secret-row="gemini_api_key"] .pp-set-problem')?.innerText ?? ""`);
  assert.match(text, /old key is still in use/, 'a sighted person sees what happened');
  const id = await evalJs(`document.querySelector('[data-secret-row="gemini_api_key"] .pp-set-problem').id`);
  assert.match(await evalJs('document.querySelector("#secret-gemini_api_key").getAttribute("aria-describedby")'), new RegExp(id));
  assert.equal(await evalJs('document.querySelector("#secret-gemini_api_key").value'), '');
  assert.equal(await evalJs('document.documentElement.outerHTML.includes(' + JSON.stringify(SECRET) + ')'), false);
});

test('AI: the save bar appears only after a change, says "Save 1 change", goes away when the change is typed back, and a bad number sends nothing', { skip }, async () => {
  const { evalJs, open, click, calls } = await boot();
  await open({ section: 'ai' });
  assert.equal(await evalJs('document.querySelector(".savebar")'), null, 'no save bar before a change');
  const type = (id, value) => evalJs(`(() => { const i = document.querySelector('#${id}'); i.value = ${JSON.stringify(value)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await type('set-budget-dailyUsd', '2');
  assert.match(await evalJs('document.querySelector(".savebar").innerText'), /Save 1 change/);
  await type('set-budget-dailyUsd', '1');
  assert.equal(await evalJs('document.querySelector(".savebar")'), null, 'typing it back is no change');
  await type('set-budget-dailyUsd', 'abc');
  await click('.savebar [data-action="save"]');
  await sleep(300);
  assert.equal(await evalJs('document.querySelector("#set-budget-dailyUsd").getAttribute("aria-invalid")'), 'true');
  assert.match(await evalJs('document.querySelector("#set-budget-dailyUsd").getAttribute("aria-describedby")'), /set-budget-dailyUsd-err/);
  assert.equal((await calls()).filter((c) => c.path === '/api/settings').length, 0, 'nothing was sent');
  await type('set-budget-dailyUsd', '3');
  await click('.savebar [data-action="save"]');
  await sleep(500);
  const puts = (await calls()).filter((c) => c.path === '/api/settings');
  assert.equal(puts.length, 1);
  assert.deepEqual(puts[0].body, { budget: { dailyUsd: 3 } }, 'only the changed field is sent');
  assert.equal(await evalJs('document.querySelector(".savebar")'), null, 'the save bar is gone after saving');
});

test('System: Stop all publishing starts on Cancel; Cancel sends nothing; confirming sends one stop', { skip }, async () => {
  const { evalJs, open, click, calls } = await boot();
  await open({ section: 'system' });
  await click('[data-action="estop"]');
  await sleep(300);
  assert.equal(await evalJs('document.activeElement.getAttribute("data-dialog-role")'), 'cancel');
  await click('dialog [data-dialog-role="cancel"]');
  await sleep(300);
  assert.equal((await calls()).filter((c) => c.path === '/api/ops/emergency-stop').length, 0);
  await click('[data-action="estop"]');
  await sleep(300);
  await click('dialog [data-dialog-role="confirm"]');
  await sleep(600);
  const stops = (await calls()).filter((c) => c.path === '/api/ops/emergency-stop');
  assert.equal(stops.length, 1);
  assert.deepEqual(stops[0].body, { on: true });
});

test('System: a pause switch acts at once (one call, one flip) and has a visible name', { skip }, async () => {
  const { evalJs, open, click, calls } = await boot();
  await open({ section: 'system' });
  // a switch that is ON means the part is running (as on the Automations page): publishing runs, so it starts ON; one click pauses it, a second one resumes it
  assert.equal(await evalJs('document.querySelector("#pause-publishing").getAttribute("aria-checked")'), 'true', 'running = on');
  await click('#pause-publishing');
  await sleep(400);
  assert.equal(await evalJs('document.querySelector("#pause-publishing").getAttribute("aria-checked")'), 'false', 'paused = off');
  const pauses = (await calls()).filter((c) => c.path === '/api/ops/pause');
  assert.equal(pauses.length, 1);
  assert.deepEqual(pauses[0].body, { component: 'publishing', paused: true });
  assert.equal(await evalJs('document.querySelector("#pause-publishing").getAttribute("aria-labelledby")'), 'pause-publishing-l');
  await click('#pause-publishing');
  await sleep(400);
  assert.equal(await evalJs('document.querySelector("#pause-publishing").getAttribute("aria-checked")'), 'true', 'resumed = on again');
  const both = (await calls()).filter((c) => c.path === '/api/ops/pause');
  assert.deepEqual(both.map((c) => c.body.paused), [true, false], 'one call to pause, one to resume');
});

for (const [section, tab] of [['accounts', ''], ['accounts', 'phone'], ['ai', ''], ['ai', 'secrets'], ['system', ''], ['system', 'advanced']]) {
  test(`phone 390, ${section} ${tab || 'first tab'}: read-only with the laptop reason, nothing changes, under ${MAX_HEIGHT_PHONE} px, no sideways scroll, 44 px targets`, { skip }, async () => {
    const { evalJs, open, calls } = await boot();
    await open({ section, tab, width: 390, phone: true });
    assert.match(await evalJs('document.querySelector(".pps-note[data-tone=info]").innerText'), /only be changed on the laptop/);
    assert.equal(await evalJs('[...document.querySelectorAll("#view input, #view select:not(.pps-nav-select):not(.pps-part-select), #view textarea")].every((e) => e.disabled)'), true, 'every settings field is unavailable (Phase 5 navigation selects are excluded)');
    assert.equal(await evalJs('[...document.querySelectorAll("#view .btn[data-action]")].every((b) => b.getAttribute("aria-disabled") === "true" || b.tagName === "A" || ["tab-retry", "health-refresh", "phone-refresh", "job-log", "goto-card", "to-keys", "ai-keys", "estop"].includes(b.dataset.action))'), true, 'a button that changes something is unavailable (Stop all publishing is the one a phone may use: a stop is safe anywhere)');
    assert.equal(await evalJs('document.querySelector(".savebar")'), null);
    const h = await evalJs('document.getElementById("view").scrollHeight');
    assert.ok(h <= MAX_HEIGHT_PHONE, `${section} ${tab} is ${h} px tall at 390 (limit ${MAX_HEIGHT_PHONE})`);
    assert.equal(await evalJs(overflowX), false, 'no sideways scroll');
    const small = await evalJs('[...document.querySelectorAll("#view .btn, #view input:not([type=radio]):not([type=checkbox]), #view select")].filter((e) => e.getBoundingClientRect().height > 0 && e.getBoundingClientRect().height < 44).length');
    assert.equal(small, 0, 'every button and field is at least 44 px tall');
    assert.equal((await calls()).length, 0, 'a phone changed nothing');
  });
}

test('phone 390: Accounts still reads (cards and checklist show) and the account actions say why they are unavailable', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ section: 'accounts', width: 390, phone: true });
  assert.equal(await evalJs('document.querySelectorAll("#view h1").length'), 1, 'the route draws the one h1');
  assert.equal(await evalJs('document.querySelectorAll("#acct-youtube, #acct-instagram, #acct-facebook").length'), 3);
  assert.equal(await evalJs('document.querySelectorAll(".btn-why").length > 0'), true);
  assert.match(await evalJs('document.querySelector(".btn-why").innerText'), /laptop/);
});

// ---------- Accounts > More tools (the older publishing and assets pages) on a phone, with real-looking data (wave 4 real-data preview) ----------
// It was 22,888 px tall at 390 and clipped on the right with no way to scroll: html and body clip sideways overflow, so anything wider than the screen is lost.
// A legacy table must scroll inside its own box, a heading must wrap instead of being cut with "...", and a folder on this PC must not be printed.
const BRIDGE_ESCAPES = `(() => { const W = document.documentElement.clientWidth; const out = []; for (const e of document.querySelectorAll('#view .pp-bridge *')) { const r = e.getBoundingClientRect(); if (r.width === 0 || r.right <= W + 1) continue; let scroller = false; for (let p = e.parentElement; p && p.id !== 'view'; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if ((o === 'auto' || o === 'scroll') && p.getBoundingClientRect().right <= W + 1) { scroller = true; break; } } if (!scroller) out.push(e.tagName.toLowerCase() + '.' + String(e.className).split(' ')[0] + ' right=' + Math.round(r.right)); } return JSON.stringify(out.slice(0, 8)); })()`;
const BRIDGE_CUT = `JSON.stringify([...document.querySelectorAll('#view .pp-bridge h2, #view .pp-bridge h3, #view .pp-bridge summary')].filter((h) => h.scrollWidth > h.clientWidth + 1).map((h) => h.textContent.trim().slice(0, 50)))`;
const BRIDGE_CELLS = `JSON.stringify([...document.querySelectorAll('#view .pp-bridge td')].map((td) => [Math.round(td.getBoundingClientRect().width), td.innerText.trim().length]))`;
// The Result column of the Posts table holds the link, the cover line and the plain error with what to try: it must be wide enough to read (14 rem = 224 px), so a row is not a tall
// column of one word per line (round 2 of the preview: the page was 15,788 px at 390 and 14,005 at 1440 with real data). `rows` = [result cell width, row height, page height].
const BRIDGE_RESULT = `JSON.stringify({ page: document.documentElement.scrollHeight, rows: [...document.querySelectorAll('#view .pp-bridge tbody tr')].map((tr) => [Math.round(tr.children[4].getBoundingClientRect().width), Math.round(tr.getBoundingClientRect().height)]) })`;
const RESULT_MIN = 224;
async function openTools(width) {
  const { evalJs, open } = await boot();
  await open({ section: 'accounts', tab: 'tools', width });
  for (let i = 0; i < 80 && !(await evalJs('Boolean(document.querySelector("#view .pp-bridge table")) && /Posts/.test(document.querySelector("#view .pp-bridge")?.innerText ?? "")')); i += 1) await sleep(200);
  await sleep(500);
  return evalJs;
}

test('phone 390, Accounts > More tools: nothing is cut off on the right, a heading wraps, the tables scroll inside their own box, and no folder of this PC is printed', { skip, timeout: 180_000 }, async () => {
  const evalJs = await openTools(390);
  assert.equal(await evalJs(BRIDGE_ESCAPES), '[]', 'nothing sticks out past the screen (outside a box that scrolls)');
  assert.equal(await evalJs(BRIDGE_CUT), '[]', 'no heading is cut with an ellipsis');
  const text = await evalJs('document.querySelector("#view .pp-bridge").innerText');
  assert.doesNotMatch(text, /(?<![A-Za-z0-9])[A-Za-z]:(?:\\|\/(?!\/))/, 'no folder of this PC is shown: ' + (text.match(/.{0,30}(?<![A-Za-z0-9])[A-Za-z]:(?:\\|\/(?!\/)).{0,40}/)?.[0] ?? ''));
  assert.equal(text.includes('Users'), false, 'not even the user name');
  assert.match(text, /Not exported/, 'the problems of the bundle are still listed');
  assert.equal(await evalJs('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), true, 'no sideways scroll of the page');
  const res = JSON.parse(await evalJs(BRIDGE_RESULT));
  for (const [w, h] of res.rows) {
    assert.ok(w >= RESULT_MIN, `the Result column is ${w} px wide at 390 (at least ${RESULT_MIN}); the row is ${h} px tall`);
    assert.ok(h <= 260, `a row of the Posts table is ${h} px tall (the Result column is ${w} px wide)`);
  }
});

test('desktop 1440, Accounts > More tools: no folder of this PC is shown and the Posts table is not squeezed (cells at least 96 px, the title column at least 192 px)', { skip, timeout: 180_000 }, async () => {
  const evalJs = await openTools(1440);
  assert.equal(await evalJs(BRIDGE_ESCAPES), '[]', 'nothing sticks out past the screen');
  const text = await evalJs('document.querySelector("#view .pp-bridge").innerText');
  assert.equal(text.includes('Users'), false, 'no folder of this PC (not even the user name)');
  const rows = JSON.parse(await evalJs('JSON.stringify([...document.querySelectorAll("#view .pp-bridge tbody tr")].map((tr) => [...tr.children].map((td) => Math.round(td.getBoundingClientRect().width))))'));
  assert.ok(rows.length >= 3, 'the three posts are drawn');
  for (const row of rows) {
    assert.ok(row[0] >= 192, `the title column is ${row[0]} px`);
    assert.ok(row.slice(1).every((w) => w >= 96), `every other cell is at least 96 px wide: ${row.join(', ')}`);
  }
  const res = JSON.parse(await evalJs(BRIDGE_RESULT));
  for (const [w, h] of res.rows) {
    assert.ok(w >= RESULT_MIN, `the Result column is ${w} px wide at 1440 (at least ${RESULT_MIN}); the row is ${h} px tall`);
    assert.ok(h <= 220, `a row of the Posts table is ${h} px tall at 1440 (the Result column is ${w} px wide)`);
  }
  assert.match(await evalJs('document.querySelector("#view .pp-bridge p.small > .help")?.getBoundingClientRect().top - document.querySelector("#view .pp-bridge p.small > .help")?.previousSibling?.parentElement.getBoundingClientRect().top > 0 ? "below" : "same line"'), /below/, 'the "Not exported" line starts below the "Latest" line');
});
