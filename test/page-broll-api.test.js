// Page B-roll API on a real app process. A captured page is put straight into the app's database
// (no browser runs here): it is read back with its words, used as a scene's clip only with lines
// that are on it, and previewed as three frames. The capture route turns away bad addresses and
// unknown sources before any browser starts.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';
import { openDatabase } from '../src/db/database.js';
import { getSettings } from '../src/core/settings.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { splitFrameOf } from '../src/media/render.js';
import { withCardStyle } from '../src/media/card-style.js';
import { withEditSettings } from '../src/media/edit-settings.js';
import { ffmpegVersion } from '../src/media/ffmpeg.js';
import { newId, nowIso, sha256File } from '../src/core/util.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = 20000 + Math.floor(Math.random() * 400) * 2;
const base = `http://127.0.0.1:${port}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-page-api-'));
let child;
let token;
let cookie;
let db;
let item;
let sceneId;
let stillId;

// The page: white, with dark bars where its words are.
const WORDS = [
  ['Claude', 40, 60, 70, 24, 0], ['submitted', 120, 60, 110, 24, 0], ['a', 240, 60, 14, 24, 0], ['fake', 264, 60, 50, 24, 0], ['tip', 324, 60, 36, 24, 0],
  ['The', 40, 120, 40, 22, 1], ['tip', 90, 120, 36, 22, 1], ['was', 136, 120, 44, 22, 1], ['flagged', 190, 120, 80, 22, 1], ['as', 280, 120, 24, 22, 1], ['spam.', 314, 120, 60, 22, 1],
];
const META = {
  url: 'https://example.com/news/claude-tip', finalUrl: 'https://www.example.com/news/claude-tip', title: 'Claude submitted a fake tip', capturedAt: '2026-10-15T08:00:00.000Z',
  css: { w: 450, h: 300 }, scale: 2, y0: 0, docHeight: 1200, truncated: false, words: WORDS,
  blocks: [[30, 50, 380, 40], [30, 110, 380, 40]], images: [], fields: [], pii: [],
};

async function waitFor(fn, ms = 20000) {
  const end = Date.now() + ms;
  for (;;) {
    try {
      const r = await fn();
      if (r) return r;
    } catch {
      // not ready
    }
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 300));
  }
}

const get = (p) => fetch(`${base}${p}`, { headers: { Cookie: cookie } });
const post = (p, body) => fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': token, Cookie: cookie }, body: JSON.stringify(body ?? {}) });
const put = (p, body) => fetch(`${base}${p}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': token, Cookie: cookie }, body: JSON.stringify(body) });
const json = async (r) => ({ status: r.status, body: await r.json() });

async function pageStill() {
  const dir = path.join(dataDir, 'uploads', 'pages');
  fs.mkdirSync(dir, { recursive: true });
  const bars = WORDS.map(([, x, y, w, h]) => `<rect x="${x * 2}" y="${(y + 5) * 2}" width="${w * 2}" height="${(h - 10) * 2}" fill="#111"/>`).join('');
  const id = newId('ast');
  const file = path.join(dir, `${id}.png`);
  fs.writeFileSync(file, new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><rect width="900" height="600" fill="#fff"/>${bars}</svg>`).render().asPng());
  db.run(`INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution, usage_rights, rights_note, platforms_allowed_json, voice_consent, illustrative, privacy_checked, content_id, created_at, meta_json)
          VALUES (?, 'page_still', ?, 'example.com (2026-10-15).png', ?, 'web_capture', '', 'Example — https://www.example.com/news/claude-tip', 'quoted', 'Screenshot of a public web page', '["youtube","instagram","facebook"]', 0, 0, 0, ?, ?, ?)`,
  id, file, await sha256File(file), item.id, nowIso(), JSON.stringify(META));
  return id;
}

// PNG width and height (IHDR).
const pngSize = (buf) => [buf.readUInt32BE(16), buf.readUInt32BE(20)];

test.before(async () => {
  child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], { cwd: root, env: { ...process.env, ASM_PORT: String(port), ASM_SHARE_PORT: String(port + 1), ASM_DATA_DIR: dataDir }, stdio: 'ignore' });
  await waitFor(async () => (await fetch(`${base}/api/health`)).ok);
  cookie = `asm_session=${fs.readFileSync(path.join(dataDir, 'session.key'), 'utf8').trim()}`;
  token = (await (await get('/')).text()).match(/name="csrf-token" content="([^"]+)"/)[1];
  // His own recording is the voice: a saved clip waits for it instead of starting a render.
  assert.equal((await put('/api/settings', { production: { voice: { provider: 'upload' } } })).status, 200);
  // The app's own database, opened beside it (WAL): a script and a captured page, as a capture leaves them.
  db = openDatabase(path.join(dataDir, 'app.db'));
  item = createContentItem(db, { title: 'Tip', series: 'ai-in-30', pillar: 'news' });
  const pkg = packageFromIdea(getIdea('token-basics'), getSettings(db));
  addVersion(db, item.id, pkg, { createdBy: 'template' });
  sceneId = pkg.scenes[1].id;
  stillId = await pageStill();
});

test.after(async () => {
  try {
    db?.raw.close();
    await post('/api/ops/shutdown');
    await new Promise((r) => setTimeout(r, 1500));
  } finally {
    if (child.exitCode === null) {
      child.kill();
      await new Promise((r) => child.once('exit', r));
    }
    try {
      fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      // Windows can hold the SQLite file briefly; the OS temp cleaner removes it later.
    }
  }
});

test('GET /api/assets/:id/page: the words, their boxes and what is hidden; other files are not pages', async () => {
  const { status, body } = await json(await get(`/api/assets/${stillId}/page`));
  assert.equal(status, 200);
  const d = body.data;
  assert.equal(d.words.length, WORDS.length);
  assert.deepEqual(d.words[0], WORDS[0]);
  assert.deepEqual(d.css, { w: 450, h: 300 });
  assert.equal(d.scale, 2);
  assert.deepEqual(d.page, { title: META.title, url: META.finalUrl, capturedAt: META.capturedAt, words: WORDS.length, truncated: false, hidden: { pii: 0, photos: 0, filledFields: 0 } });
  assert.deepEqual(d.blurred, { pii: [], images: [], fields: [] });
  assert.deepEqual([d.fields, d.buttons], [[], []], 'form fields and buttons (none on this page) for a re-creation');
  assert.match(d.asset.url, /^\/files\/uploads\/pages\/ast_[^/]+\.png$/);
  const img = await get(d.asset.url);
  assert.equal(img.status, 200);
  assert.deepEqual(pngSize(Buffer.from(await img.arrayBuffer())), [900, 600]);

  const stock = newId('ast');
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, created_at) VALUES (?, 'stock_video', 'x.mp4', 'x.mp4', 'h', 'pexels', 'licensed', ?)", stock, nowIso());
  assert.equal((await get(`/api/assets/${stock}/page`)).status, 404);
  assert.equal((await get('/api/assets/ast_nope/page')).status, 404);
});

test('POST clips/page: lines not on the page are named; a good one is saved as a full-screen cutaway', async () => {
  const clip = (extra) => post(`/api/content/${item.id}/clips/page`, { sceneId, assetId: stillId, ...extra });
  const missing = await json(await clip({ page: { marks: [{ text: 'The tip was flagged' }, { text: 'not on that page' }] } }));
  assert.equal(missing.status, 422);
  assert.match(missing.body.error.message, /not on the page: "not on that page"/);
  assert.doesNotMatch(missing.body.error.message, /"The tip was flagged"/, 'only the missing line is named');
  assert.equal((await clip({ page: {} })).status, 422, 'nothing to highlight');
  assert.equal((await clip({ page: { marks: [{ text: 'The tip' }] }, show: 'sideways' })).status, 422);
  assert.equal((await post(`/api/content/${item.id}/clips/page`, { sceneId: 'scn_nope', assetId: stillId, page: { marks: [{ text: 'The tip' }] } })).status, 404);

  const saved = await json(await clip({ page: { marks: [{ text: 'the TIP was “flagged” as spam' }], stamps: [{ text: 'Spam folder', kind: 'ok' }] }, show: 'full' }));
  assert.equal(saved.status, 200, JSON.stringify(saved.body.error));
  assert.match(saved.body.data.waitingFor, /recording/, 'held for his recording, no render started');
  const studio = (await json(await get(`/api/content/${item.id}/presenter`))).body.data;
  const scene = studio.scenes.find((s) => s.id === sceneId);
  assert.equal(scene.clip, 'page');
  assert.equal(scene.clipAsset.id, stillId);
  assert.deepEqual(scene.page.marks, [{ text: 'the TIP was “flagged” as spam' }]);
  assert.deepEqual([scene.layout, scene.shot], ['face', 'cutaway']);
  assert.ok(studio.files.pages.some((a) => a.id === stillId), 'the capture is offered again in the picker');
  assert.ok(Array.isArray(studio.sources));
});

test('POST clips/page/preview: three full-size frames as it will play; lines not found are listed; old previews go', { skip: !ffmpegVersion() }, async () => {
  const preview = (page, extra = {}) => post(`/api/content/${item.id}/clips/page/preview`, { sceneId, assetId: stillId, page, ...extra });
  const first = await json(await preview({ marks: [{ text: 'The tip was flagged as spam' }, { text: 'not on this page' }] }));
  assert.equal(first.status, 200, JSON.stringify(first.body.error));
  const d = first.body.data;
  assert.equal(d.frames.length, 3);
  assert.deepEqual(d.missing, ['not on this page']);
  assert.equal(d.layout, 'full screen', 'no presenter: the page fills the screen');
  assert.ok(d.seconds >= 3 && d.seconds <= 20);
  for (const url of d.frames) {
    assert.match(url, new RegExp(`^/files/media/previews/${item.id}/page_`));
    const r = await get(url);
    assert.equal(r.status, 200);
    assert.deepEqual(pngSize(Buffer.from(await r.arrayBuffer())), [1080, 1920]);
  }
  const second = await json(await preview({ marks: [{ text: 'Claude submitted a fake tip' }] }));
  assert.equal(second.status, 200);
  assert.deepEqual(second.body.data.missing, []);
  assert.equal((await get(first.body.data.frames[0])).status, 404, 'the older preview of this video is removed');
  assert.equal((await get(second.body.data.frames[0])).status, 200);

  assert.equal((await preview({ marks: [{ text: 'The tip' }] }, { assetId: 'ast_nope' })).status, 404);
  assert.equal((await preview({ marks: [{ text: 'The tip' }] }, { sceneId: 'scn_nope' })).status, 404);
  assert.equal((await preview({ marks: Array.from({ length: 5 }, () => ({ text: 'The tip' })) })).status, 422, 'at most 4 highlights');
});

test('POST pages/capture: bad addresses, local addresses and unknown sources are turned away before any browser starts', async () => {
  const capture = (body, id = item.id) => post(`/api/content/${id}/pages/capture`, body);
  for (const url of ['file:///C:/Windows/win.ini', 'javascript:alert(1)', 'example.com/news', '']) {
    const r = await json(await capture({ url }));
    assert.equal(r.status, 422, url);
    assert.match(r.body.error.message, /full web address/);
  }
  const unknown = await json(await capture({ sourceId: 'src_nope' }));
  assert.equal(unknown.status, 422);
  assert.match(unknown.body.error.message, /not in this script/);
  const local = await json(await capture({ url: 'http://127.0.0.1/admin' }));
  assert.equal(local.body.error.code, 'blocked_address');
  const otherPort = await json(await capture({ url: 'https://example.com:8443/' }));
  assert.equal(otherPort.body.error.code, 'blocked_port');
  const noScript = createContentItem(db, { title: 'Empty', series: 'ai-in-30', pillar: 'news' });
  assert.equal((await capture({ url: 'https://example.com/' }, noScript.id)).status, 409);
  const pages = db.all("SELECT id FROM assets WHERE kind = 'page_still'");
  assert.deepEqual(pages.map((p) => p.id), [stillId], 'nothing was captured');
});

test('motion cards over the API: a preview of three frames, then saved on the point; a bad card is refused', { skip: !ffmpegVersion() }, async () => {
  const motion = { type: 'timeline', events: [{ date: '18 July', what: 'Tip gayi' }, { date: '7 Oct', what: 'Police ko bataya' }], gap: { from: 0, to: 1, text: '~2 mahine' } };
  const preview = await json(await post(`/api/content/${item.id}/clips/motion/preview`, { sceneId, motion, show: 'half' }));
  assert.equal(preview.status, 200, JSON.stringify(preview.body.error));
  assert.equal(preview.body.data.frames.length, 3);
  assert.deepEqual(preview.body.data.notes, []);
  for (const url of preview.body.data.frames) assert.match(url, new RegExp(`^/files/media/previews/${item.id}/motion_`));
  const bad = await json(await post(`/api/content/${item.id}/clips/motion/preview`, { sceneId, motion: { type: 'timeline', events: [{ date: 'x', what: 'y' }] } }));
  assert.equal(bad.status, 422);
  assert.equal((await post(`/api/content/${item.id}/clips/motion`, { sceneId, motion: { type: 'nope' } })).status, 422);
  const saved = await json(await post(`/api/content/${item.id}/clips/motion`, { sceneId, motion, show: 'full' }));
  assert.equal(saved.status, 200, JSON.stringify(saved.body.error));
  const studio = (await json(await get(`/api/content/${item.id}/presenter`))).body.data;
  const scene = studio.scenes.find((s) => s.id === sceneId);
  assert.equal(scene.clip, 'motion');
  assert.equal(scene.motion.gap.text, '~2 mahine');
  assert.deepEqual([scene.layout, scene.shot], ['face', 'cutaway']);
});

test('the preview of a card in a split point has the seam of the finished video, also with captions he made bigger', { skip: !ffmpegVersion() }, async () => {
  const idea = getIdea('counter-arguments');
  const mine = createContentItem(db, { title: 'Seam', series: idea.series, pillar: idea.pillar });
  const him = newId('ast');
  db.run("INSERT INTO assets (id, kind, path, original_name, origin, usage_rights, meta_json, created_at) VALUES (?, 'presenter_video', 'made-up.mp4', 'made-up.mp4', 'user_upload', 'owned', ?, ?)",
    him, JSON.stringify({ head: { headTop: 0.25, faceY: 0.44, neck: 0.64 } }), nowIso());
  const settings = getSettings(db);
  const pkg = { ...packageFromIdea(idea, settings), editSettings: { captions: { fontSize: 100 } } };
  addVersion(db, mine.id, { ...pkg, presenter: { ...pkg.presenter, mode: 'camera', assetId: him, layout: 'split', splitOrder: 'clipTop' } }, { createdBy: 'test' });
  const now = JSON.parse(db.get('SELECT package_json FROM content_versions WHERE content_id = ?', mine.id).package_json);
  const r = await json(await post(`/api/content/${mine.id}/clips/motion/preview`, { sceneId: now.scenes[1].id, motion: { type: 'big', value: '18 July' }, show: 'half' }));
  assert.equal(r.status, 200, JSON.stringify(r.body.error));
  const png = fs.readFileSync(path.join(dataDir, r.body.data.frames[0].replace(/^\/files\//, '').replace(/\?.*$/, '')));
  const film = splitFrameOf(db, withEditSettings(withCardStyle(settings, now), now), now).clipH;
  assert.notEqual(film, splitFrameOf(db, settings, now).clipH, 'bigger captions move the seam');
  assert.equal(png.readUInt32BE(20), film);
  assert.equal((await json(await get(`/api/content/${mine.id}/presenter`))).body.data.his.seam, film, 'and the drawing of "How it looks" is told of it');
});
