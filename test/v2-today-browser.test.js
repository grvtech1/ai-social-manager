// R4-V2 P4-B1 browser test (written and syntax-checked by the builder; the merge captain runs it in the integration worktree).
// The real Today route and the real stylesheet draw a v5-shaped fixture (12 idea, 1 writing, 8 record, 2 editing, 1 review, 1 ready,
// 41 live = 66; 6 failed uploads and a paused worker) and the plan's numbers are measured: 1 primary, 1 hard shadow, the problems band
// <= 110 px at 1440 and <= 170 px at 390, the lead card ends <= 600 of 900 at 1440 and <= 700 of 844 at 390, the page <= 2,500 px at 390,
// no sideways overflow, every control has a name. No app server, no network: the page gets its data from the fixture.
// Run (PowerShell, integration worktree): node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-today-browser.test.js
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
const LIMIT = { bandDesktop: 110, bandPhone: 170, heroDesktop: 600, heroPhone: 700, pagePhone: 2500 };

const FIXTURE_HTML = '<!doctype html><html lang="en" data-look="reelpop" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/v2/css/fixture.css"></head><body><main id="view" data-kind="v2" tabindex="-1"></main><script type="module" src="/fixture.js"></script></body></html>';

// ?alerts=1 adds 6 failed uploads and a paused worker; ?alerts=0 is a quiet day. The route gets its data from this page (deps.load).
const FIXTURE_JS = `
import { buildVideos, snapshot } from '/v2/shared/status-model.js';
import { render } from '/v2/features/today/today.route.js';
import { createStore } from '/v2/core/store.js';
const alerts = new URLSearchParams(location.search).get('alerts') !== '0';
let n = 0;
const item = (state, extra = {}) => ({ id: 'v' + (++n), title: 'Video number ' + n + ' about one useful AI trick', state, state_reason: state === 'scripted' ? 'Waiting for your camera clip' : '', updated_at: '2026-11-0' + (1 + (n % 5)) + 'T10:00:00.000Z', current_version_id: 'ver', targetPlatforms: ['youtube', 'instagram'], ...extra });
const many = (c, s) => Array.from({ length: c }, () => item(s));
const live = many(41, 'published');
const items = [...many(12, 'idea'), item('scripted', { id: 'w' }), ...many(8, 'scripted'), item('scripted', { id: 'e1' }), item('scripted', { id: 'e2' }), item('review_required'), item('approved'), ...live];
const jobs = [{ id: 'j1', type: 'content.script', status: 'running', payload: { contentId: 'w' } }, { id: 'j2', type: 'content.render', status: 'running', payload: { contentId: 'e1' } }, { id: 'j3', type: 'voice.poll', status: 'running', payload: { contentId: 'e2' } }];
const posts = alerts ? live.slice(0, 6).map((v, i) => ({ id: 'p' + i, content_id: v.id, platform: 'instagram', state: 'failed', version_id: 'ver', last_error: 'Instagram could not process this video', updated_at: '2026-11-02T10:00:00.000Z' })) : [];
const overview = { alerts: alerts ? [{ level: 'danger', text: 'Posts that failed: 6.', action: 'publishing' }, { level: 'warn', text: 'Background work is paused. Resume it on the System page.', action: 'operations' }] : [], worker: { running: !alerts } };
const snap = snapshot({ videos: buildVideos({ items, posts, jobs }), overview });
const sections = ['What to make today', 'Approved, not posted yet', 'When to post', 'Numbers not in yet', 'Comments'].map((title, i) => ({ key: 'k' + i, title, lines: ['First line of the plan.', 'Second line of the plan.'], href: '#/research' }));
const mine = { videos: Array.from({ length: 4 }, (_, i) => ({ name: 'm' + i + '.mp4', title: 'A video he posted number ' + (i + 1), publishedAt: '2026-11-0' + (i + 1) + 'T10:00:00.000Z', posts: [{ platform: 'youtube', views: 82 }, { platform: 'instagram', views: 151 }] })) };
const inputs = { snapshot: snap, overview, accounts: { youtube: { status: 'connected' }, instagram: { status: 'connected' }, facebook: { status: 'connected' } }, settings: null, pulse: null, running: [{}, {}, {}], brief: { sections }, mine, detail: { warnings: 8, durationS: 38, urlsFb: false, fbNeedsReview: false } };
const appData = { store: createStore({ status: 'ready', snapshot: snap }), load: async () => {} };
const page = document.createElement('div');
await render(page, [], {}, { appData, load: async () => inputs, say() {}, go() {} });
document.getElementById('view').replaceChildren(page);
window.__ready = true;
`;

function startFixtureServer() {
  const v2css = fs.readFileSync(path.join(PUBLIC, 'v2', 'css', 'v2.css'), 'utf8');
  // the captain adds the today.css import to v2.css; until then the fixture adds it so the page is the real thing
  const cssText = v2css.includes('features/today.css') ? v2css : `${v2css}\n@import url('./features/today.css') layer(features);`;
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
    const open = async ({ alerts = true, width }) => {
      await send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 600 });
      await send('Page.navigate', { url: `${base}/fixture.html?n=${Math.random()}&alerts=${alerts ? 1 : 0}` });
      for (let i = 0; i < 100; i += 1) {
        if (await evalJs('window.__ready === true').catch(() => false)) break;
        await sleep(150);
      }
      assert.equal(await evalJs('window.__ready === true'), true, 'the fixture page drew');
      await sleep(500); // the film numbers count up for 300 ms
    };
    return { evalJs, open, close: async () => { await browser.close().catch(() => {}); server.close(); } };
  })();
  return booting;
}
test.after(async () => { if (booting) await (await booting).close(); });

const bottom = (sel) => `Math.round(document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect().bottom + scrollY)`;
const height = (sel) => `Math.round(document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect().height)`;
// a hard offset shadow: "<colour> 4px 4px 0px 0px" (x or y not 0, blur 0), on anything that is not a button (the primary button has its own press shadow)
const HARD_SHADOWS = `[...document.querySelectorAll('#view *')].filter((el) => !el.closest('.btn') && /(-?[\\d.]+)px (-?[\\d.]+)px 0px/.test(getComputedStyle(el).boxShadow) && !/ 0px 0px 0px/.test(getComputedStyle(el).boxShadow)).length`;

test('desktop 1440: one primary, one hard shadow, band <= 110 px, the lead card ends within 600 px', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  assert.equal(await evalJs('document.querySelectorAll("#view .btn-neo").length'), 1, 'one primary');
  assert.equal(await evalJs('document.querySelectorAll("#view .next").length'), 1, 'one lead card');
  assert.equal(await evalJs(HARD_SHADOWS), 1, 'one hard shadow: the lead card');
  assert.equal(await evalJs('document.querySelector("#pband").dataset.open'), 'false', 'the band is closed');
  const band = await evalJs(height('#pband'));
  assert.ok(band <= LIMIT.bandDesktop, `band is ${band} px at 1440 (limit ${LIMIT.bandDesktop})`);
  const hero = await evalJs(bottom('.next'));
  assert.ok(hero <= LIMIT.heroDesktop, `the lead card ends at ${hero} px at 1440 (limit ${LIMIT.heroDesktop}, v5 583)`);
});

test('phone 390: band <= 170 px, the lead card ends within 700 px of 844, the page <= 2,500 px, no sideways overflow', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 390 });
  const band = await evalJs(height('#pband'));
  assert.ok(band <= LIMIT.bandPhone, `band is ${band} px at 390 (limit ${LIMIT.bandPhone})`);
  const hero = await evalJs(bottom('.next'));
  assert.ok(hero <= LIMIT.heroPhone, `the lead card ends at ${hero} px at 390 (limit ${LIMIT.heroPhone}, v5 673)`);
  const page = await evalJs('document.documentElement.scrollHeight');
  assert.ok(page <= LIMIT.pagePhone, `the page is ${page} px tall at 390 (limit ${LIMIT.pagePhone}, v5 2,393)`);
  assert.equal(await evalJs('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), true, 'no sideways overflow');
  assert.equal(await evalJs('[...document.querySelectorAll(".tday-rows")].every((ul) => [...ul.children].filter((li) => li.getBoundingClientRect().height > 0).length <= 3)'), true, 'lists show 3 rows on a phone');
  // the plan's description lines fold away on a phone, but each shown step keeps its Open link (an action, not decoration)
  assert.equal(await evalJs('[...document.querySelectorAll(".tday-plan")].filter((li) => li.getBoundingClientRect().height > 0).every((li) => { const a = li.querySelector("a[href]"); return a && a.getBoundingClientRect().height > 0; })'), true, 'every shown plan step keeps its Open link on a phone');
  assert.equal(await evalJs('[...document.querySelectorAll(".tday-plan p.small")].every((p) => p.getBoundingClientRect().height === 0)'), true, 'plan description lines stay folded on a phone');
});

test('the 6 failed uploads and the paused worker are both listed, and the page never says all clear', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  assert.equal(await evalJs('document.querySelectorAll("#pband .pitem").length'), 2);
  const text = await evalJs('document.getElementById("view").textContent');
  assert.match(text, /6 uploads failed/);
  assert.match(text, /Background work is paused/);
  assert.doesNotMatch(text, /All clear|All checks passed/);
});

test('the strip adds up to the total and its caption is the number of videos that need you', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  assert.equal(await evalJs('[...document.querySelectorAll("[data-pn]")].reduce((s, el) => s + Number(el.textContent), 0)'), 66);
  const caption = await evalJs('document.querySelector(".film-cap .mono:last-child").textContent');
  const day = await evalJs('document.querySelector(".page-sub").textContent');
  const n = Number(/(\d+) need you/.exec(caption)[1]);
  assert.ok(day.includes(`${n} videos need you`), `day line "${day}" says ${n}`);
});

test('a quiet day has no problems band, one h1, and every control has a name', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ alerts: false, width: 1440 });
  assert.equal(await evalJs('document.getElementById("pband")'), null);
  assert.equal(await evalJs('[...document.querySelectorAll("#view a, #view button")].filter((el) => !(el.getAttribute("aria-label") || el.textContent.trim())).length'), 0, 'no unnamed control');
  assert.equal(await evalJs('document.querySelectorAll("#view h1").length'), 1);
});
