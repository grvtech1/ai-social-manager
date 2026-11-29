// R4-V2 P6-B3 browser test for Ideas (written and syntax-checked by the builder; the merge captain runs it in the integration worktree).
// The real Ideas route and the real stylesheet draw a 12-idea fixture (the v5 shape) with a fake api, and the plan's gates are measured:
// 1 primary, the open idea and its Start button on the first PC screen, Enter / J / K / L / X / U work, a drop is sent only when its 10 s end
// (the timer is driven by the test), at most 4 clicks from the Ideas page to Writing (2 from a row, 2 from a topic of his own),
// done + left stays 12, a stray Enter on the heading does nothing, single-key shortcuts off stop the letters but not Enter,
// phone 390: page <= 2,500 px, no sideways overflow, every button 44 px, no unnamed control.
// No app server, no network. Run (PowerShell, integration worktree):
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-ideas-browser.test.js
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
const LIMIT = { pagePhone: 2500, target: 44, clicksToWriting: 4, ideas: 12, rows: 9 };

const FIXTURE_HTML = '<!doctype html><html lang="en" data-look="reelpop" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/v2/css/fixture.css"></head><body><main id="view" data-kind="v2" tabindex="-1"></main><div id="announce-polite"></div><div id="alert-region"></div><script type="module" src="/fixture.js"></script></body></html>';

// A fake api that logs every call in window.__calls; produce adds one to Writing. Timers are driven by the test (window.__fire()).
const FIXTURE_JS = `
import { buildIdeas } from '/v2/features/ideas/ideas.model.js';
import { render } from '/v2/features/ideas/ideas.route.js';
import { createStore } from '/v2/core/store.js';
if (!new URLSearchParams(location.search).get('keep')) localStorage.removeItem('pp-ideas-later'); // each page starts clean unless the test reloads on purpose
const now = new Date().toISOString();
const rows = [['Google Messages adds scam protection', 'ai_tech_news', 4], ['ChatGPT can now read your screen on Android', 'ai_tool', 3], ['Free AI tool turns notes into flashcards', 'workaround', 2],
  ['Gemini mein Gmail search: purana email 5 sec mein', 'workaround', 3], ['Airtel ka spam AI: kaise kaam karta hai', 'ai_tech_news', 3], ['Claude se PPT banao, design bhi', 'ai_tool', 2],
  ['Samsung Galaxy AI ab paid hoga?', 'tech_gadget', 1], ['Instagram ka AI translate: reels Hindi mein', 'ai_tool', 3], ['Photo se background hatao, free mein', 'workaround', 2],
  ['AI glasses India mein kab?', 'tech_gadget', 0], ['Gemini Live Hindi mein: real baat-cheet', 'ai_tool', 3], ['YouTube ka AI likeness check: creators ke liye', 'ai_tech_news', 2]];
// First 5 topics carry daily: { rank, why } as GET /api/topics annotates them (C6 / daily.js).
const topics = rows.map(([title, cat, sources], i) => ({ id: 't' + i, title, status: 'candidate', score: 0.9 - i / 100, kind: 'evergreen', created_at: now, updated_at: now, expires_at: null, demand: { contentCategory: cat }, breakdown: {}, idea: { takeaway: 'One useful thing for the viewer.' },
  daily: i < 5 ? { rank: i + 1, why: 'AI trick viewers can use today' } : null,
  evidence: Array.from({ length: sources }, (_, k) => ({ publisher: 'Outlet ' + i + '-' + k, title: 'Story ' + k, url: 'https://example.com/' + i + '/' + k, published_at: now, trust_tier: 'reputable', is_vendor: 0, claims: [] })) }));
window.__calls = [];
window.__timers = [];
window.__fire = () => { const all = window.__timers.filter(Boolean); window.__timers = []; all.forEach((fn) => fn()); };
let writing = 3;
const snap = () => ({ counts: { writing }, problems: [] });
const store = createStore({ status: 'ready', snapshot: snap() });
const appData = { store, load: async () => { store.set({ status: 'ready', snapshot: snap() }); } };
const api = async (method, path, body) => {
  window.__calls.push(method + ' ' + path + (body ? ' ' + JSON.stringify(body) : ''));
  if (path.endsWith('/produce') && window.__failNext) { window.__failNext = false; throw new Error('server busy'); }
  if (path.endsWith('/produce') && window.__failProduceOnce) { window.__failProduceOnce = false; throw new Error('server busy'); }
  if (path.endsWith('/produce')) { writing += 1; return { item: { id: 'v' }, jobId: 'j' }; }
  if (method === 'POST' && path === '/api/topics') return { id: 'own1' };
  if (path.endsWith('/factpack')) return { facts: [], independentSources: 0 };
  return {};
};
const timers = { setTimeout: (fn) => { window.__timers.push(fn); return window.__timers.length; }, clearTimeout: (id) => { window.__timers[id - 1] = null; } };
const settings = { research: { newsMaxAgeDays: 7, dailyTime: '03:00', scope: 'global' } };
const page = document.createElement('div');
await render(page, [], {}, { api, appData, load: async () => ({ ideas: buildIdeas(topics, Date.now()), writing, workerPaused: false }), say() {}, timers, settings });
document.getElementById('view').append(page);
window.__ready = true;
`;

function startFixtureServer() {
  const v2css = fs.readFileSync(path.join(PUBLIC, 'v2', 'css', 'v2.css'), 'utf8');
  // the captain adds the ideas.css import to v2.css; until then the fixture adds it so the page is the real thing
  const cssText = v2css.includes('features/ideas.css') ? v2css : `${v2css}\n@import url('./features/ideas.css') layer(features);`;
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
    const open = async ({ width = 1440, keep = false } = {}) => {
      await send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 600 });
      await send('Page.navigate', { url: `${base}/fixture.html?n=${Math.random()}${keep ? '&keep=1' : ''}` });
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
const key = (k) => `document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true }))`;
const clickEl = (sel) => `(() => { window.__clicks = (window.__clicks || 0) + 1; document.querySelector(${JSON.stringify(sel)}).click(); })()`;
const LEFT = 'Number(/(\\d+) left/.exec(document.querySelector(".id-prog-t").textContent)[1])';
const DONE = 'Number(/(\\d+) done/.exec(document.querySelector(".id-prog-t").textContent)[1])';
const OPEN_TITLE = 'document.querySelector(".id-row[aria-current=\\"true\\"] .id-row-t")?.textContent ?? null';
const WRITING = 'Number(/(\\d+) videos? (?:is|are) being written/.exec(document.getElementById("id-writing").textContent)?.[1] ?? 0)';
const calls = () => 'window.__calls.slice()';

// Real-data preview of wave 4: the Drop button of the open idea is meant to sit at the far right of its row on a PC (margin-inline-start: auto), but the Reel Pop look's
// `.btn { margin: 0 }` won the cascade. On a phone the buttons share the row and Drop is not pushed.
test('Drop is pushed to the right end of the action row on a PC, and is not pushed on a phone', { skip }, async () => {
  const { evalJs, open } = await boot();
  const drop = 'document.querySelector("#id-focus [data-action=drop]")';
  await open({ width: 1440 });
  const pc = JSON.parse(await evalJs(`JSON.stringify((() => { const d = ${drop}; const r = d.getBoundingClientRect(); const row = d.parentElement.getBoundingClientRect(); return { margin: parseFloat(getComputedStyle(d).marginLeft), toEnd: Math.round(row.right - r.right) }; })())`));
  assert.ok(pc.margin > 40, `on a PC the margin before Drop is ${pc.margin} px (auto = it takes the free room)`);
  assert.ok(pc.toEnd <= 20, `Drop ends ${pc.toEnd} px from the right end of its row`);
  await open({ width: 390 });
  const phone = await evalJs(`parseFloat(getComputedStyle(${drop}).marginLeft)`);
  assert.equal(phone, 0, 'on a phone Drop is not pushed away from the other buttons');
});

test('desktop 1440: one primary, the open idea and Start are on the first screen, nine rows and "3 more"', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  assert.equal(await evalJs('document.querySelectorAll("#view .btn-primary").length'), 1, 'one primary');
  assert.equal(await evalJs('document.querySelectorAll("#view h1").length'), 1);
  assert.equal(await evalJs('document.querySelectorAll(".id-row").length'), LIMIT.rows);
  assert.match(await evalJs('document.querySelector(".id-more").textContent'), /And 3 more in the queue/);
  const start = await evalJs('Math.round(document.querySelector("[data-action=start]").getBoundingClientRect().bottom)');
  assert.ok(start <= 900, `Start ends at ${start} px: it is on the first PC screen`);
  assert.equal(await evalJs('document.querySelectorAll(".id-row[aria-current=\\"true\\"]").length'), 1);
  assert.equal(await evalJs(`${LEFT} + ${DONE}`), LIMIT.ideas);
  assert.equal(await evalJs('document.querySelectorAll(".id-triage").length'), 1);
  // the queue sits left of the open idea
  assert.equal(await evalJs('document.querySelector(".id-queue").getBoundingClientRect().right <= document.querySelector(".id-focus").getBoundingClientRect().left'), true);
});

test('Enter starts the open idea: it leaves the queue, Writing goes 3 to 4, done + left stays 12', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  assert.equal(await evalJs(WRITING), 3);
  const first = await evalJs(OPEN_TITLE);
  await evalJs(key('Enter'));
  await sleep(300);
  assert.deepEqual((await evalJs(calls())).map((c) => c.split(' ').slice(0, 2).join(' ')), ['POST /api/topics/t0/produce']);
  assert.equal(await evalJs(LEFT), 11);
  assert.equal(await evalJs(DONE), 1);
  assert.equal(await evalJs(`${LEFT} + ${DONE}`), LIMIT.ideas, 'total stays equal');
  assert.notEqual(await evalJs(OPEN_TITLE), first, 'the next idea is open');
  assert.equal(await evalJs(WRITING), 4);
  assert.equal(await evalJs('document.activeElement.classList.contains("id-row")'), true, 'focus is on the next row, so Enter again starts the next one');
});

test('J and K move; X drops with an Undo toast and sends nothing until the window ends; U undoes', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  const first = await evalJs(OPEN_TITLE);
  await evalJs(key('j'));
  const second = await evalJs(OPEN_TITLE);
  assert.notEqual(second, first);
  await evalJs(key('k'));
  assert.equal(await evalJs(OPEN_TITLE), first);
  await evalJs(key('x'));
  await sleep(200);
  assert.equal(await evalJs(LEFT), 11);
  assert.equal(await evalJs('document.querySelectorAll(".pp-toast .pp-toast__undo").length'), 1, 'an Undo button');
  assert.deepEqual(await evalJs(calls()), [], 'nothing is sent yet');
  await evalJs(key('u'));
  await sleep(200);
  assert.equal(await evalJs(LEFT), 12);
  assert.equal(await evalJs(OPEN_TITLE), first, 'the idea is back where it was');
  await evalJs('window.__fire()');
  assert.deepEqual(await evalJs(calls()), [], 'an undone drop is never sent');
  await evalJs(key('x'));
  await sleep(100);
  await evalJs('window.__fire()');
  await sleep(200);
  assert.deepEqual((await evalJs(calls())).map((c) => c.split(' ').slice(0, 2).join(' ')), ['POST /api/topics/t0/dismiss'], 'sent once, when the 10 seconds end');
  assert.equal(await evalJs('document.querySelectorAll(".pp-toast .pp-toast__undo").length'), 0, 'the Undo toast ends with the window');
});

test('L moves the open idea to the back; the count does not change', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  const first = await evalJs(OPEN_TITLE);
  await evalJs(key('l'));
  await sleep(100);
  assert.notEqual(await evalJs(OPEN_TITLE), first);
  assert.equal(await evalJs(`${LEFT} + ${DONE}`), LIMIT.ideas);
  assert.deepEqual(await evalJs(calls()), []);
});

test('at most 4 clicks from the Ideas page to Writing: 2 from a row, 2 with a topic of his own', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  const before = await evalJs(WRITING);
  await evalJs('window.__clicks = 0');
  await evalJs(clickEl('.id-row:nth-child(3)'));
  await evalJs(clickEl('[data-action=start]'));
  await sleep(300);
  assert.equal(await evalJs(WRITING), before + 1);
  assert.ok(await evalJs('window.__clicks') <= LIMIT.clicksToWriting, 'from a row');
  await evalJs('window.__clicks = 0');
  await evalJs(clickEl('[data-action=own]'));
  await sleep(200);
  await evalJs('(() => { const i = document.getElementById("own-title"); i.value = "How I plan one video a day"; i.dispatchEvent(new Event("input", { bubbles: true })); })()');
  await evalJs(clickEl('[data-dialog-role=submit]'));
  await sleep(500);
  const sent = (await evalJs(calls())).filter((c) => c.startsWith('POST /api/topics'));
  assert.ok(sent.some((c) => c.includes('{"title":"How I plan one video a day"}')) && sent.some((c) => c.endsWith('/own1/produce')), `own idea sent: ${sent.join(' | ')}`);
  assert.ok(await evalJs('window.__clicks') <= LIMIT.clicksToWriting, 'with his own topic');
  assert.equal(await evalJs('document.querySelector("dialog[open]")'), null, 'the sheet closed');
  assert.equal(await evalJs(WRITING), before + 2);
});

test('a title that is too short stays in the sheet with a reason under the field', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  await evalJs(clickEl('[data-action=own]'));
  await sleep(200);
  await evalJs('(() => { const i = document.getElementById("own-title"); i.value = "abc"; })()');
  await evalJs(clickEl('[data-dialog-role=submit]'));
  await sleep(200);
  assert.equal(await evalJs('document.getElementById("own-title").getAttribute("aria-invalid")'), 'true');
  assert.match(await evalJs('document.getElementById("own-title-err").textContent'), /at least 5 characters/);
  assert.deepEqual(await evalJs(calls()), []);
});

test('with focus on the heading a stray Enter or X does nothing; with single-key shortcuts off the letters stop but Enter still starts', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  await evalJs('(() => { const h = document.querySelector("#view h1"); h.setAttribute("tabindex", "-1"); h.focus(); h.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); h.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true, cancelable: true })); })()');
  await sleep(200);
  assert.deepEqual(await evalJs(calls()), []);
  assert.equal(await evalJs(LEFT), 12);
  await evalJs('document.documentElement.dataset.singleKeys = "off"');
  await evalJs(key('x'));
  await sleep(100);
  assert.equal(await evalJs(LEFT), 12, 'X does nothing when single keys are off');
  await evalJs(key('Enter'));
  await sleep(300);
  assert.equal(await evalJs(LEFT), 11, 'Enter still works');
});

test('Hinglish titles carry lang="hi-Latn"; every control has a name', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  assert.ok(await evalJs('document.querySelectorAll(".id-row-t[lang=\\"hi-Latn\\"]").length') >= 6);
  assert.equal(await evalJs('[...document.querySelectorAll("#view a, #view button")].filter((el) => !(el.getAttribute("aria-label") || el.textContent.trim())).length'), 0, 'no unnamed control');
});

test('phone 390: page <= 2,500 px, no sideways overflow, every button 44 px, the poster is gone', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 390 });
  const page = await evalJs('document.documentElement.scrollHeight');
  assert.ok(page <= LIMIT.pagePhone, `the page is ${page} px tall at 390 (limit ${LIMIT.pagePhone}, v4 1,568)`);
  assert.equal(await evalJs('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), true, 'no sideways overflow');
  assert.equal(await evalJs(`[...document.querySelectorAll("#view .btn, #view .id-row")].filter((el) => el.getBoundingClientRect().height > 0 && el.getBoundingClientRect().height < ${LIMIT.target}).length`), 0, 'every target is 44 px');
  assert.equal(await evalJs('getComputedStyle(document.querySelector(".id-poster")).display'), 'none');
  assert.equal(await evalJs('document.querySelectorAll("#view .btn-primary").length'), 1);
});

test('every result is visible text: Later and Undo show a toast, and an error stays on the page through a repaint', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  await evalJs(key('l'));
  await sleep(150);
  assert.match(await evalJs('document.querySelector(".pp-toast .pp-toast__text").textContent'), /Moved to the back of the queue/);
  await evalJs(key('x'));
  await sleep(150);
  await evalJs(key('u'));
  await sleep(150);
  assert.match(await evalJs('[...document.querySelectorAll(".pp-toast .pp-toast__text")].map((t) => t.textContent).join(" | ")'), /Undone/);
  // a failed start keeps its reason on the page after the next move repaints it
  await evalJs('window.__failNext = true');
  await evalJs(key('Enter'));
  await sleep(300);
  assert.match(await evalJs('document.getElementById("id-error").textContent'), /Could not start this video/);
  assert.equal(await evalJs('document.getElementById("id-error").hidden'), false);
  await evalJs(key('j'));
  await sleep(100);
  assert.equal(await evalJs('document.getElementById("id-error").hidden'), false, 'the error is still there after a repaint');
});

test('a retry of his own topic after a failure does not make the topic twice', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  await evalJs('window.__failProduceOnce = true');
  await evalJs(clickEl('[data-action=own]'));
  await sleep(200);
  await evalJs('(() => { const i = document.getElementById("own-title"); i.value = "How I plan one video a day"; i.dispatchEvent(new Event("input", { bubbles: true })); })()');
  await evalJs(clickEl('[data-dialog-role=submit]'));
  await sleep(400);
  assert.match(await evalJs('document.getElementById("own-title-err").textContent'), /Could not start the video/);
  await evalJs(clickEl('[data-dialog-role=submit]'));
  await sleep(500);
  const made = (await evalJs(calls())).filter((c) => c.startsWith('POST /api/topics {'));
  assert.equal(made.length, 1, `the topic was made once: ${made.join(' | ')}`);
});

// ---- wave 4: the drop reason, Later after a reload, the phone order ----
const DISMISS_CALLS = 'window.__calls.filter((c) => c.includes("/dismiss"))';

test('after Drop the page asks why: five chips and Skip as visible text; a chip rides on the same send; Undo still sends nothing', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  await evalJs(key('x'));
  await sleep(150);
  assert.equal(await evalJs('document.querySelectorAll("#id-reason [data-reason]").length'), 5);
  assert.equal(await evalJs('document.getElementById("id-reason").hidden'), false);
  assert.match(await evalJs('document.getElementById("id-reason").textContent'), /Why drop .*?/);
  await evalJs(clickEl('#id-reason [data-reason="Off-topic"]'));
  await sleep(100);
  assert.match(await evalJs('document.getElementById("id-reason").textContent'), /Saved: Not my topic./);
  assert.deepEqual(await evalJs(DISMISS_CALLS), [], 'nothing is sent before the 10 seconds end');
  await evalJs('window.__fire()');
  await sleep(200);
  assert.deepEqual(await evalJs(DISMISS_CALLS), ['POST /api/topics/t0/dismiss {"reason":"Off-topic"}']);
  assert.equal(await evalJs('document.getElementById("id-reason").hidden'), true, 'the box goes away with the window');
});

test('Skip closes the box and the drop is sent with no reason; R moves focus to the first chip; the chips are reachable with Tab', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  await evalJs(key('x'));
  await sleep(150);
  await evalJs(key('r'));
  assert.equal(await evalJs('document.activeElement.dataset.reason'), 'Off-topic');
  assert.equal(await evalJs('[...document.querySelectorAll("#id-reason button")].every((b) => b.tabIndex === 0 && b.getBoundingClientRect().height >= 36)'), true);
  await evalJs(clickEl('#id-reason [data-action="reason-skip"]'));
  await sleep(100);
  assert.equal(await evalJs('document.getElementById("id-reason").hidden'), true);
  await evalJs('window.__fire()');
  await sleep(200);
  assert.deepEqual(await evalJs(DISMISS_CALLS), ['POST /api/topics/t0/dismiss {}']);
});

test('Undo takes the reason box away too', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  await evalJs(key('x'));
  await sleep(100);
  await evalJs(key('u'));
  await sleep(150);
  assert.equal(await evalJs('document.getElementById("id-reason").hidden'), true);
  assert.equal(await evalJs(LEFT), 12);
});

test('Later survives a reload (kept in this browser), and a drop or start forgets it', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  const first = await evalJs(OPEN_TITLE);
  await evalJs(key('l'));
  await sleep(150);
  assert.deepEqual(JSON.parse(await evalJs('localStorage.getItem("pp-ideas-later")')), ['t0']);
  await open({ width: 1440, keep: true });
  assert.notEqual(await evalJs(OPEN_TITLE), first, 'the idea he put off is not the open one after a reload');
  assert.equal(await evalJs('[...document.querySelectorAll(".id-row-t")].map((e) => e.textContent).includes(' + JSON.stringify(first) + ')'), false, 'it sits at the back, outside the nine rows');
  assert.equal(await evalJs(`${LEFT} + ${DONE}`), LIMIT.ideas);
});

test('phone 390: the open idea and its Start button are in the first screen, and the queue comes after it', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 390 });
  const start = await evalJs('Math.round(document.querySelector("[data-action=start]").getBoundingClientRect().bottom)');
  assert.ok(start <= 844, `Start ends at ${start} px of an 844 px screen`);
  assert.equal(await evalJs('document.querySelector("#id-focus").getBoundingClientRect().top < document.querySelector(".id-queue").getBoundingClientRect().top'), true);
  assert.equal(await evalJs('getComputedStyle(document.querySelector(".id-act")).position'), 'sticky');
});

test('daily picks: why lines appear in queue rows, the daily heading shows, and no sideways scroll at 390', { skip }, async () => {
  const { evalJs, open } = await boot();
  // Desktop: why lines visible in the queue rows that have daily rank
  await open({ width: 1440 });
  const whyCount = await evalJs('document.querySelectorAll(".id-row-why").length');
  assert.ok(whyCount >= 5, `expected at least 5 why lines (got ${whyCount})`);
  assert.match(await evalJs('document.querySelector(".id-row-why")?.textContent ?? ""'), /AI trick viewers can use today/);
  // The daily heading shows when window starts at a daily pick
  assert.match(await evalJs('document.querySelector(".id-daily-h")?.textContent ?? ""'), /Today/);
  // Phone 390: daily why lines do not cause sideways overflow
  await open({ width: 390 });
  assert.equal(await evalJs('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), true, 'no sideways overflow at 390 with why lines');
});

test('research-strip: a settings link appears in the actions row linking to the research setting; no sideways scroll at 390', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  assert.equal(await evalJs('document.querySelector("[data-strip=research]") !== null'), true, 'research strip element is on the page');
  const href = await evalJs('document.querySelector("[data-strip=research]")?.getAttribute("href") ?? ""');
  assert.match(href, /research\.newsMaxAgeDays/, 'href links to the research setting');
  await open({ width: 390 });
  assert.equal(await evalJs('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), true, 'no sideways scroll at 390');
});
