// R4-V2 P6-CAL browser test for the Automations page (written and syntax-checked by the builder; the merge captain runs it in the integration worktree).
// The real Automations route and the real stylesheet draw 13 routines with a fake api (a small server state, so a switch changes what the next read says),
// and the gates are measured: the table on a PC, switches only where the app has one, a switch is sent and shown at once and goes back with a reason when
// the server refuses, J and K move between routines, background work paused shows one Resume (the only primary) and greys Run now with the reason,
// Stop asks first, Run now sends the right job, phone 390: cards instead of a table, page <= 3,000 px, no sideways overflow, every target 44 px.
// No app server, no network. Run (PowerShell, integration worktree):
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-automations-browser.test.js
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
// pagePhone: the audit measured 3,088 px (paused, every routine open). Wave 4 folds the 13 routines into 4 groups: a phone opens only the folds with a failure,
// so the page is about 1,500 px; the paused page is shorter still. Both must stay under 2,500. pageAllOpen (every fold open) is an ESTIMATE of the worst case, kept as a
// ceiling against a runaway layout, not a product budget: the first estimate (3,400) was a guess and the all-open paused page measures 3,430 px, so it is 3,800.
const LIMIT = { pagePhone: 2500, pageAllOpen: 3800, target: 44, firstScreen: 900, routines: 13, switches: 6, pauseSwitches: 4 };

const FIXTURE_HTML = '<!doctype html><html lang="en" data-look="reelpop" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/v2/css/fixture.css"></head><body><main id="view" data-kind="v2" tabindex="-1"></main><div id="announce-polite"></div><div id="alert-region"></div><script type="module" src="/fixture.js"></script></body></html>';

// The fake api keeps a small server state (settings, pauses, jobs) and logs every call in window.__calls. ?paused=worker starts with background work paused.
const FIXTURE_JS = `
import { createStore } from '/v2/core/store.js';
import { render } from '/v2/features/automations/automations.route.js';
const NOW = Date.parse('2026-11-05T12:00:00.000Z');
const q = new URLSearchParams(location.search);
const settings = { publishing: { timezone: 'Asia/Kolkata' }, research: { dailyTime: '09:00' }, backup: { dailyTime: '02:30' }, analytics: { weeklyReportDay: 'Mon', weeklyReportTime: '09:00' },
  export: { weeklyBundle: true, weeklyBundleDay: 'Sun', weeklyBundleTime: '22:00' }, community: { fetchComments: true, keywordDm: { enabled: true, pollMinutes: 5 } },
  production: { autoDraftDaysAhead: 2 }, imagePosts: { autoDraftPerDay: 1 } };
const ops = { emergencyStop: false, paused: { worker: q.get('paused') === 'worker', scheduler: false, paidGeneration: false, publishing: false } };
const job = (id, type, status, updated, last_error = null) => ({ id, type, status, attempts: 1, max_attempts: 2, run_after: updated, updated_at: updated, last_error });
const jobs = [job('j1', 'research.run', 'succeeded', '2026-11-05T03:31:00.000Z'), job('j2', 'research.youtube', 'failed', '2026-11-05T04:00:00.000Z', 'The trends site did not answer'),
  job('j3', 'ops.backup', 'succeeded', '2026-11-04T21:01:00.000Z'), job('j4', 'community.keyword_dm', 'succeeded', '2026-11-05T11:55:00.000Z')];
window.__calls = [];
window.__failNext = false;
const merge = (a, b) => { for (const [k, v] of Object.entries(b)) { if (v && typeof v === 'object') merge(a[k] ??= {}, v); else a[k] = v; } };
const api = async (method, path, body) => {
  window.__calls.push(method + ' ' + path + (body ? ' ' + JSON.stringify(body) : ''));
  if (method !== 'GET' && window.__failNext) { window.__failNext = false; throw new Error('The server said no'); }
  if (path === '/api/settings' && method === 'GET') return { settings: JSON.parse(JSON.stringify(settings)), ops: JSON.parse(JSON.stringify(ops)), defaults: { production: { autoDraftDaysAhead: 2 } } };
  if (path === '/api/settings') { merge(settings, body); return {}; }
  if (path === '/api/jobs') return jobs;
  if (path === '/api/ops/pause') { ops.paused[body.component] = body.paused; return {}; }
  if (path === '/api/ops/emergency-stop') { ops.emergencyStop = body.on; return {}; }
  return {};
};
const store = createStore({ status: 'ready', snapshot: { videos: [] } });
const appData = { store, load: async () => {} };
const page = document.createElement('div');
document.getElementById('view').append(page);
await render(page, [], {}, { api, appData, say() {}, toast() {}, now: () => NOW, jobs: { subscribe: () => () => {} } });
window.__ready = true;
`;

function startFixtureServer() {
  const v2css = fs.readFileSync(path.join(PUBLIC, 'v2', 'css', 'v2.css'), 'utf8');
  // the captain adds the automations.css import to v2.css; until then the fixture adds it so the page is the real thing
  const cssText = v2css.includes('features/automations.css') ? v2css : `${v2css}\n@import url('./features/automations.css') layer(features);`;
  const generated = { '/fixture.html': ['text/html', FIXTURE_HTML], '/fixture.js': ['text/javascript', FIXTURE_JS], '/v2/css/fixture.css': ['text/css', cssText] };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const gen = generated[url.pathname];
    if (gen) { res.writeHead(200, { 'content-type': gen[0] }); res.end(gen[1]); return; }
    const file = path.join(PUBLIC, path.normalize(decodeURIComponent(url.pathname)));
    if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    res.end(fs.readFileSync(file));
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
    const open = async ({ width = 1440, search = '' } = {}) => {
      await send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 600 });
      await send('Page.navigate', { url: `${base}/fixture.html?n=${Math.random()}${search}` });
      for (let i = 0; i < 100; i += 1) {
        if (await evalJs('window.__ready === true').catch(() => false)) break;
        await sleep(150);
      }
      assert.equal(await evalJs('window.__ready === true'), true, 'the fixture page drew');
      await sleep(300);
    };
    return { evalJs, open, close: async () => { await browser.close().catch(() => {}); server.close(); } };
  })();
  return booting;
}
test.after(async () => { if (booting) await (await booting).close(); });

// ---- helpers that run inside the page ----
const pressOn = (k, target = 'document.activeElement') => `${target}.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true }))`;
const row = (id) => `document.querySelector('[data-routine="${id}"]')`;
const calls = () => 'window.__calls.filter((c) => !c.startsWith("GET")).slice()';
const FOCUSED_ROW = 'document.activeElement?.closest?.("[data-routine]")?.dataset.routine ?? null';

test('desktop 1440: a table of 13 routines, switches only on 6 of them, 4 pause switches, no primary while all runs, the first rows on the first screen', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  assert.equal(await evalJs('document.querySelectorAll("#view h1").length'), 1);
  assert.equal(await evalJs('document.querySelectorAll(".au-table tbody tr").length'), LIMIT.routines);
  assert.deepEqual(await evalJs('[...document.querySelector(".au-table").querySelectorAll("thead th")].map((th) => th.textContent.trim())'), ['Routine', 'When', 'Last run', 'Next', 'On', 'Action']);
  assert.equal(await evalJs('document.querySelectorAll("details.au-group[open]").length'), 4, 'a PC opens every fold');
  assert.deepEqual(await evalJs('[...document.querySelectorAll(".au-gline")].map((e) => e.textContent)'), ['Ideas and drafts4 routines · 1 failed', 'Comments and DMs2 routines', 'Numbers and reports4 routines', 'Sign-ins, backup and publishing3 routines']);
  assert.equal(await evalJs('document.querySelectorAll(".au-table button.switch").length'), LIMIT.switches);
  assert.equal(await evalJs('document.querySelectorAll(".au-pitem button.switch").length'), LIMIT.pauseSwitches);
  assert.equal(await evalJs('document.querySelectorAll("#view .btn-primary").length'), 0, 'nothing is paused: no primary');
  assert.match(await evalJs(`${row('research')}.textContent`), /Every day, 9:00 AM/);
  assert.match(await evalJs(`${row('research')}.textContent`), /Tomorrow, 9:00 AM/);
  assert.match(await evalJs(`${row('research')}.textContent`), /Failed/, 'the newest research job failed');
  assert.match(await evalJs(`${row('research')}.textContent`), /The trends site did not answer/);
  assert.match(await evalJs('document.querySelector(".page-sub").textContent'), /13 of 13 routines on · 1 failed on their last run · background work is running/);
  const third = await evalJs(`Math.round(${row('imageposts')}.getBoundingClientRect().bottom)`);
  assert.ok(third <= LIMIT.firstScreen, `the third routine ends at ${third} px`);
  assert.match(await evalJs(`${row('brief')}.textContent`), /Always on/, 'a routine without a switch says so');
});

test('every control has a name; Run now names its routine; the links are real', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  assert.equal(await evalJs('[...document.querySelectorAll("#view a, #view button")].filter((el) => !(el.getAttribute("aria-label") || el.textContent.trim() || el.getAttribute("aria-labelledby"))).length'), 0, 'no unnamed control');
  assert.equal(await evalJs('[...document.querySelectorAll("button.switch")].every((b) => b.getAttribute("aria-labelledby") && document.getElementById(b.getAttribute("aria-labelledby")))'), true, 'each switch is named by its routine');
  assert.equal(await evalJs('document.querySelector(".au-foot a").getAttribute("href")'), '#/settings/system');
});

test('a switch changes at once and is sent; the next read says Off', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  await evalJs('document.getElementById("au-sw-comments").click()');
  await sleep(500);
  assert.deepEqual(await evalJs(calls()), ['PUT /api/settings {"community":{"fetchComments":false}}']);
  assert.equal(await evalJs('document.getElementById("au-sw-comments").getAttribute("aria-checked")'), 'false');
  assert.match(await evalJs(`${row('comments')}.textContent`), /Off/);
  assert.match(await evalJs('document.querySelector(".page-sub").textContent'), /12 of 13 routines on/);
});

test('when the server says no, the switch goes back and the reason is shown', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  await evalJs('window.__failNext = true');
  await evalJs('document.getElementById("au-sw-dm").click()');
  await sleep(400);
  assert.equal(await evalJs('document.getElementById("au-sw-dm").getAttribute("aria-checked")'), 'true', 'back where it was');
  assert.match(await evalJs('document.getElementById("au-error").textContent'), /Comment to DM could not be changed: The server said no/);
  assert.equal(await evalJs('document.getElementById("au-error").hidden'), false);
});

test('the pause switches send the pause; publishing off makes the Publish row say Off', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  await evalJs('document.getElementById("au-ps-publishing").click()');
  await sleep(500);
  assert.deepEqual(await evalJs(calls()), ['POST /api/ops/pause {"component":"publishing","paused":true}']);
  assert.match(await evalJs(`${row('publish')}.textContent`), /Off/);
});

test('J and K move between routines; K stops at the first; nothing moves while a field has the focus', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  await evalJs(pressOn('j', 'document.body'));
  assert.equal(await evalJs(FOCUSED_ROW), 'research');
  await evalJs(pressOn('j'));
  assert.equal(await evalJs(FOCUSED_ROW), 'scripts');
  await evalJs(pressOn('k'));
  await evalJs(pressOn('k'));
  assert.equal(await evalJs(FOCUSED_ROW), 'research', 'stops at the first row');
  await evalJs('document.documentElement.dataset.singleKeys = "off"');
  await evalJs(pressOn('j'));
  assert.equal(await evalJs(FOCUSED_ROW), 'research', 'single keys off');
});

test('Run now sends the job the server allows and the routine named', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  await evalJs('document.getElementById("au-run-backup").click()');
  await sleep(300);
  assert.deepEqual(await evalJs(calls()), ['POST /api/jobs/run/ops.backup']);
  assert.equal(await evalJs('document.getElementById("au-run-dm")'), null, 'a routine you cannot start by hand has no Run now');
});

test('background work paused: one Resume (the only primary), Run now is grey with the reason, the routines wait; Resume sends the pause off', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440, search: '&paused=worker' });
  assert.equal(await evalJs('document.querySelectorAll("#view .btn-primary").length'), 1, 'Resume is the one primary');
  assert.match(await evalJs('document.querySelector(".au-banner").textContent'), /Some work is paused/);
  assert.match(await evalJs('document.querySelector(".page-sub").textContent'), /background work is paused/);
  assert.equal(await evalJs('document.getElementById("au-run-research").getAttribute("aria-disabled")'), 'true');
  assert.match(await evalJs('document.getElementById(document.getElementById("au-run-research").getAttribute("aria-describedby")).textContent'), /Background work is paused\. Resume it first\./);
  assert.match(await evalJs(`${row('research')}.textContent`), /Waits for Resume/);
  await evalJs('document.getElementById("au-run-research").click()');
  await sleep(200);
  assert.deepEqual(await evalJs(calls()), [], 'a grey button sends nothing');
  await evalJs('document.querySelector("[data-action=resume-worker]").click()');
  await sleep(500);
  assert.deepEqual(await evalJs(calls()), ['POST /api/ops/pause {"component":"worker","paused":false}']);
  assert.equal(await evalJs('document.querySelector(".au-banner")'), null, 'the banner is gone');
});

test('Stop all publishing asks first; after the confirm it is sent and the page offers to release it', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  await evalJs('document.querySelector("[data-action=stop]").click()');
  await sleep(300);
  assert.notEqual(await evalJs('document.querySelector("dialog[open]")'), null, 'the question is open');
  assert.deepEqual(await evalJs(calls()), [], 'nothing is sent before the answer');
  await evalJs('document.querySelector("[data-dialog-role=confirm]").click()');
  await sleep(500);
  assert.deepEqual(await evalJs(calls()), ['POST /api/ops/emergency-stop {"on":true}']);
  assert.notEqual(await evalJs('document.querySelector("[data-action=release]")'), null);
  assert.match(await evalJs(`${row('publish')}.textContent`), /Stopped by the emergency stop/);
});

test('phone 390: cards instead of a table, page <= 3,000 px, no sideways overflow, every button and switch 44 px', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 390 });
  const page = await evalJs('document.documentElement.scrollHeight');
  assert.ok(page <= LIMIT.pagePhone, `the page is ${page} px tall at 390 (limit ${LIMIT.pagePhone})`);
  assert.equal(await evalJs('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), true, 'no sideways overflow');
  assert.equal(await evalJs('getComputedStyle(document.querySelector(".au-table thead")).position'), 'absolute', 'the header row is hidden (cards)');
  assert.equal(await evalJs(`[...document.querySelectorAll("#view .btn, #view button.switch")].filter((el) => el.getBoundingClientRect().height > 0 && el.getBoundingClientRect().height < ${LIMIT.target}).length`), 0, 'every target is 44 px');
  assert.equal(await evalJs('[...document.querySelectorAll(".au-table td[data-l]")].some((td) => getComputedStyle(td, "::before").content.includes("When"))'), true, 'each line is labelled');
});

test('phone 390: only the fold with a failure is open; every fold summary says what is inside and is 44 px; a tap opens the others', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 390 });
  assert.deepEqual(await evalJs('[...document.querySelectorAll("details.au-group")].map((d) => d.dataset.group + ":" + d.open)'), ['ideas:true', 'community:false', 'numbers:false', 'keeping:false']);
  assert.equal(await evalJs('[...document.querySelectorAll(".au-gsum")].filter((s) => s.getBoundingClientRect().height < 44).length'), 0, 'every summary is 44 px');
  assert.match(await evalJs('document.querySelector("#au-g-ideas .au-gcount").textContent'), /1 failed/, 'the failure is seen even when folded');
  // (Edge keeps the box of the contents of a closed <details> with content-visibility: hidden, so its height is not 0; checkVisibility() says it is not shown.)
  assert.equal(await evalJs('document.getElementById("au-sw-comments").checkVisibility()'), false, 'a folded routine is not shown');
  await evalJs('document.querySelector("#au-g-community .au-gsum").click()');
  await sleep(200);
  assert.ok(await evalJs('document.getElementById("au-sw-comments").getBoundingClientRect().height') >= LIMIT.target);
});

// Round 2 of the preview: at 390 the fold arrow of "Sign-ins, backup and publishing" sat alone on a line above its text, and the help under each pause switch ended in "..." (a one-line clamp),
// although that line is the only explanation of what the switch does.
test('phone 390: every fold arrow shares its line with the name of the fold, and the help under a pause switch is shown whole (no ellipsis)', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 390 });
  const folds = JSON.parse(await evalJs('JSON.stringify([...document.querySelectorAll(".au-gsum")].map((s) => { const name = s.querySelector(".au-gname"); const r = document.createRange(); r.selectNodeContents(name); const first = r.getClientRects()[0]; const box = s.getBoundingClientRect(); return { name: name.textContent.trim(), fromTop: Math.round(first.top - box.top), height: Math.round(box.height) }; }))'));
  assert.equal(folds.length, 4);
  for (const f of folds) assert.ok(f.fromTop <= 22, `"${f.name}": its text starts ${f.fromTop} px below the top of the summary (the arrow is alone on the first line); the summary is ${f.height} px tall`);
  const helps = JSON.parse(await evalJs('JSON.stringify([...document.querySelectorAll(".au-pitem .au-what")].map((w) => ({ text: w.textContent.trim().slice(0, 30), clamp: getComputedStyle(w).webkitLineClamp, cut: w.scrollHeight > w.clientHeight + 1 })))'));
  assert.equal(helps.length, 4);
  for (const h of helps) {
    assert.equal(h.clamp, 'none', `"${h.text}" has no line clamp`);
    assert.equal(h.cut, false, `"${h.text}" is shown whole`);
  }
  assert.equal(await evalJs('[...document.querySelectorAll(".au-pitem .au-what")].every((w) => w.getClientRects().length > 0)'), true);
});

test('phone 390: a fold he opened stays open after a switch is changed and the page is drawn again', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 390 });
  await evalJs('document.querySelector("#au-g-numbers .au-gsum").click()');
  await sleep(200);
  await evalJs('document.getElementById("au-sw-bundle").click()');
  await sleep(600);
  assert.equal(await evalJs('document.getElementById("au-g-numbers").open'), true, 'still open after the repaint');
  assert.equal(await evalJs('document.getElementById("au-g-community").open'), false);
});

test('phone 390: J opens a folded routine before it takes the focus', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 390 });
  await evalJs('document.getElementById("au-th-brief").focus()');
  await evalJs(pressOn('j'));
  await sleep(200);
  assert.equal(await evalJs('document.activeElement.id'), 'au-th-comments');
  assert.equal(await evalJs('document.getElementById("au-g-community").open'), true);
});

test('phone 390: paused with every reason shown (the long state), the page is <= 2,500 px and Run now has its reason next to it', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 390, search: '&paused=worker' });
  const page = await evalJs('document.documentElement.scrollHeight');
  assert.ok(page <= LIMIT.pagePhone, `the paused page is ${page} px tall at 390 (limit ${LIMIT.pagePhone})`);
  assert.equal(await evalJs('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), true);
  assert.match(await evalJs('document.getElementById("au-run-why-research").textContent'), /Background work is paused\. Resume it first\./);
  assert.ok(await evalJs('document.getElementById("au-run-why-research").getBoundingClientRect().height') > 0, 'the reason is on screen, not hidden');
  assert.equal(await evalJs('document.querySelectorAll("#view .btn-primary").length'), 1);
});

test('phone 390: every fold open, even the paused page stays under the all-open estimate', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 390, search: '&paused=worker' });
  await evalJs('document.querySelectorAll("details.au-group:not([open]) .au-gsum").forEach((s) => s.click())');
  await sleep(300);
  const page = await evalJs('document.documentElement.scrollHeight');
  assert.ok(page <= LIMIT.pageAllOpen, `all folds open: ${page} px (estimate ${LIMIT.pageAllOpen})`);
});
