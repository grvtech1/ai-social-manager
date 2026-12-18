// R4-V2 P6-B3 browser test for Stats (written and syntax-checked by the builder; the merge captain runs it in the integration worktree).
// The real Stats route and the real stylesheet draw a 30-video fixture (the why-views shape) and the plan's gates are measured:
// the page opens on "This week", the charts are drawn at the container's width with 12 px text, the typical value and the number of videos are printed, a missing value is a
// labelled dashed box, the bars are painted with the chart token (light AND dark), the table lists every video, ?tab=learning opens Learning,
// phone 390: each view <= 2,600 px, no sideways overflow, every tab and switch 44 px.
// No app server, no network. Run (PowerShell, integration worktree):
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-stats-browser.test.js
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
// pagePhone: This week (1,119 px) and Charts (1,997 px) keep the 2,600 px budget. pagePhoneTable: the Table page is 2,715 px since wave 4 put the four tabs on two rows
// on a phone (stats.css: .st-stack .pp-tabs__list flex-wrap: wrap, so "Check-ins and imports" is no longer cut off). That is +120 px on purpose (without it the page is 2,595),
// so the Table page, which is the longest, gets 2,750 px. The product change stays; only this one budget moved.
const LIMIT = { pagePhone: 2600, pagePhoneTable: 2750, target: 44, videos: 30 };

const FIXTURE_HTML = '<!doctype html><html lang="en" data-look="reelpop" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/v2/css/fixture.css"></head><body><main id="view" data-kind="v2" tabindex="-1"></main><div id="announce-polite"></div><div id="alert-region"></div><script type="module" src="/fixture.js"></script></body></html>';

// 30 published videos: some posted only on one platform, some without numbers yet, some Hinglish titles, three kinds of speaker.
const FIXTURE_JS = `
import { buildStats } from '/v2/features/stats/stats.model.js';
import { render } from '/v2/features/stats/stats.route.js';
const qs = new URLSearchParams(location.search);
const NOW = Date.now();
const DAY = 86400000;
const speakers = ['face', 'ai', 'voice'];
const videos = Array.from({ length: ${LIMIT.videos} }, (_, i) => {
  const yt = i % 7 === 3 ? null : 300 + ((i * 137) % 900) + (i % 3 === 0 ? 400 : 0);
  const ig = i % 5 === 2 ? undefined : (i % 6 === 1 ? null : 80 + ((i * 53) % 400));
  return { contentId: 'c' + i, title: i % 4 === 0 ? 'Gemini mein Gmail search number ' + i : 'One useful AI trick number ' + i, publishedAt: new Date(NOW - (0.5 + i * 1.4) * DAY).toISOString(), durationS: 30, speaker: speakers[i % 3],
    platforms: { ...(yt !== undefined ? { youtube: { postId: 'y' + i, views: yt } } : {}), ...(ig !== undefined ? { instagram: { postId: 'i' + i, views: ig } } : {}) }, verdict: { key: 'mixed', text: 'Mixed results. Sharpen the opening.' } };
});
const why = { videos, median: {}, bySpeaker: [], speakers: { face: 'Your face', voice: 'Your voice', ai: 'AI voice', unknown: 'Unknown' }, rules: { minGroup: 3 } };
if (qs.get('tab')) history.replaceState(null, '', '#/stats?tab=' + qs.get('tab'));
else history.replaceState(null, '', '#/stats');
const legacy = { learning: async () => ({ render: async (el) => { el.innerHTML = '<p id="legacy-learning">Legacy learning page</p>'; } }), more: async () => ({ render: async (el) => { el.innerHTML = '<div class="view-head"><h1>Stats</h1></div><div id="a-outer-tabs"></div><p id="legacy-more">Legacy numbers page</p>'; } }) };
const comparePosts = [
  { id: 'a', platform: 'youtube', title: 'PDF answer first', publishedAt: new Date(NOW - DAY * 4).toISOString(), currentHours: 72, availableHours: [24, 72] },
  { id: 'b', platform: 'youtube', title: 'Question first', publishedAt: new Date(NOW - DAY).toISOString(), currentHours: 24, availableHours: [24] },
  { id: 'i', platform: 'instagram', title: 'Trial test', publishedAt: new Date(NOW - DAY).toISOString(), trial: 'MANUAL', currentHours: 24, availableHours: [24] },
  { id: 'k', platform: 'instagram', title: 'Tracked Reel', publishedAt: new Date(NOW - DAY).toISOString(), tracked: true, currentHours: 24, availableHours: [24] },
  { id: 'l', platform: 'instagram', title: 'Second Trial', publishedAt: new Date(NOW - DAY).toISOString(), trial: 'MANUAL', currentHours: 24, availableHours: [24] },
];
window.compareWrites = [];
const emptyCheckIns = [24, 72, 168].map(hours => ({ hours, a: {}, b: {} }));
const compareApi = async (method, url, data) => {
  if (method === 'POST') {
    window.compareWrites.push({ url, data });
    if (window.delayComparisonSave) await new Promise(resolve => setTimeout(resolve, 100));
    return { saved: 1 };
  }
  if (!url.includes('?')) return { posts: comparePosts };
  const params = new URLSearchParams(url.split('?')[1]);
  const a = comparePosts.find(post => post.id === params.get('a'));
  const b = comparePosts.find(post => post.id === params.get('b'));
  if (a.platform === 'instagram') return { a, b, checkIns: emptyCheckIns };
  return { a, b, checkIns: [
    { hours: 24, a: { shownInFeed: { value: 450, ageHours: 24.3, source: 'manual_form' }, stayedToWatchPct: { value: 42, ageHours: 24, source: 'manual_form' } },
      b: { shownInFeed: { value: 0, ageHours: 25, source: 'manual_form' } } },
    { hours: 72, a: {}, b: {} }, { hours: 168, a: {}, b: {} },
  ] };
};
const page = document.createElement('div');
// c3 is a video with no YouTube number (i % 7 === 3), so its failed upload is what the table says; a video that has a number never shows "failed".
await render(page, [], { tab: qs.get('tab') || undefined }, { load: async () => buildStats(why, { now: NOW, failed: ['c3:youtube'], due: 2 }), say() {}, legacy, compareApi });
document.getElementById('view').append(page);
window.__ready = true;
`;

function startFixtureServer() {
  const v2css = fs.readFileSync(path.join(PUBLIC, 'v2', 'css', 'v2.css'), 'utf8');
  // the captain adds the stats.css import to v2.css; until then the fixture adds it so the page is the real thing
  const cssText = v2css.includes('features/stats.css') ? v2css : `${v2css}\n@import url('./features/stats.css') layer(features);`;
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
    const open = async ({ width = 1440, tab = '', theme = 'light' } = {}) => {
      await send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 600 });
      await send('Page.navigate', { url: `${base}/fixture.html?n=${Math.random()}${tab ? `&tab=${tab}` : ''}` });
      for (let i = 0; i < 100; i += 1) {
        if (await evalJs('window.__ready === true').catch(() => false)) break;
        await sleep(150);
      }
      assert.equal(await evalJs('window.__ready === true'), true, 'the fixture page drew');
      await evalJs(`document.documentElement.setAttribute('data-theme', ${JSON.stringify(theme)})`);
      await sleep(300);
    };
    const screenshot = async (file) => {
      const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      fs.writeFileSync(file, Buffer.from(result.data, 'base64'));
    };
    return { evalJs, open, screenshot, close: async () => { await browser.close().catch(() => {}); server.close(); } };
  })();
  return booting;
}
test.after(async () => { if (booting) await (await booting).close(); });

const SELECTED_TAB = 'document.querySelector("[role=tab][aria-selected=true]").textContent';
const chooseView = (value) => `(() => { const r = document.querySelector('input[name=sview][value=${value}]'); r.click(); })()`;

test('desktop 1440: opens on This week, the lesson and the best video sit side by side, n is printed', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  assert.equal(await evalJs(SELECTED_TAB), 'This week');
  assert.equal(await evalJs('document.querySelectorAll("#view h1").length'), 1);
  assert.equal(await evalJs('document.querySelectorAll("#view .btn-primary").length'), 0, 'a reading page: no primary action');
  const text = await evalJs('document.querySelector(".st-lesson").textContent');
  assert.match(text, /\(\d+ videos\)|Too few videos of each kind/, `the lesson prints its sample size: "${text}"`);
  assert.doesNotMatch(text, /always|because|\d+x\b/i);
  assert.equal(await evalJs('document.querySelector(".st-week > :first-child").getBoundingClientRect().right <= document.querySelector(".st-week > :last-child").getBoundingClientRect().left'), true, 'side by side');
  assert.match(await evalJs('document.querySelector(".page-sub").textContent'), /of 30 published videos have numbers\. 2 check-ins are due\./);
  assert.match(await evalJs('document.querySelector(".st-best-t").closest(".st-card").textContent'), /YouTube views so far/);
});

test('the arrow keys move between tabs; All videos draws two charts at the real width with 12 px text, typical value and video count printed', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  await evalJs('document.querySelector("[role=tab][aria-selected=true]").focus()');
  await evalJs('document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }))');
  await sleep(300);
  assert.equal(await evalJs(SELECTED_TAB), 'All videos');
  assert.equal(await evalJs('location.hash'), '#/stats?tab=videos');
  assert.equal(await evalJs('document.querySelectorAll(".st-chart svg").length'), 2);
  const fit = await evalJs('(() => { const box = document.querySelector(".st-chart"); const svg = box.querySelector("svg"); return [Math.round(box.clientWidth), Number(svg.getAttribute("viewBox").split(" ")[2])]; })()');
  assert.ok(Math.abs(fit[0] - fit[1]) <= 1, `drawn at the real width: box ${fit[0]}, viewBox ${fit[1]}`);
  assert.equal(await evalJs('getComputedStyle(document.querySelector(".st-chart svg text")).fontSize'), '12px');
  const titles = await evalJs('[...document.querySelectorAll(".st-chart svg g[data-platform] > text.ax:first-child")].map((t) => t.textContent)');
  assert.equal(titles.length, 2);
  for (const t of titles) assert.match(t, /· typical [\d,]+ · \d+ videos?/);
  assert.match(await evalJs('document.querySelectorAll(".st-chart svg")[1].textContent'), /typical [\d,]+/);
  assert.match(await evalJs('document.querySelectorAll(".st-chart svg")[1].textContent'), /\d+ videos?/);
});

test('a missing number is a dashed box with its reason, never a bar of zero', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440, tab: 'videos' });
  const missing = await evalJs('[...document.querySelectorAll(".st-chart .st-bar.st-miss")].length');
  assert.ok(missing > 0, 'the fixture has missing numbers');
  assert.equal(await evalJs('[...document.querySelectorAll(".st-chart .st-bar.st-miss")].every((r) => getComputedStyle(r).strokeDasharray !== "none" && getComputedStyle(r).fill === "none")'), true, 'dashed and empty');
  const reasons = await evalJs('[...new Set([...document.querySelectorAll(".st-chart g[data-platform] text.ax")].map((t) => t.textContent).filter((t) => /^(failed|not posted|under 24 h|not in yet)$/.test(t)))]');
  assert.ok(reasons.length >= 2, `reasons in words: ${reasons.join(', ')}`);
});

test('the bars are painted with the chart token, in light and in dark (the dark mark is lighter)', { skip }, async () => {
  const { evalJs, open } = await boot();
  const paint = `(() => { const probe = document.createElement('i'); probe.style.color = 'var(--pp-chart-mark)'; document.body.append(probe); const token = getComputedStyle(probe).color; probe.remove(); const bar = getComputedStyle(document.querySelector('.st-chart .st-bar:not(.st-miss)')).fill; return [token, bar]; })()`;
  await open({ width: 1440, tab: 'videos', theme: 'light' });
  const [lightToken, lightBar] = await evalJs(paint);
  assert.equal(lightBar, lightToken, 'light: the bar is the token');
  await open({ width: 1440, tab: 'videos', theme: 'dark' });
  const [darkToken, darkBar] = await evalJs(paint);
  assert.equal(darkBar, darkToken, 'dark: the bar is the token');
  assert.notEqual(darkToken, lightToken, 'the dark mark is its own token value');
});

test('Table lists every video, with a reason in each empty cell, and no sideways page scroll on a phone', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440, tab: 'videos' });
  await evalJs(chooseView('table'));
  await sleep(200);
  assert.equal(await evalJs('document.querySelectorAll(".st-table tbody tr").length'), LIMIT.videos);
  assert.equal(await evalJs('document.querySelectorAll(".st-table caption").length'), 1);
  assert.equal(await evalJs('[...document.querySelectorAll(".st-table tbody td")].filter((td) => !td.textContent.trim()).length'), 0, 'no blank cell');
  assert.match(await evalJs('document.querySelector(".st-table").textContent'), /not posted/);
  assert.match(await evalJs('document.querySelector(".st-table").textContent'), /failed/);
  assert.equal(await evalJs('document.querySelector(".tblwrap").getAttribute("tabindex")'), '0', 'the scrolling box can be reached with the keyboard');
});

test('?tab=learning (the old #/learning address) opens the Learning tab and mounts the old page once; Check-ins hides its repeated title', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440, tab: 'learning' });
  assert.equal(await evalJs(SELECTED_TAB), 'Learning');
  assert.equal(await evalJs('!!document.getElementById("legacy-learning")'), true);
  await evalJs('document.querySelector("[role=tab][data-tab=more]").click()');
  await sleep(300);
  assert.equal(await evalJs('!!document.getElementById("legacy-more")'), true);
  assert.equal(await evalJs('document.querySelectorAll(".st-legacy .view-head, .st-legacy #a-outer-tabs, #view h1:not(:first-of-type)").length'), 0, 'removed, not hidden: one h1 on the page');
});

test('phone 390: every view is <= 2,600 px tall (the Table page <= 2,750), no sideways overflow, tabs and switches are 44 px', { skip }, async () => {
  const { evalJs, open } = await boot();
  for (const [name, tab, view] of [['This week', '', null], ['Charts', 'videos', 'charts'], ['Table', 'videos', 'table']]) {
    await open({ width: 390, tab });
    if (view === 'table') { await evalJs(chooseView('table')); await sleep(200); }
    const page = await evalJs('document.documentElement.scrollHeight');
    const limit = view === 'table' ? LIMIT.pagePhoneTable : LIMIT.pagePhone;
    assert.ok(page <= limit, `${name}: the page is ${page} px tall at 390 (limit ${limit}, v4 2,518)`);
    assert.equal(await evalJs('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), true, `${name}: no sideways overflow`);
    assert.equal(await evalJs(`[...document.querySelectorAll("#view [role=tab], #view .seg label")].filter((el) => el.getBoundingClientRect().height > 0 && el.getBoundingClientRect().height < ${LIMIT.target}).length`), 0, `${name}: every target is 44 px`);
  }
  await open({ width: 390, tab: 'videos' });
  assert.equal(await evalJs('Number(document.querySelector(".st-chart svg").getAttribute("data-layout") === "narrow")'), 1, 'the panels stack on a phone');
  assert.equal(await evalJs('[...document.querySelectorAll("#view a, #view button, #view [role=tab]")].filter((el) => !(el.getAttribute("aria-label") || el.textContent.trim())).length'), 0, 'no unnamed control');
});

test('phone 390: all five tabs are inside the screen (they wrap to a second row), Check-ins and imports included', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 390 });
  assert.equal(await evalJs('document.querySelectorAll("[role=tab]").length'), 5);
  assert.equal(await evalJs('[...document.querySelectorAll("[role=tab]")].every((t) => { const r = t.getBoundingClientRect(); return r.left >= 0 && r.right <= document.documentElement.clientWidth; })'), true, 'no tab is cut off');
  assert.equal(await evalJs('[...document.querySelectorAll("[role=tab]")].every((t) => t.getBoundingClientRect().height >= 44)'), true);
});

test('Compare posts shows the three check-ins, an actual zero and an absent value, and saves metrics', { skip }, async () => {
  const { evalJs, open, screenshot } = await boot();
  for (const width of [1440, 390]) {
    await open({ width, tab: 'compare' });
    assert.equal(await evalJs(SELECTED_TAB), 'Compare posts');
    await evalJs(`(() => {
      const a = document.querySelector('[name=compare-a]');
      const b = document.querySelector('[name=compare-b]');
      a.value = 'a'; a.dispatchEvent(new Event('change'));
      b.value = 'b'; b.dispatchEvent(new Event('change'));
    })()`);
    await sleep(200);
    assert.equal(await evalJs('[...document.querySelectorAll(".st-compare-table caption")].map(c => c.textContent).join(",")'), '24 hours,72 hours,7 days');
    assert.match(await evalJs('document.querySelector(".st-compare-table tbody tr").textContent'), /450\s*24\.3 h.*0\s*25 h/s);
    assert.equal(await evalJs('document.querySelector(".st-compare-table tbody tr:nth-child(2) td:last-child").textContent'), 'Missing');
    assert.equal(await evalJs('document.querySelectorAll("details.st-compare-check-in").length'), 0);
    assert.equal(await evalJs('[...document.querySelectorAll(".st-compare-entry button")].every(el => el.getBoundingClientRect().height >= 44)'), true);
    assert.equal(await evalJs('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), true);
    if (process.env.ASM_RESULTS_SCREENSHOTS) await screenshot(path.join(process.env.ASM_RESULTS_SCREENSHOTS, `compare-${width}.png`));
  }
  await evalJs(`(() => {
    const form = document.querySelector('form[data-compare-metric="a"]');
    form.elements.hours.value = '24';
    form.elements.hours.dispatchEvent(new Event('change', { bubbles: true }));
    if (!form.elements.readingAgeHours.required || form.elements.readingAgeHours.disabled) throw Error('Historical age entry is not enabled');
    form.elements.readingAgeHours.value = '25';
    form.elements.shownInFeed.value = '610';
    form.requestSubmit();
  })()`);
  await sleep(200);
  assert.deepEqual(await evalJs('window.compareWrites'), [{ url: '/api/analytics/compare/a/numbers', data: { hours: 24, readingAgeHours: 25, values: { shownInFeed: '610' } } }]);
  assert.match(await evalJs('document.querySelector("[data-compare-status]").textContent'), /saved/i);
});
test('Instagram comparison explains Trial audiences and saves the tracked skip rate once during overlapping submits', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 390, tab: 'compare' });
  await evalJs(`(() => {
    const pick = (name, value) => {
      const field = document.querySelector('[name=' + name + ']');
      field.value = value;
      field.dispatchEvent(new Event('change'));
    };
    pick('compare-platform', 'instagram');
    pick('compare-a', 'i');
    pick('compare-b', 'k');
  })()`);
  await sleep(200);
  assert.match(await evalJs('document.querySelector("[data-comparison]").textContent'), /Trial Reel.*audiences may differ/);
  assert.match(await evalJs('document.querySelector(".st-compare-table").textContent'), /Skipped in 3 s/);
  await evalJs(`(() => {
    window.delayComparisonSave = true;
    const b = document.querySelector('form[data-compare-metric="b"]');
    const a = document.querySelector('form[data-compare-metric="a"]');
    b.elements.skipRate.value = '74.1';
    a.elements.skipRate.value = '52.2';
    b.requestSubmit();
    a.requestSubmit();
  })()`);
  assert.equal(await evalJs('document.querySelectorAll("[data-comparison] button[disabled]").length'), 2);
  await sleep(250);
  assert.deepEqual(await evalJs('window.compareWrites'), [
    { url: '/api/analytics/compare/k/numbers', data: { hours: 24, values: { skipRate: '74.1' } } },
  ]);
  assert.match(await evalJs('document.querySelector("[data-compare-status]").textContent'), /saved/i);
  assert.equal(await evalJs('document.querySelector(\'[data-compare-metric="a"]\').elements.skipRate.value'), '52.2', 'other post retains the unsaved entry');
  assert.equal(await evalJs('document.querySelector(\'[data-compare-metric="b"]\').elements.skipRate.value'), '', 'saved field clears');
  await evalJs(`(() => {
    const field = document.querySelector('[name=compare-b]');
    field.value = 'l';
    field.dispatchEvent(new Event('change'));
  })()`);
  await sleep(200);
  assert.match(await evalJs('document.querySelector("[data-comparison]").textContent'), /Both posts were set up as Trial Reels/);
});
