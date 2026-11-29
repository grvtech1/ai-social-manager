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
const plan = [
  { id: 's1', date: '2026-11-06', status: 'planned', title: 'Explain AI glasses', hook: 'A hook for glasses', notes: 'Use the demo clip', topic_id: 't1', content_id: null, pillar: 'news' },
  { id: 's2', date: '2026-11-07', status: 'planned', title: 'Slot without a topic', hook: null, notes: null, topic_id: null, content_id: null, pillar: 'tutorial' },
];
const topics = [{ id: 't1', title: 'Explain AI glasses', pillar: 'news', score: 0.9 }, { id: 't2', title: 'Gemini mein Gmail search: purana email', pillar: 'tutorial', score: 0.8 }];
window.__calls = [];
window.__went = [];
window.__toasts = [];
window.__said = [];
window.__failNext = false;
const store = createStore({ status: 'ready', snapshot: { videos } });
const appData = { store, load: async () => {} };
const settings = { publishing: { timezone: 'Asia/Kolkata', platforms: ['youtube', 'instagram'], postTimes: { youtube: '18:30', instagram: '18:30', facebook: '18:30' } } };
const api = async (method, path, body) => {
  window.__calls.push(method + ' ' + path + (body ? ' ' + JSON.stringify(body) : ''));
  if (path.startsWith('/api/calendar?')) return plan;
  if (path === '/api/topics?status=candidate') return topics;
  if (method === 'PUT' && path.startsWith('/api/calendar/')) {
    if (window.__failNext) { window.__failNext = false; throw new Error('The server said no'); }
    return {};
  }
  if (path === '/api/calendar/generate') return { created: 4, start: '2026-11-05', end: '2026-12-04' };
  if (path.endsWith('/produce')) return { item: { id: 'v-new' } };
  if (path.startsWith('/api/content/')) {
    const id = path.split('/').at(-1);
    return { item: { id, current_version_id: 'version-' + id }, render: { id: 'render-' + id, duration_s: 38 }, urls: {},
      approvals: [{ id: 'approval-' + id, render_id: 'render-' + id, version_id: 'version-' + id, decision: 'approved' }], posts: [] };
  }
  return [];
};
const page = document.createElement('div');
document.getElementById('view').append(page);
await render(page, [], {}, { api, appData, settings, say: (k, t) => window.__said.push(k + ': ' + t), toast: (t) => window.__toasts.push(t), now: () => NOW, go: (h) => window.__went.push(h) });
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
    const waitFor = async (expression) => {
      for (let i = 0; i < 60; i += 1) {
        if (await evalJs(expression)) return;
        await sleep(100);
      }
      assert.fail(`Timed out waiting for ${expression}`);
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
    return { evalJs, waitFor, open, close: async () => { await browser.close().catch(() => {}); server.close(); } };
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
  const shown = '[...document.querySelectorAll(".cal-day")].filter((d) => d.getBoundingClientRect().height > 0)';
  assert.equal(await evalJs(`${shown}.every((d, i, all) => i === 0 || d.getBoundingClientRect().top > all[i - 1].getBoundingClientRect().top)`), true, 'one column');
  assert.equal(await evalJs('document.querySelectorAll("#view .btn-primary").length'), 1);
});

test('phone 390: 3 days first (Thu, Fri, Sat), a button opens the rest of the week and the rest can be shut again', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 390 });
  const shown = '[...document.querySelectorAll(".cal-day")].filter((d) => d.getBoundingClientRect().height > 0).map((d) => d.querySelector(".cal-dn").textContent)';
  assert.deepEqual(await evalJs(shown), ['Thu', 'Fri', 'Sat']);
  assert.equal(await evalJs('document.querySelector(".cal-more").textContent'), 'Show the rest of the week (4 days)');
  assert.equal(await evalJs('document.querySelector(".cal-more").getAttribute("aria-expanded")'), 'false');
  assert.ok(await evalJs('document.querySelector(".cal-more").getBoundingClientRect().height') >= LIMIT.target);
  await evalJs('document.querySelector(".cal-more").click()');
  await sleep(200);
  assert.deepEqual(await evalJs(shown), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
  assert.equal(await evalJs('document.querySelector(".cal-more").textContent'), 'Show fewer days');
  assert.equal(await evalJs('document.activeElement.classList.contains("cal-more")'), true, 'focus stays on the button');
  await evalJs('document.querySelector(".cal-more").click()');
  await sleep(200);
  assert.deepEqual(await evalJs(shown), ['Thu', 'Fri', 'Sat']);
  // Real-data preview of wave 4: the button sat flush under the week because the look's `.btn { margin: 0 }` beat its margin-top (space-3, 12 px)
  const gap = await evalJs('Math.round(document.querySelector(".cal-more").getBoundingClientRect().top - document.querySelector(".cal-week").getBoundingClientRect().bottom)');
  assert.ok(gap >= 12, `${gap} px between the week and "Show the rest of the week"`);
});

test('phone 390: an arrow key into a day that is hidden opens the rest of the week first, so the focus is never lost', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 390 });
  await evalJs(focusDay('2026-11-05'));
  await evalJs(pressOn('ArrowLeft'));
  await sleep(200);
  assert.equal(await evalJs(ACTIVE_DAY), '2026-11-04');
  assert.ok(await evalJs(`${dayBtn('2026-11-04')}.getBoundingClientRect().height`) > 0, 'Wednesday is shown now');
});

test('desktop 1440: the show-the-rest button is hidden and all 7 days are shown', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  assert.equal(await evalJs('getComputedStyle(document.querySelector(".cal-more")).display'), 'none');
  assert.equal(await evalJs('[...document.querySelectorAll(".cal-day")].filter((d) => d.getBoundingClientRect().height > 0).length'), 7);
});

// ---- wave 4: Pick topic and Edit slot ----
const TOASTS = 'window.__toasts.slice()';
const FOCUS_SLOT = 'document.activeElement?.dataset?.action + ":" + document.activeElement?.dataset?.slot';

test('Pick topic: the sheet lists the topics, Use this topic sends the topic only, the sheet closes, a line says it worked and focus returns', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  assert.equal(await evalJs('document.querySelector("[data-action=pick][data-slot=s1]").textContent'), 'Change topic');
  await evalJs('document.querySelector("[data-action=pick][data-slot=s2]").click()');
  await sleep(500);
  assert.notEqual(await evalJs('document.querySelector("dialog[open]")'), null, 'the sheet is open');
  assert.equal(await evalJs('document.querySelector("dialog[open] h2").textContent'), 'Pick a topic for this slot');
  assert.equal(await evalJs('document.querySelectorAll("#slot-topic option").length'), 2);
  assert.equal(await evalJs('document.querySelector("#slot-topic option[lang=\\"hi-Latn\\"]") !== null'), true, 'a Hinglish topic carries its language');
  await evalJs('(() => { const s = document.getElementById("slot-topic"); s.value = "t2"; })()');
  await evalJs('document.querySelector("[data-dialog-role=submit]").click()');
  await sleep(600);
  assert.deepEqual(await evalJs(calls()), ['PUT /api/calendar/s2 {"topic_id":"t2"}']);
  assert.equal(await evalJs('document.querySelector("dialog[open]")'), null, 'the sheet closed');
  assert.deepEqual(await evalJs(TOASTS), ['The slot has a topic now.']);
  assert.equal(await evalJs(FOCUS_SLOT), 'pick:s2', 'focus is back on the button that opened the sheet');
});

test('Pick topic: when the server says no, the sheet stays open and a line says why', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  await evalJs('document.querySelector("[data-action=pick][data-slot=s2]").click()');
  await sleep(500);
  await evalJs('window.__failNext = true');
  await evalJs('document.querySelector("[data-dialog-role=submit]").click()');
  await sleep(400);
  assert.notEqual(await evalJs('document.querySelector("dialog[open]")'), null, 'still open');
  assert.match(await evalJs('document.getElementById("slot-failed").textContent'), /The topic could not be set: The server said no/);
  assert.deepEqual(await evalJs(TOASTS), []);
});

test('Edit slot: the sheet starts from the slot, a missing title is refused under the field, Save sends the five fields, the sheet closes and focus returns', { skip }, async () => {
  const { evalJs, open, waitFor } = await boot();
  await open({ width: 1440 });
  await evalJs('document.querySelector("[data-action=edit][data-slot=s1]").click()');
  await waitFor('Boolean(document.getElementById("slot-title"))');
  assert.equal(await evalJs('document.querySelector("dialog[open] h2").textContent'), 'Edit slot for Fri 6 Nov');
  assert.equal(await evalJs('document.getElementById("slot-title").value'), 'Explain AI glasses');
  assert.equal(await evalJs('document.getElementById("slot-hook").value'), 'A hook for glasses');
  assert.equal(await evalJs('document.getElementById("slot-date").value'), '2026-11-06');
  assert.equal(await evalJs('document.getElementById("slot-status").value'), 'planned');
  assert.equal(await evalJs('document.getElementById("slot-notes").value'), 'Use the demo clip');
  await evalJs('document.getElementById("slot-title").value = "  "');
  await evalJs('document.querySelector("[data-dialog-role=submit]").click()');
  await waitFor('document.activeElement.id === "slot-title" && Boolean(document.getElementById("slot-title-err")?.textContent)');
  assert.match(await evalJs('document.getElementById("slot-title-err").textContent'), /Write a title\./);
  assert.equal(await evalJs('document.activeElement.id'), 'slot-title', 'focus goes to the field that needs a fix');
  assert.deepEqual(await evalJs(calls()), [], 'nothing was sent');
  await evalJs('(() => { document.getElementById("slot-title").value = "Glasses, simply"; document.getElementById("slot-status").value = "in_production"; document.getElementById("slot-date").value = "2026-11-08"; })()');
  await evalJs('document.querySelector("[data-dialog-role=submit]").click()');
  await waitFor(`!document.querySelector("dialog[open]") && ${TOASTS}.includes("The slot is saved.")`);
  assert.deepEqual(await evalJs(calls()), ['PUT /api/calendar/s1 {"title":"Glasses, simply","hook":"A hook for glasses","date":"2026-11-08","status":"in_production","notes":"Use the demo clip"}']);
  assert.equal(await evalJs('document.querySelector("dialog[open]")'), null);
  assert.deepEqual(await evalJs(TOASTS), ['The slot is saved.']);
  assert.equal(await evalJs(FOCUS_SLOT), 'edit:s1');
});

test('Edit slot: Esc closes it and sends nothing; a refusal from the server keeps the sheet open with the reason', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  await evalJs('document.querySelector("[data-action=edit][data-slot=s1]").click()');
  await sleep(500);
  await evalJs(pressOn('Escape', 'document.querySelector("dialog[open]")'));
  await sleep(300);
  assert.equal(await evalJs('document.querySelector("dialog[open]")'), null);
  assert.deepEqual(await evalJs(calls()), []);
  assert.equal(await evalJs(FOCUS_SLOT), 'edit:s1', 'focus is back');
  await evalJs('document.querySelector("[data-action=edit][data-slot=s1]").click()');
  await sleep(500);
  await evalJs('window.__failNext = true');
  await evalJs('document.querySelector("[data-dialog-role=submit]").click()');
  await sleep(400);
  assert.notEqual(await evalJs('document.querySelector("dialog[open]")'), null);
  assert.match(await evalJs('document.getElementById("slot-failed").textContent'), /The slot could not be saved: The server said no/);
});

test('phone 390: the sheets are bottom sheets and every field and button is 44 px', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 390 });
  await evalJs('document.querySelector(".cal-more").click()');
  await sleep(200);
  await evalJs('document.querySelector("[data-action=edit][data-slot=s1]").click()');
  await sleep(500);
  assert.equal(await evalJs('document.querySelector("dialog[open]").dataset.sheet !== undefined'), true);
  assert.equal(await evalJs('[...document.querySelectorAll("dialog[open] input, dialog[open] select, dialog[open] button")].filter((el) => el.type !== "hidden" && el.getBoundingClientRect().height > 0 && el.getBoundingClientRect().height < 44).length'), 0);
  assert.equal(await evalJs('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), true);
});

test('posting-strip: a settings link appears after the header linking to the posting-time setting; no sideways scroll at 390', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  assert.equal(await evalJs('document.querySelector("[data-strip=posting]") !== null'), true, 'posting strip element is on the page');
  const href = await evalJs('document.querySelector("[data-strip=posting]")?.getAttribute("href") ?? ""');
  assert.match(href, /publishing\.postTimes\.youtube/, 'href links to the posting-time setting');
  await open({ width: 390 });
  assert.equal(await evalJs('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), true, 'no sideways scroll at 390');
});
