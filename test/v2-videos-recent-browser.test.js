// v2 Videos fix (9 Nov) browser test: the Newest list with the real pictures, on a fixture of 72 videos (64 listed, 8 ideas). The page is
// the real route module, primitives and stylesheet; the app server is a fetch stub answering /api/* from the fixture, and the fixture
// server draws a small PNG for every /files/media/<id>/cover.png (one cover is missing on purpose: it must become the placeholder).
// Checks at 390, 1280 and 1440: newest first (an old video posted an hour ago is first), every row has its picture or the placeholder
// only when there is no file, sized boxes (no jump when a picture arrives), lazy loading, no sideways overflow, 44 px targets on the
// phone, J and K keep the rows (the pictures are not rebuilt), the search still speaks in the polite region, "Show them" on the phone.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-videos-recent-browser.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(root, 'public');
const skip = !locateBrowser() ? 'no browser installed' : false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const KEY = { j: ['j', 'KeyJ', 74, 'j'], k: ['k', 'KeyK', 75, 'k'] };

/** A real PNG (w x h, one colour), so the page decodes a picture like his covers. */
function png(w, h, [r, g, b]) {
  const line = w * 3 + 1;
  const raw = Buffer.alloc(line * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) raw.set([r, g, b], y * line + 1 + x * 3);
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const FIXTURE_HTML = '<!doctype html><html lang="en" data-look="reelpop" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="csrf-token" content="x"><link rel="stylesheet" href="/v2/css/fixture.css"></head><body><div class="app"><main id="view" data-kind="v2" tabindex="-1"></main></div><div id="announce-polite"></div><div id="alert-region"></div><script type="module" src="/fixture.js"></script></body></html>';

// 8 ideas, 20 to record, 10 in review, 6 ready, 3 scheduled, 24 live (2 with a failed Instagram upload), 1 OLD video posted an hour ago (c72).
// Pictures: every rendered video has /files/media/<id>/cover.png, except every fifth live one (no picture yet) and c70 (file missing).
// window.__expected is the newest-first order worked out HERE (not by the app): the newest of created, rendered and posted.
const FIXTURE_JS = `
const NOW = Date.now(); const HOUR = 3600000; const DAY = 86400000;
const iso = (ms) => new Date(ms).toISOString();
const items = []; const posts = []; let n = 0;
const add = (state, o = {}) => {
  n += 1; const id = 'c' + n; const created = NOW - o.age * DAY; const rendered = o.rendered === false ? null : created + HOUR;
  const cover = rendered && o.cover !== false ? (id === 'c70' ? '/files/media/missing/cover.png' : '/files/media/' + id + '/cover.png') : null;
  items.push({ id, title: 'Video number ' + n, state, created_at: iso(created), updated_at: iso(created + 2 * HOUR), current_version_id: 'v' + n, target_platforms_json: '["youtube","instagram"]', coverUrl: cover, renderedAt: rendered ? iso(rendered) : null, topic: o.topic ?? null });
  if (o.posted) posts.push({ id: 'p' + posts.length, content_id: id, platform: 'youtube', state: 'published', version_id: 'v' + n, published_at: iso(NOW - o.posted), updated_at: iso(NOW - o.posted) });
  if (o.failed) posts.push({ id: 'p' + posts.length, content_id: id, platform: 'instagram', state: 'failed', last_error: 'upload went wrong', version_id: 'v' + n, updated_at: iso(NOW - DAY) });
  if (o.at) posts.push({ id: 'p' + posts.length, content_id: id, platform: 'youtube', state: 'scheduled', version_id: 'v' + n, scheduled_at: iso(NOW + o.at), updated_at: iso(NOW - HOUR) });
};
for (let i = 0; i < 8; i += 1) add('idea', { age: 1 + i, rendered: false });
for (let i = 0; i < 20; i += 1) add('scripted', { age: 2 + i * 1.5, rendered: false, topic: i % 3 === 0 ? 'A topic line about video ' + (9 + i) : null });
for (let i = 0; i < 10; i += 1) add('review_required', { age: 3 + i * 2 });
for (let i = 0; i < 6; i += 1) add('approved', { age: 4 + i * 3 });
for (let i = 0; i < 3; i += 1) add('scheduled', { age: 5 + i, at: (i + 1) * DAY });
for (let i = 0; i < 24; i += 1) add('published', { age: 6 + i * 2, posted: (5 + i * 2) * DAY, cover: i % 5 !== 4, failed: i < 2 });
add('published', { age: 40, posted: HOUR, topic: 'Open source vs open weights' });
const t = (c) => Math.max(Date.parse(c.created_at), c.renderedAt ? Date.parse(c.renderedAt) : 0, ...posts.filter((p) => p.content_id === c.id && p.state === 'published').map((p) => Date.parse(p.published_at)));
window.__expected = items.filter((c) => c.state !== 'idea').map((c, i) => ({ id: c.id, t: t(c), i })).sort((a, b) => b.t - a.t || a.i - b.i).map((x) => x.id);
window.__covered = items.filter((c) => c.coverUrl && c.id !== 'c70').map((c) => c.id);
const answer = (data) => new Response(JSON.stringify({ ok: true, data }), { headers: { 'content-type': 'application/json' } });
window.fetch = async (url, opts = {}) => {
  const p = new URL(url, location.href).pathname;
  if (opts.method && opts.method !== 'GET') return answer({});
  if (p === '/api/overview') return answer({ alerts: [], worker: { running: true }, counts: {} });
  if (p === '/api/content') return answer(items);
  if (p === '/api/posts') return answer(posts);
  if (p.startsWith('/api/jobs')) return answer([]);
  const m = /^\\/api\\/content\\/([^/]+)$/.exec(p);
  if (!m) return answer({});
  const item = items.find((c) => c.id === m[1]);
  return answer({ item: { ...item, language: 'en' }, version: { id: item.current_version_id, version_no: 1, created_by: 'ai', package: { language: 'en', scenes: [] } }, render: null, qc: null, urls: {}, next: { action: 'none', text: 'Next.' }, qcOverridable: [], costs: 0, posts: [] });
};
const query = new URLSearchParams(location.search);
location.hash = query.get('hash') || '#/videos';
const { render } = await import('/v2/features/videos/videos.route.js');
const { parseHash } = await import('/v2/core/route-parse.js');
const { getAppData } = await import('/v2/core/store.js');
const { state: shell } = await import('/v2/core/dom.js');
shell.settings = { publishing: { timezone: 'Asia/Kolkata', postTimes: { youtube: '18:30' } } };
const here = parseHash(location.hash);
window.__page = render(document.getElementById('view'), here.rest, here.params);
await getAppData().load();
window.__snap = getAppData().store.get().snapshot;
window.__ready = true;
`;

function startFixtureServer() {
  const v2css = fs.readFileSync(path.join(PUBLIC, 'v2', 'css', 'v2.css'), 'utf8');
  const wanted = [['components/primitives.css', 'components'], ['components/widgets.css', 'components'], ['features/videos.css', 'features']];
  const cssText = wanted.reduce((css, [file, layer]) => (css.includes(file) ? css : css.replace(/(@layer [^;]+;)/, `$1\n@import url('./${file}') layer(${layer});`)), v2css);
  const generated = { '/fixture.html': ['text/html', FIXTURE_HTML], '/fixture.js': ['text/javascript', FIXTURE_JS], '/v2/css/fixture.css': ['text/css', cssText] };
  const covers = new Map();
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const gen = generated[url.pathname];
    if (gen) { res.writeHead(200, { 'content-type': gen[0] }); res.end(gen[1]); return; }
    const cover = /^\/files\/media\/(c\d+)\/cover\.png$/.exec(url.pathname);
    if (cover) {
      const n = Number(cover[1].slice(1));
      if (!covers.has(n)) covers.set(n, png(54, 96, [(n * 53) % 256, (n * 97) % 256, (n * 151) % 256]));
      res.writeHead(200, { 'content-type': 'image/png' }); res.end(covers.get(n)); return;
    }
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
    const errors = [];
    cdp.on('Runtime.exceptionThrown', (p, sid) => { if (sid === sessionId) errors.push(String(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text)); });
    const evalJs = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text}: ${r.exceptionDetails.exception?.description ?? ''}`);
      return r.result.value;
    };
    const press = async (name) => {
      const [key, code, vk, text] = KEY[name];
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, text });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk });
      await sleep(300);
    };
    const open = async ({ hash = '#/videos', width = 1440 }) => {
      await send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 600 });
      await send('Page.navigate', { url: `${base}/fixture.html?n=${Math.random()}&hash=${encodeURIComponent(hash)}` });
      for (let i = 0; i < 100 && !(await evalJs('window.__ready === true').catch(() => false)); i += 1) await sleep(150);
      for (let i = 0; i < 60 && !(await evalJs('document.querySelector("#vlist")?.getAttribute("aria-busy") === "false"').catch(() => false)); i += 1) await sleep(150);
      await sleep(400);
    };
    /** Scrolls through the page so every lazy picture near the screen asks for its file, then waits until all have settled. */
    const loadAll = async () => {
      await evalJs('(async () => { for (let y = 0; y <= document.documentElement.scrollHeight; y += 400) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); } window.scrollTo(0, 0); })()');
      for (let i = 0; i < 40 && !(await evalJs('[...document.querySelectorAll("#vlist img")].every((i) => i.complete)')); i += 1) await sleep(100);
      await sleep(200);
    };
    return { evalJs, open, press, loadAll, errors, close: async () => { await browser.close().catch(() => {}); server.close(); } };
  })();
  return booting;
}
test.after(async () => { if (booting) await (await booting).close(); });

const ROWS = '[...document.querySelectorAll("#vlist [data-jk]")]';
const facts = `${ROWS}.map((r) => { const img = r.querySelector(".vthumb img"); const box = r.querySelector(".vthumb").getBoundingClientRect(); return { id: r.dataset.jk, img: img ? (img.complete && img.naturalWidth > 0 ? "loaded" : "not-loaded") : null, none: r.querySelector(".vthumb").classList.contains("vthumb-none"), lazy: img?.loading ?? null, wh: img ? [img.getAttribute("width"), img.getAttribute("height")] : null, alt: img?.alt ?? null, title: r.querySelector(".row-t").textContent, ratio: box.height / box.width, h: Math.round(r.getBoundingClientRect().height) }; })`;

for (const width of [390, 1280, 1440]) {
  test(`${width} px: newest first, every row shows its picture (or the placeholder only without a file), sized boxes, no sideways overflow`, { skip }, async () => {
    const { evalJs, open, loadAll, errors } = await boot();
    await open({ width });
    await loadAll();
    const rows = await evalJs(facts);
    const expected = await evalJs('window.__expected');
    const covered = new Set(await evalJs('window.__covered'));
    assert.equal(rows.length, width < 600 ? 15 : 40, 'the phone shows the 15 newest, a wide screen 40');
    assert.deepEqual(rows.map((r) => r.id), expected.slice(0, rows.length), 'newest first: the order worked out from created, rendered and posted');
    assert.equal(rows[0].id, 'c72', 'the old video posted an hour ago is first');
    for (const r of rows) {
      if (covered.has(r.id)) {
        assert.equal(r.img, 'loaded', `${r.id}: its picture loaded`);
        assert.equal(r.none, false);
        assert.equal(r.lazy, 'lazy');
        assert.deepEqual(r.wh, ['54', '96'], 'width and height are set: the box does not jump when the file arrives');
        assert.equal(r.alt, r.title);
      } else {
        assert.equal(r.img, null, `${r.id} has no picture file: the placeholder`);
        assert.equal(r.none, true);
      }
      assert.ok(Math.abs(r.ratio - 16 / 9) < 0.08, `${r.id}: the picture box is 9:16 (${r.ratio.toFixed(2)})`);
      if (width < 600) assert.ok(r.h >= 44, `${r.id}: a row is a 44 px target (${r.h})`);
    }
    if (rows.some((r) => r.id === 'c70')) assert.equal(rows.find((r) => r.id === 'c70').none, true, 'a missing file became the placeholder, not a broken picture');
    assert.equal(await evalJs('document.documentElement.scrollWidth <= window.innerWidth'), true, 'no sideways overflow');
    assert.deepEqual(errors, []);
  });
}

test('390 px: the chips are 44 px targets and say the core numbers; the list stays under 2,000 px; "Show them" opens the older ones and moves the focus to the first of them', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 390 });
  const chips = await evalJs('[...document.querySelectorAll("#vfilter .vchip")].map((c) => ({ t: c.textContent.replace(/\\s+/g, " ").trim(), h: Math.round(c.getBoundingClientRect().height), cur: c.getAttribute("aria-current") }))');
  const snap = await evalJs('({ listed: window.__snap.listed, needs: window.__snap.needsYou, live: window.__snap.live, scheduled: window.__snap.counts.scheduled })');
  assert.deepEqual(chips.map((c) => c.t), [`All ${snap.listed}`, `Needs you ${snap.needs}`, `Scheduled ${snap.scheduled}`, `Live ${snap.live}`]);
  assert.deepEqual([snap.listed, snap.needs, snap.live, snap.scheduled], [64, 38, 25, 3]);
  for (const c of chips) assert.ok(c.h >= 44, `${c.t} is ${c.h} px tall`);
  assert.equal(chips[0].cur, 'true');
  const height = await evalJs('Math.round(document.getElementById("view").getBoundingClientRect().height)');
  assert.ok(height <= 2000, `the list is ${height} px at 390`);
  assert.equal(await evalJs('document.querySelector("#vlist .more-row span").textContent'), '49 older videos');
  await evalJs('document.querySelector("#vlist [data-action=\\"all-recent\\"]").click()');
  await sleep(300);
  assert.equal(await evalJs(`${ROWS}.length`), 64);
  assert.equal(await evalJs('document.activeElement.dataset.jk'), await evalJs('window.__expected[15]'), 'focus is on the first row that was hidden');
});

test('1440 px: the newest video is chosen; J and K move the choice without rebuilding the rows (the pictures stay); the search still speaks politely', { skip }, async () => {
  const { evalJs, open, press } = await boot();
  await open({ width: 1440 });
  const expected = await evalJs('window.__expected');
  assert.equal(await evalJs('document.querySelector("#vlist [aria-current=\\"true\\"]").dataset.jk'), expected[0]);
  assert.equal(await evalJs('document.querySelectorAll("#view [aria-current=\\"true\\"]").length'), 2, 'the chosen row and the All chip: nothing else');
  await evalJs('document.querySelectorAll("#vlist img").forEach((i, n) => { i.dataset.mark = String(n); }); document.activeElement.blur()');
  await press('j');
  await press('j');
  assert.equal(await evalJs('document.querySelector("#vlist [aria-current=\\"true\\"]").dataset.jk'), expected[2]);
  assert.equal(await evalJs('location.hash'), `#/videos/${expected[2]}`);
  assert.equal(await evalJs('[...document.querySelectorAll("#vlist img")].every((i) => i.dataset.mark !== undefined)'), true, 'the same picture elements: the rows were not rebuilt');
  await press('k');
  assert.equal(await evalJs('document.querySelector("#vlist [aria-current=\\"true\\"]").dataset.jk'), expected[1]);
  await evalJs('(() => { const i = document.getElementById("vsearch"); i.value = "topic line"; i.dispatchEvent(new Event("input", { bubbles: true })); })()');
  await sleep(600);
  assert.equal(await evalJs('document.getElementById("announce-polite").textContent'), '7 videos found', 'the topic is searched too');
});

test('1280 px: a video with no file to play shows its cover in the video page, the drawn poster only when it has no cover', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ hash: '#/videos/c72', width: 1280 });
  for (let i = 0; i < 40 && !(await evalJs('Boolean(document.querySelector("#vdetail .vd-title"))')); i += 1) await sleep(100);
  await sleep(400);
  assert.equal(await evalJs('(() => { const i = document.querySelector("#vdetail .vd-cover img"); return i && i.complete && i.naturalWidth > 0; })()'), true);
  assert.equal(await evalJs('document.querySelector("#vdetail .poster")'), null);
  await open({ hash: '#/videos/c9', width: 1280 });
  for (let i = 0; i < 40 && !(await evalJs('Boolean(document.querySelector("#vdetail .vd-title"))')); i += 1) await sleep(100);
  assert.equal(await evalJs('Boolean(document.querySelector("#vdetail .vd-draft .poster"))'), true, 'no cover yet: the drawn poster');
});
