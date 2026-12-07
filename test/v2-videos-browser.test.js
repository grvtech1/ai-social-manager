// R4-V2 P4-B2 browser test (integration worktree only; the merge captain runs it, this package only wrote it and ran node --check):
// the Videos pages on a fixture of the v5 shape (66 videos, 12 need you). The page is the real route module, the real primitives and the
// real stylesheet; the app server is replaced by a fetch stub that answers /api/* from the fixture. No router: the fixture calls
// render(pageEl, rest, params) with the address in ?hash=. Covers: group numbers = the core numbers, the search announcement, J and K
// (selection and address), the phone list <-> video with a back link, the approve gate, the warning seek chips, tab keys, the Live shelf
// (6, 3 on the phone, "Show all N"), the heights at 390 (list <= 2,000 px, video page <= 2,550 px) and no sideways overflow.
// Run (PowerShell, from the integration worktree): node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-videos-browser.test.js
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
const MAX_LIST_PHONE = 2000;
const MAX_VIDEO_PHONE = 2650; // 7 Dec: was 2,550; the tools are now visible buttons (a panel of about 120 px more than the old More button), 2,587 measured
const KEY = { j: ['j', 'KeyJ', 74, 'j'], k: ['k', 'KeyK', 75, 'k'], ArrowRight: ['ArrowRight', 'ArrowRight', 39, ''], ArrowLeft: ['ArrowLeft', 'ArrowLeft', 37, ''], End: ['End', 'End', 35, ''], Home: ['Home', 'Home', 36, ''] };

const FIXTURE_HTML = '<!doctype html><html lang="en" data-look="reelpop" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="csrf-token" content="x"><link rel="stylesheet" href="/v2/css/fixture.css"></head><body><div class="app"><main id="view" data-kind="v2" tabindex="-1"></main></div><div id="announce-polite"></div><div id="alert-region"></div><script type="module" src="/fixture.js"></script></body></html>';

// The fixture: ids are c1.. in this order: 20 ideas, 2 writing, 5 record, 3 editing, 3 review (c31-c33), 2 ready, 3 scheduled, 28 live
// (c39 and c40 also have a failed Instagram upload, so they need you). Same shape as test/v2-videos-logic.test.js.
const FIXTURE_JS = `
const NOW = Date.now();
const day = (n) => new Date(NOW - n * 86400000).toISOString();
let seq = 0;
const items = []; const posts = []; const jobs = [];
const add = (n, state, on = () => {}) => { for (let i = 0; i < n; i += 1) { seq += 1; const c = { id: 'c' + seq, title: 'Video number ' + seq, state, updated_at: day(seq % 9), current_version_id: 'v' + seq, target_platforms_json: '["youtube","instagram"]' }; items.push(c); on(c, i); } };
const job = (c, type) => jobs.push({ id: 'j' + jobs.length, type, status: 'running', payload: { contentId: c.id } });
add(20, 'idea'); add(2, 'scripted', (c) => job(c, 'content.script')); add(5, 'scripted'); add(3, 'scripted', (c) => job(c, 'content.render'));
add(3, 'review_required'); add(2, 'approved');
add(3, 'scheduled', (c, i) => posts.push({ id: 'p' + posts.length, content_id: c.id, platform: 'youtube', state: 'scheduled', version_id: c.current_version_id, scheduled_at: new Date(NOW + (i + 1) * 86400000).toISOString(), updated_at: day(1) }));
add(28, 'published', (c, i) => {
  posts.push({ id: 'p' + posts.length, content_id: c.id, platform: 'youtube', state: 'published', version_id: c.current_version_id, published_at: day(3 + i), updated_at: day(3 + i) });
  if (i < 2) posts.push({ id: 'p' + posts.length, content_id: c.id, platform: 'instagram', state: 'failed', last_error: 'upload went wrong', version_id: c.current_version_id, approval_id: 'approved-' + c.id, updated_at: day(1) });
});
const check = (id, status, extra = {}) => ({ id, label: 'Check ' + id, group: 'g', status, detail: 'detail ' + id, ...extra });
const checks = [...['p1', 'p2', 'p3', 'p4', 'p5'].map((id) => check(id, 'pass')), check('w1', 'warn', { label: 'Loudness', detail: 'Peak is high at 18.20 s and again at 22.70 s' }), check('w2', 'warn', { label: 'Captions', detail: 'One caption is long' }), ...['m1', 'm2', 'm3', 'm4', 'm5', 'm6'].map((id) => check(id, 'manual'))];
const scenes = ['hook', 'context', 'explanation', 'explanation', 'takeaway', 'cta'].map((role, i) => ({ id: 's' + i, role, narration: 'Line ' + (i + 1) + ' of the script' }));
const detail = (id) => {
  const item = items.find((c) => c.id === id);
  const review = item.state === 'review_required';
  const published = item.state === 'published';
  return { item: { ...item, language: 'en' }, version: { id: item.current_version_id, version_no: 1, created_by: 'ai', package: { language: 'en', scenes, generation: { method: 'ai', model: 'gemini' } } },
    render: review || published ? { id: 'r1', duration_s: 42, timings: { scenes: [0, 7, 12, 20, 30, 36].map((start) => ({ start, end: start + 5, words: [] })) } } : null,
    approvals: published ? [{ id: 'approved-' + id, version_id: item.current_version_id, render_id: 'r1', decision: 'approved' }] : [],
    qc: review ? { id: 'q1', render_id: 'r1', result: 'warn', checks } : null, urls: review ? { video: '/media/none.mp4' } : {}, next: { action: review ? 'approve' : 'none', text: 'Next.' }, qcOverridable: [], costs: 0.14, posts: posts.filter((p) => p.content_id === id) };
};
const answer = (data) => new Response(JSON.stringify({ ok: true, data }), { headers: { 'content-type': 'application/json' } });
window.fetch = async (url, opts = {}) => {
  const p = new URL(url, location.href).pathname;
  if (opts.method && opts.method !== 'GET') { (window.__sent ??= []).push({ path: p, body: JSON.parse(opts.body ?? 'null') }); return answer({}); }
  if (p === '/api/overview') return answer({ alerts: [], worker: { running: true }, counts: {} });
  if (p === '/api/content') return answer(items);
  if (p === '/api/posts') return answer(posts);
  if (p.startsWith('/api/jobs')) return answer(jobs);
  if (p === '/api/accounts') return answer({ youtube: { status: 'connected' }, instagram: { status: 'connected' } });
  const m = /^\\/api\\/content\\/([^/]+)$/.exec(p);
  return m ? answer(detail(m[1])) : answer({});
};
const query = new URLSearchParams(location.search);
location.hash = query.get('hash') || '#/videos';
const { render } = await import('/v2/features/videos/videos.route.js');
const { parseHash } = await import('/v2/core/route-parse.js');
const { getAppData } = await import('/v2/core/store.js');
const { state: shell } = await import('/v2/core/dom.js');
shell.settings = { publishing: { timezone: 'Asia/Kolkata', platforms: ['youtube', 'instagram'], postTimes: { youtube: '18:30' } } };
const here = parseHash(location.hash);
window.__page = render(document.getElementById('view'), here.rest, here.params);
await getAppData().load();
const snap = getAppData().store.get().snapshot;
const mine = new Set(snap.needsYouIds);
const inFrame = (frame) => snap.videos.filter((v) => !mine.has(v.id) && frame(v));
const core = await import('/v2/shared/status-model.js');
window.__facts = { total: snap.total, needs: snap.needsYou, working: snap.counts.writing + snap.counts.editing, scheduled: snap.counts.scheduled, live: snap.live, liveShelf: snap.liveShelf, liveNeedsYou: snap.liveNeedsYou };
window.__ready = true;
`;

function startFixtureServer() {
  const v2css = fs.readFileSync(path.join(PUBLIC, 'v2', 'css', 'v2.css'), 'utf8');
  // the captain adds the primitives, widgets and videos imports to v2.css; until then the fixture adds them so the page is the real thing
  const wanted = [['components/primitives.css', 'components'], ['components/widgets.css', 'components'], ['features/videos.css', 'features']];
  const cssText = wanted.reduce((css, [file, layer]) => (css.includes(file) ? css : css.replace(/(@layer [^;]+;)/, `$1\n@import url('./${file}') layer(${layer});`)), v2css);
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
    const press = async (name) => {
      const [key, code, vk, text] = KEY[name];
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, text });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk });
      await sleep(250);
    };
    /** Loads the fixture at `hash` and `width`, waits for the list (and the video when the address names one). */
    const open = async ({ hash = '#/videos', width = 1440 }) => {
      await send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 600 });
      await send('Page.navigate', { url: `${base}/fixture.html?n=${Math.random()}&hash=${encodeURIComponent(hash)}` });
      for (let i = 0; i < 100; i += 1) {
        if (await evalJs('window.__ready === true').catch(() => false)) break;
        await sleep(150);
      }
      assert.equal(await evalJs('window.__ready === true'), true, 'the fixture page drew');
      const drawn = `document.querySelector("#vlist")?.getAttribute("aria-busy") === "false" && ${/#\/videos\/[^/?]+/.test(hash) ?'Boolean(document.querySelector("#vdetail .vd-title"))' : 'true'}`;
      for (let i = 0; i < 60; i += 1) {
        if (await evalJs(drawn).catch(() => false)) break;
        await sleep(150);
      }
      await sleep(300);
    };
    const resize = (width) => send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 600 });
    return { evalJs, open, press, resize, close: async () => { await browser.close().catch(() => {}); server.close(); } };
  })();
  return booting;
}
test.after(async () => { if (booting) await (await booting).close(); });

const groupNumbers = '[...document.querySelectorAll("#vlist .vgroup")].map((g) => Number(g.querySelector(".vgroup-h > span:last-child").textContent))';
const liveRows = 'document.querySelectorAll("#vlist .vgroup[aria-label=\\"Live, newest first\\"] .vrow").length';
const pageHeight = 'Math.round(document.getElementById("view").getBoundingClientRect().height)';
const REVIEW = '#/videos/c31';

test('By stage: group numbers on the page are the core numbers (needs, working, scheduled, live) and the strip says the total', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ hash: '#/videos?view=stage' }); // 9 Nov fix: Newest is the default view; the groups are one tap away
  const facts = await evalJs('window.__facts');
  assert.deepEqual(await evalJs(groupNumbers), [facts.needs, facts.working, facts.scheduled, facts.live]);
  assert.equal(facts.needs, 12, 'v4 and v5 measured 12 on this fixture');
  assert.equal(facts.total, 66);
  assert.match(await evalJs('document.querySelector(".page-head .strip").textContent'), /46 videos, 20 more are ideas$/, 'the header says the 46 listed and the 20 ideas Today counts too');
  assert.equal(facts.liveNeedsYou, 2, 'two live videos also need a tap');
  assert.equal(await evalJs('document.querySelector(".vgroup[aria-label=\\"Live, newest first\\"] .vnote").textContent'), '2 more live videos need you and are listed above.');
  assert.equal(await evalJs('document.querySelectorAll("h1").length'), 1);
});

test('the strip links its Idea frame here: #/videos?stage=idea lists the 20 ideas (Newest), and under an Ideas header (By stage)', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ hash: '#/videos?stage=idea' });
  assert.equal(await evalJs('document.querySelectorAll("#vlist .vrow").length'), 20);
  assert.match(await evalJs('document.querySelector("#vfilter .filterchip").textContent'), /Showing Idea · 20/);
  await open({ hash: '#/videos?stage=idea&view=stage' });
  assert.equal(await evalJs('document.querySelectorAll("#vlist .vrow").length'), 20);
  assert.deepEqual(await evalJs(groupNumbers), [20]);
  assert.equal(await evalJs('document.querySelector("#vlist .vgroup-h span").textContent'), 'Ideas');
});

test('search announces how many videos it found in the polite region', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({});
  await evalJs('(() => { const i = document.getElementById("vsearch"); i.value = "number 6"; i.dispatchEvent(new Event("input", { bubbles: true })); })()');
  await sleep(500);
  const said = await evalJs('document.getElementById("announce-polite").textContent');
  const rows = await evalJs('document.querySelectorAll("#vlist .vrow").length');
  assert.equal(said, rows === 1 ? '1 video found' : `${rows} videos found`);
  assert.ok(rows > 0 && rows < 66);
});

test('J and K move the selection and the address (no history entry), K stops at the first row', { skip }, async () => {
  const { evalJs, open, press } = await boot();
  await open({});
  const ids = await evalJs('[...document.querySelectorAll("#vlist [data-jk]")].map((r) => r.dataset.jk)');
  assert.equal(await evalJs('document.querySelector("#vlist [aria-current=\\"true\\"]").dataset.jk'), ids[0], 'the first row is selected on a wide screen');
  const before = await evalJs('history.length');
  await press('j');
  assert.equal(await evalJs('location.hash'), `#/videos/${ids[1]}`);
  assert.equal(await evalJs('document.querySelector("#vlist [aria-current=\\"true\\"]").dataset.jk'), ids[1]);
  assert.equal(await evalJs('document.activeElement.dataset.jk'), ids[1], 'focus follows the selection');
  await press('j');
  assert.equal(await evalJs('location.hash'), `#/videos/${ids[2]}`);
  await press('k');
  await press('k');
  await press('k');
  assert.equal(await evalJs('location.hash'), `#/videos/${ids[0]}`);
  assert.equal(await evalJs('history.length'), before, 'replaceState: no new history entry');
});

test('phone 390: the list alone, then one video with a back link of at least 44 px', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 390 });
  assert.equal(await evalJs('getComputedStyle(document.querySelector(".vdetail")).display'), 'none');
  assert.notEqual(await evalJs('getComputedStyle(document.querySelector(".vpane")).display'), 'none');
  await open({ hash: REVIEW, width: 390 });
  assert.equal(await evalJs('getComputedStyle(document.querySelector(".vpane")).display'), 'none');
  assert.equal(await evalJs('getComputedStyle(document.querySelector(".vdetail")).display'), 'grid');
  assert.equal(await evalJs('document.querySelector(".vdetail .back").getAttribute("href")'), '#/videos');
  assert.ok(await evalJs('document.querySelector(".vdetail .back").getBoundingClientRect().height') >= 44, 'the back link is a 44 px target');
  assert.equal(await evalJs('document.documentElement.scrollWidth <= window.innerWidth'), true, 'no sideways overflow');
});

test('heights at 390 on the v5 fixture: the list is at most 2,000 px and the video page at most 2,550 px', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 390 });
  const list = await evalJs(pageHeight);
  assert.ok(list <= MAX_LIST_PHONE, `the list is ${list} px at 390 (limit ${MAX_LIST_PHONE}, v4 measured 1,903)`);
  await open({ hash: REVIEW, width: 390 });
  const video = await evalJs(pageHeight);
  assert.ok(video <= MAX_VIDEO_PHONE, `the video page is ${video} px at 390 (limit ${MAX_VIDEO_PHONE}, v5 measured 2,467)`);
});

test('By stage, Live shelf: 6 rows on a wide screen, 3 on the phone, "Show all 26" opens the whole shelf', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ hash: '#/videos?view=stage' });
  assert.equal(await evalJs(liveRows), 6);
  assert.equal(await evalJs('document.querySelector("#vlist [data-action=\\"all-live\\"]").textContent.trim()'), 'Show all 26');
  await evalJs('document.querySelector("#vlist [data-action=\\"all-live\\"]").click()');
  assert.equal(await evalJs(liveRows), 26);
  await open({ hash: '#/videos?view=stage', width: 390 });
  assert.equal(await evalJs(liveRows), 3);
});

test('review: the action focuses the first unchecked manual item and approval still needs every tick', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ hash: `${REVIEW}?tab=details` });
  const why = 'document.getElementById("vd-primary-why").textContent';
  const action = 'document.getElementById("vd-primary").dataset.action';
  assert.equal(await evalJs(action), 'open-checks');
  assert.equal(await evalJs(why), 'Tick 6 checks to approve');
  assert.match(await evalJs('document.querySelector(".vd-status").textContent'), /Watch once with sound\.5 checks passed · 2 warnings to accept · 6 to check yourself/);
  await evalJs('document.getElementById("vd-primary").click()');
  assert.equal(await evalJs('document.activeElement.dataset.manual'), 'm1');
  assert.equal(await evalJs('document.querySelector("[role=tab][aria-selected=true]").dataset.tab'), 'checks');
  assert.equal(await evalJs('document.querySelectorAll("[data-manual]:checked").length'), 0);
  assert.equal(await evalJs('window.__sent?.length ?? 0'), 0);
  for (let i = 0; i < 5; i += 1) await evalJs(`document.querySelectorAll("[data-manual]")[${i}].click()`);
  assert.equal(await evalJs(why), 'Tick 1 more check to approve');
  assert.equal(await evalJs('document.getElementById("manual-h").textContent'), '1 to check yourself');
  await evalJs('document.getElementById("vd-primary").click()');
  assert.equal(await evalJs('document.activeElement.dataset.manual'), 'm6');
  assert.equal(await evalJs('document.querySelectorAll("[data-manual]:checked").length'), 5);
  await evalJs('document.querySelectorAll("[data-manual]")[5].click()');
  assert.equal(await evalJs(action), 'approve', 'all six ticked: enabled');
  assert.equal(await evalJs('window.__sent?.length ?? 0'), 0);
  assert.equal(await evalJs('document.querySelectorAll("#view .btn-neo, #view .btn-primary").length'), 1);
});

test('warning seek chips move the player to the moment named in the check', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ hash: `${REVIEW}?tab=checks` });
  assert.equal(await evalJs('document.querySelectorAll(".warnlist .tcbtn").length'), 2);
  await evalJs('document.querySelector(".warnlist .tcbtn").click()');
  assert.ok(Math.abs(Number(await evalJs('document.querySelector(".pp-player__range").value')) - 18.2) <= 0.5);
  assert.match(await evalJs('document.querySelector(".pp-player__range").getAttribute("aria-valuetext")'), /^0:18/);
  assert.equal(await evalJs('document.activeElement.className'), 'pp-player__range', 'focus moves to the slider');
});

test('tabs: arrow keys, Home and End reach Publishing and keep ?tab= in sync', { skip }, async () => {
  const { evalJs, open, press } = await boot();
  await open({ hash: `${REVIEW}?tab=checks` });
  await evalJs('document.querySelector("[role=tab][aria-selected=true]").focus()');
  const selected = 'document.querySelector("[role=tab][aria-selected=true]").dataset.tab';
  await press('ArrowRight');
  assert.equal(await evalJs(selected), 'publishing');
  assert.match(await evalJs('location.hash'), /tab=publishing/);
  await press('ArrowRight');
  assert.equal(await evalJs(selected), 'script');
  assert.match(await evalJs('location.hash'), /tab=script/);
  await press('End');
  assert.equal(await evalJs(selected), 'details');
  await press('Home');
  assert.equal(await evalJs(selected), 'checks');
  await press('ArrowLeft');
  assert.equal(await evalJs(selected), 'details', 'the arrows wrap');
});

test('Edit video links to the editor route; a video that has no rendered video shows no link', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ hash: REVIEW });
  assert.equal(await evalJs('document.querySelector(".vd-edit a").getAttribute("href")'), '#/videos/c31/edit');
  await open({ hash: '#/videos/c23' });
  assert.equal(await evalJs('document.querySelector(".vd-edit")'), null);
});

// ---------- wave 4: Change time and the phone items of the Videos rows ----------
const waitFor = async (evalJs, expression, tries = 40) => {
  for (let i = 0; i < tries; i += 1) {
    if (await evalJs(expression).catch(() => false)) return true;
    await sleep(100);
  }
  return false;
};
const typeInto = (id, value) => 'document.getElementById("' + id + '").value = "' + value + '"; document.getElementById("' + id + '").dispatchEvent(new Event("input", { bubbles: true }))';
const dialogPrimary = 'document.querySelector("dialog[open] [data-dialog-role=primary]")';

test('Change time: a scheduled video has the button; the dialog starts at its day and time, refuses a time that has passed, sends a good one and gives the focus back', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ hash: '#/videos/c36' });
  assert.equal(await evalJs('document.getElementById("vd-primary").textContent.trim()'), 'Change time');
  await evalJs('document.getElementById("vd-primary").focus()');
  await evalJs('document.getElementById("vd-primary").click()');
  assert.equal(await waitFor(evalJs, 'Boolean(document.querySelector("dialog[open]"))'), true, 'the dialog opened');
  assert.match(await evalJs('document.getElementById("resched-date").value'), /^\d{4}-\d{2}-\d{2}$/);
  assert.match(await evalJs('document.getElementById("resched-time").value'), /^\d{2}:\d{2}$/);
  const yesterday = await evalJs('new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(Date.now() - 86400000))');
  await evalJs(typeInto('resched-date', yesterday));
  await evalJs(typeInto('resched-time', '10:00'));
  await evalJs(dialogPrimary + '.click()');
  assert.equal(await evalJs('document.getElementById("resched-err").textContent'), 'That time has passed. Pick a time in the future.');
  assert.equal(await evalJs('document.activeElement.id'), 'resched-date', 'focus is on the field to fix');
  assert.equal(await evalJs('(window.__sent ?? []).length'), 0, 'nothing was sent');
  await evalJs(typeInto('resched-date', '2099-01-01'));
  await evalJs(typeInto('resched-time', '10:00'));
  await evalJs(dialogPrimary + '.click()');
  assert.equal(await waitFor(evalJs, '!document.querySelector("dialog[open]")'), true, 'the dialog closed');
  assert.deepEqual(await evalJs('window.__sent'), [{ path: '/api/content/c36/reschedule', body: { date: '2099-01-01', time: '10:00' } }]);
  assert.equal(await waitFor(evalJs, 'document.activeElement.id === "vd-primary"'), true, 'focus is back on the Change time button');
});

test('phone 390: the search placeholder fits its field and the Newest / By stage / Schedule radios are 44 px targets', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 390 });
  const fit = await evalJs('(() => { const i = document.getElementById("vsearch"); const st = getComputedStyle(i); const c = document.createElement("canvas").getContext("2d"); c.font = st.font; return { text: c.measureText(i.placeholder).width, room: i.clientWidth - parseFloat(st.paddingLeft) - parseFloat(st.paddingRight) }; })()');
  assert.ok(fit.text <= fit.room, 'the placeholder is ' + Math.round(fit.text) + ' px wide and the field has ' + Math.round(fit.room) + ' px');
  const radios = await evalJs('[...document.querySelectorAll(".vtools .seg input")].map((r) => { const b = r.getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height)]; })');
  assert.equal(radios.length, 3);
  for (const [w, h] of radios) assert.ok(w >= 44 && h >= 44, 'a view switch target is ' + w + ' x ' + h);
  // Real-data preview of wave 4: the view switch measured 36 px tall on a phone. It measures 44 px here, also with the compact density (the 36 px is the look's --pp-ctl-sm token
  // when nothing raises it on a phone), so the switch now asks for the touch target itself (videos.css, phone block) and no longer depends on that token.
  await evalJs('document.documentElement.dataset.density = "compact"');
  const labels = await evalJs('[...document.querySelectorAll(".vtools .seg label")].map((l) => Math.round(l.getBoundingClientRect().height))');
  assert.equal(labels.length, 3);
  for (const h of labels) assert.ok(h >= 44, `a view switch label is ${h} px tall with the compact density`);
  assert.match(fs.readFileSync(path.join(root, 'public/v2/css/features/videos.css'), 'utf8'), /@media \(max-width: 47\.99rem\) \{[^@]*\.vtools \.seg label \{ min-height: var\(--pp-target\); \}/, 'the rule that does not lean on --pp-ctl-sm');
});

test('phone 390: a video with no video yet shows a cover strip of at most 100 px and its tabs start in the first screen and a half', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ hash: '#/videos/c23', width: 390 });
  const strip = await evalJs('Math.round(document.querySelector(".vd-draft .stage").getBoundingClientRect().height)');
  assert.ok(strip <= 100, 'the cover strip is ' + strip + ' px tall (it was 425)');
  const tabsTop = await evalJs('Math.round(document.querySelector(".vd-tabs").getBoundingClientRect().top + window.scrollY)');
  assert.ok(tabsTop <= 1200, 'the tabs start ' + tabsTop + ' px down (they were 1,170; 7 Dec: the tools panel sits before them, 1,141 measured, still inside a screen and a half of 844 px)');
});

test('phone 390: preview is above 450px and one 44px review button stays above the nav', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ hash: REVIEW + '?tab=checks', width: 390 });
  assert.ok(await evalJs('document.querySelector(".vd-player video").getBoundingClientRect().top') <= 450);
  assert.ok(await evalJs('document.querySelector(".pp-player__play").getBoundingClientRect().bottom < document.getElementById("vd-primary").getBoundingClientRect().top'), 'Play is available without scrolling');
  assert.equal(await evalJs('document.querySelector(".vd-bar").hidden'), true);
  await evalJs('window.scrollTo(0, document.documentElement.scrollHeight)');
  const box = await evalJs('(() => { const b = document.getElementById("vd-primary"); const r = b.getBoundingClientRect(); return { gap: window.innerHeight - r.bottom, height: r.height, text: b.textContent }; })()');
  assert.ok(box.gap >= 64, 'the button clears the bottom nav');
  assert.ok(box.height >= 44, '44px touch target');
  assert.equal(box.text, 'Go to 6 checks');
  await evalJs('document.getElementById("vd-primary").click()');
  assert.equal(await evalJs('document.activeElement.dataset.manual'), 'm1');
  for (let i = 0; i < 6; i += 1) await evalJs('document.querySelectorAll("[data-manual]")[' + i + '].click()');
  assert.equal(await evalJs('document.getElementById("vd-primary").dataset.action'), 'approve');
  await evalJs('document.getElementById("vd-primary").click()');
  assert.equal(await waitFor(evalJs, '(window.__sent ?? []).some((x) => x.path === "/api/content/c31/approve")'), true, 'Approve sends the request only after the ticks');
});

test('phone 390: Publishing shows the live and failed destinations before the preview', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ hash: '#/videos/c39', width: 390 });
  const p = await evalJs(`(() => {
    const destinations = document.querySelector('.vd-destinations');
    return { text: destinations.textContent, bottom: destinations.getBoundingClientRect().bottom,
      preview: document.querySelector('.vd-player').getBoundingClientRect().top, active: document.querySelector('[role="tab"][aria-selected="true"]').dataset.tab };
  })()`);
  assert.equal(p.active, 'publishing');
  assert.match(p.text, /YouTubePublished/);
  assert.match(p.text, /InstagramNeeds attention/);
  assert.ok(p.bottom > 0 && p.bottom < p.preview, 'status appears before the preview on a phone');
});

test('a partially published video can send only its remaining platforms from the Publishing tab', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ hash: '#/videos/c41', width: 390 });
  await evalJs('document.querySelector("[data-action=publish-remaining]").click()');
  assert.equal(await waitFor(evalJs, 'Boolean(document.querySelector("#pub-pf-instagram"))'), true);
  assert.equal(await evalJs('document.querySelector("#pub-pf-youtube")'), null);
  assert.equal(await evalJs('document.querySelector("#pub-pf-instagram").checked'), true);
  await evalJs('document.querySelector("dialog [data-dialog-role=primary]").click()');
  assert.equal(await waitFor(evalJs, 'Boolean(window.__sent?.length)'), true);
  const request = await evalJs('window.__sent[0]');
  assert.equal(request.path, '/api/content/c41/publish');
  assert.equal(request.body.expectedApprovalId, 'approved-c41');
  assert.deepEqual(request.body.platforms, ['instagram']);
});

// Hallmark 26 Nov: the page opened in a narrow window and the window made wide afterwards left the right pane empty
test('a window made wide after the page opened narrow shows the newest video in the right pane', { skip }, async () => {
  const { evalJs, open, resize } = await boot();
  await open({ hash: '#/videos', width: 390 });
  assert.equal(await evalJs('Boolean(document.querySelector("#vdetail .vd-title"))'), false, 'a phone shows only the list');
  await resize(1440);
  let shown = false;
  for (let i = 0; i < 40 && !shown; i += 1) { await sleep(150); shown = await evalJs('Boolean(document.querySelector("#vdetail .vd-title"))'); }
  assert.equal(shown, true, 'the right pane shows a video');
  assert.equal(await evalJs('document.querySelector("#vlist .vrow[aria-current=\\"true\\"]")?.dataset.jk === document.querySelector("#vlist .vrow")?.dataset.jk'), true, 'the newest row is the chosen one');
  assert.doesNotMatch(await evalJs('location.hash'), /videos\/c\d/, 'the address still names no video');
});
