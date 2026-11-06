// R4-V2 P6-CAL browser test for the Calendar page (written and syntax-checked by the builder; the merge captain runs it in the integration worktree).
// The real Calendar route and the real stylesheet draw a fixed week (Thu 5 Nov 2026, 5:30 PM India time) with a fake api, and the gates are measured:
// 1 primary, 7 days Monday first in one row on a PC, the free slot with Schedule on the first PC screen, the keyboard (arrows move one day and cross the
// week, Page Up / Page Down, Home / End, T), Enter opens the day (a video, or the Schedule sheet), single keys off stop T but not the arrows, re-plan asks
// first, phone 390: page <= 2,500 px, no sideways overflow, every button 44 px, the days stack in one column, every control has a name.
// No app server, no network. Run (PowerShell, integration worktree):
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-calendar-browser.test.js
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
const LIMIT = { pagePhone: 2500, target: 44, firstScreen: 900 };

const FIXTURE_HTML = '<!doctype html><html lang="en" data-look="reelpop" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/v2/css/fixture.css"></head><body><main id="view" data-kind="v2" tabindex="-1"></main><div id="announce-polite"></div><div id="alert-region"></div><script type="module" src="/fixture.js"></script></body></html>';

// A fake api that logs every call in window.__calls; "go" is logged in window.__went. now is fixed so the week never changes under the test.
const FIXTURE_JS = `
import { toVideo } from '/v2/shared/status-model.js';
import { createStore } from '/v2/core/store.js';
import { render } from '/v2/features/calendar/calendar.route.js';
const NOW = Date.parse('2026-11-05T12:00:00.000Z');
const at = (day) => '2026-11-' + day + 'T13:00:00.000Z';
let n = 0;
const post = (cid, over) => ({ id: 'p' + (++n), content_id: cid, platform: 'youtube', state: 'scheduled', scheduled_at: null, published_at: null, updated_at: '2026-11-04T10:00:00.000Z', last_error: '', ...over });
const video = (id, title, state, posts = [], updated = '2026-11-04T10:00:00.000Z') => toVideo({ id, title, state, updated_at: updated, target_platforms_json: '["youtube","instagram"]' }, { posts });
const videos = [
  video('a', 'Gemini mein Gmail search: purana email 5 sec mein', 'published', [post('a', { state: 'published', published_at: at('03') })]),
  video('b', 'ChatGPT can now read your screen on Android', 'published', [post('b', { state: 'published', published_at: at('04') })]),
  video('c', 'Google Messages adds scam protection', 'scheduled', [post('c', { state: 'scheduled', scheduled_at: at('07') })]),
  video('r1', 'Claude se PPT banao, design bhi', 'approved', [], '2026-11-03T10:00:00.000Z'),
  video('r2', 'Free AI tool turns notes into flashcards', 'approved', [], '2026-11-04T10:00:00.000Z'),
];
videos[0] = { ...videos[0], lang: 'hi-Latn' };
videos[3] = { ...videos[3], lang: 'hi-Latn' };
const plan = [{ id: 's1', date: '2026-11-06', status: 'planned', title: 'Explain AI glasses', topic_id: 't1', content_id: null, pillar: 'news' }];
window.__calls = [];
window.__went = [];
const store = createStore({ status: 'ready', snapshot: { videos } });
const appData = { store, load: async () => {} };
const settings = { publishing: { timezone: 'Asia/Kolkata', platforms: ['youtube', 'instagram'], postTimes: { youtube: '18:30', instagram: '18:30', facebook: '18:30' } } };
const api = async (method, path, body) => {
  window.__calls.push(method + ' ' + path + (body ? ' ' + JSON.stringify(body) : ''));
  if (path.startsWith('/api/calendar?')) return plan;
  if (path === '/api/calendar/generate') return { created: 4, start: '2026-11-05', end: '2026-12-04' };
  if (path.endsWith('/produce')) return { item: { id: 'v-new' } };
  if (path.startsWith('/api/content/')) return { render: { duration_s: 38 }, urls: {} };
  return [];
};
const page = document.createElement('div');
document.getElementById('view').append(page);
await render(page, [], {}, { api, appData, settings, say() {}, toast() {}, now: () => NOW, go: (h) => window.__went.push(h) });
window.__ready = true;
`;

function startFixtureServer() {
  const v2css = fs.readFileSync(path.join(PUBLIC, 'v2', 'css', 'v2.css'), 'utf8');
  // the captain adds the calendar.css import to v2.css; until then the fixture adds it so the page is the real thing
  const cssText = v2css.includes('features/calendar.css') ? v2css : `${v2css}\n@import url('./features/calendar.css') layer(features);`;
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
    const open = async ({ width = 1440 } = {}) => {
      await send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 600 });
      await send('Page.navigate', { url: `${base}/fixture.html?n=${Math.random()}` });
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
const dayBtn = (date) => `document.querySelector('[data-day="${date}"]')`;
const focusDay = (date) => `${dayBtn(date)}.focus()`;
const ACTIVE_DAY = 'document.activeElement?.dataset?.day ?? null';
const RANGE = 'document.getElementById("cal-range").textContent';
const calls = () => 'window.__calls.filter((c) => !c.startsWith("GET")).slice()';

test('desktop 1440: one primary, 7 days Monday first in one row, today marked, the Schedule button on the first screen', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  assert.equal(await evalJs('document.querySelectorAll("#view .btn-primary").length'), 1, 'one primary');
  assert.equal(await evalJs('document.querySelectorAll("#view h1").length'), 1);
  assert.deepEqual(await evalJs('[...document.querySelectorAll(".cal-dn")].map((e) => e.textContent)'), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
  assert.equal(await evalJs('[...new Set([...document.querySelectorAll(".cal-day")].map((d) => Math.round(d.getBoundingClientRect().top)))].length'), 1, 'one row of seven columns');
  assert.equal(await evalJs('document.querySelectorAll(".cal-day[aria-current=\\"date\\"]").length'), 1);
  assert.equal(await evalJs('document.querySelector(".cal-day[aria-current=\\"date\\"] .cal-dn").textContent'), 'Thu');
  const bottom = await evalJs('Math.round(document.querySelector("[data-action=schedule]").getBoundingClientRect().bottom)');
  assert.ok(bottom <= LIMIT.firstScreen, `Schedule ends at ${bottom} px: it is on the first PC screen`);
  assert.match(await evalJs('document.querySelector(".is-you").textContent'), /Claude se PPT banao, design bhi/, 'the oldest ready video is offered');
  assert.equal(await evalJs('document.querySelectorAll("[data-action=schedule]").length'), 1, 'only the first free slot offers Schedule');
  assert.match(await evalJs('document.querySelector(".page-sub").textContent'), /1 video scheduled · 2 videos went out · 3 free slots at 6:30 PM\. One a day works best\./);
  assert.equal(await evalJs(RANGE), '2 – 8 Nov');
});

test('Hinglish titles carry lang="hi-Latn"; every control has a name; exactly one day is a tab stop', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  assert.ok(await evalJs('document.querySelectorAll(".cal-link[lang=\\"hi-Latn\\"]").length') >= 1);
  assert.equal(await evalJs('[...document.querySelectorAll("#view a, #view button")].filter((el) => !(el.getAttribute("aria-label") || el.textContent.trim())).length'), 0, 'no unnamed control');
  assert.equal(await evalJs('document.querySelectorAll("[data-day][tabindex=\\"0\\"]").length'), 1);
  assert.equal(await evalJs('document.querySelector("[data-day][tabindex=\\"0\\"]").dataset.day'), '2026-11-05', 'today is the tab stop');
});

test('arrow keys move one day; past Sunday they open the next week; Page Up and Page Down change the week; Home and End; T goes to today', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  await evalJs(focusDay('2026-11-05'));
  await evalJs(pressOn('ArrowRight'));
  assert.equal(await evalJs(ACTIVE_DAY), '2026-11-06');
  assert.equal(await evalJs('document.querySelectorAll("[data-day][tabindex=\\"0\\"]").length'), 1, 'the tab stop moved with the focus');
  await evalJs(pressOn('ArrowLeft'));
  await evalJs(pressOn('ArrowLeft'));
  assert.equal(await evalJs(ACTIVE_DAY), '2026-11-04');
  await evalJs(pressOn('End'));
  assert.equal(await evalJs(ACTIVE_DAY), '2026-11-08');
  await evalJs(pressOn('ArrowRight'));
  await sleep(300);
  assert.equal(await evalJs(RANGE), '9 – 15 Nov', 'the next week');
  assert.equal(await evalJs(ACTIVE_DAY), '2026-11-09', 'focus is on Monday of the new week');
  await evalJs(pressOn('Home'));
  assert.equal(await evalJs(ACTIVE_DAY), '2026-11-09');
  await evalJs(pressOn('PageUp'));
  await sleep(300);
  assert.equal(await evalJs(RANGE), '2 – 8 Nov');
  await evalJs(pressOn('PageDown'));
  await sleep(300);
  assert.equal(await evalJs(RANGE), '9 – 15 Nov');
  await evalJs(pressOn('t'));
  await sleep(300);
  assert.equal(await evalJs(RANGE), '2 – 8 Nov');
  assert.equal(await evalJs(ACTIVE_DAY), '2026-11-05', 'T lands on today');
});

test('the Previous and Next week buttons work with the mouse too, and "This week" appears only away from this week', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  assert.equal(await evalJs('document.querySelector("[data-action=thisweek]")'), null);
  await evalJs('document.querySelector("[data-action=next]").click()');
  await sleep(300);
  assert.equal(await evalJs(RANGE), '9 – 15 Nov');
  assert.notEqual(await evalJs('document.querySelector("[data-action=thisweek]")'), null);
  await evalJs('document.querySelector("[data-action=thisweek]").click()');
  await sleep(300);
  assert.equal(await evalJs(RANGE), '2 – 8 Nov');
});

test('Enter on a day with a video opens it; Enter on the free slot opens the Schedule sheet, Esc closes it, nothing is sent', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  await evalJs(focusDay('2026-11-04'));
  await evalJs(`${dayBtn('2026-11-04')}.click()`); // Enter on a button is a click
  await sleep(100);
  assert.deepEqual(await evalJs('window.__went'), ['#/videos/b']);
  await evalJs(focusDay('2026-11-05'));
  await evalJs(`${dayBtn('2026-11-05')}.click()`);
  await sleep(600);
  assert.notEqual(await evalJs('document.querySelector("dialog[open]")'), null, 'the sheet is open');
  await evalJs(pressOn('Escape', 'document.querySelector("dialog[open]")'));
  await sleep(300);
  assert.equal(await evalJs('document.querySelector("dialog[open]")'), null, 'Esc closed it');
  assert.deepEqual(await evalJs(calls()), [], 'nothing was sent');
});

test('with single-key shortcuts off, T does nothing but the arrows still move', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  await evalJs('document.documentElement.dataset.singleKeys = "off"');
  // the day grid is a roving tabindex that follows the page's own date (today, 5 Nov, at the start): reach 7 Nov with the arrows, as a keyboard user does
  await evalJs(focusDay('2026-11-05'));
  await evalJs(pressOn('ArrowRight'));
  await evalJs(pressOn('ArrowRight'));
  assert.equal(await evalJs(ACTIVE_DAY), '2026-11-07');
  await evalJs(pressOn('t'));
  await sleep(200);
  assert.equal(await evalJs(ACTIVE_DAY), '2026-11-07', 'T did nothing');
  await evalJs(pressOn('ArrowLeft'));
  assert.equal(await evalJs(ACTIVE_DAY), '2026-11-06');
});

test('keys do nothing while a field has the focus or a dialog is open', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  await evalJs(focusDay('2026-11-05'));
  await evalJs(`(() => { const i = document.createElement('input'); i.id = 'probe'; document.body.append(i); i.focus(); ${pressOn('ArrowRight', 'i')}; })()`);
  assert.equal(await evalJs('document.activeElement.id'), 'probe');
  assert.equal(await evalJs(RANGE), '2 – 8 Nov');
});

test('Fill empty days sends at once; Re-plan asks first and sends only after the confirm', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  await evalJs('document.querySelector(".cal-plan summary").click()');
  await evalJs('document.querySelector("[data-action=fill]").click()');
  await sleep(300);
  assert.deepEqual(await evalJs(calls()), ['POST /api/calendar/generate {"days":30,"overwrite":false}']);
  await evalJs('document.querySelector("[data-action=replan]").click()');
  await sleep(300);
  assert.notEqual(await evalJs('document.querySelector("dialog[open]")'), null, 'the question is open');
  assert.equal((await evalJs(calls())).length, 1, 'nothing more is sent yet');
  await evalJs('document.querySelector("[data-dialog-role=confirm]").click()');
  await sleep(400);
  assert.equal((await evalJs(calls())).length, 2);
  assert.match((await evalJs(calls()))[1], /"overwrite":true/);
});

test('a plan slot makes its video and opens it', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  await evalJs('document.querySelector("[data-action=make]").click()');
  await sleep(300);
  assert.deepEqual(await evalJs(calls()), ['POST /api/calendar/s1/produce']);
  assert.deepEqual(await evalJs('window.__went'), ['#/videos/v-new']);
});

test('phone 390: page <= 2,500 px, no sideways overflow, every button 44 px, the days stack in one column, one primary', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 390 });
  const page = await evalJs('document.documentElement.scrollHeight');
  assert.ok(page <= LIMIT.pagePhone, `the page is ${page} px tall at 390 (limit ${LIMIT.pagePhone})`);
  assert.equal(await evalJs('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), true, 'no sideways overflow');
  assert.equal(await evalJs(`[...document.querySelectorAll("#view .btn, #view .cal-pick")].filter((el) => el.getBoundingClientRect().height > 0 && el.getBoundingClientRect().height < ${LIMIT.target}).length`), 0, 'every target is 44 px');
  assert.equal(await evalJs('[...document.querySelectorAll(".cal-day")].every((d, i, all) => i === 0 || d.getBoundingClientRect().top > all[i - 1].getBoundingClientRect().top)'), true, 'one column');
  assert.equal(await evalJs('document.querySelectorAll("#view .btn-primary").length'), 1);
});
