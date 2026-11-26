import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createDocument } from './v2-fake-dom.mjs';
import { freshDb, settingsFor } from './helpers.js';
import { createContentItem, addVersion, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { createRouter, ok, fail, serveFile, send } from '../src/web/http.js';
import { registerEditor } from '../src/web/api-editor.js';
import { registerEditorResources } from '../src/web/api-editor-resources.js';
import { registerMoves } from '../src/web/api-moves.js';
import { paths } from '../src/config.js';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';

globalThis.document = createDocument();
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { forArea } = await import('../public/v2/features/bridges/bridges.route.js');
const videosBridge = await import('../public/v2/features/bridges/videos.bridge.js');

test('videos tools bridge exposes quick deep links and forwards params.tab when present', async () => {
  const doc = createDocument();
  const pageEl = doc.createElement('div');
  doc.body.append(pageEl);
  const calls = [];
  const deps = {
    paint: (el, m) => { el.markup = String(m); },
    mount: (host, arg) => { calls.push(arg); return { destroy() {} }; },
  };
  const h = await forArea('videos').render(pageEl, ['v_42', 'tools'], { tab: 'fullai' }, deps);
  const topMarkup = pageEl.childNodes[0].markup;
  assert.match(topMarkup, /href="#\/videos\/v_42\/tools\?tab=fullai"/);
  assert.match(topMarkup, /href="#\/videos\/v_42\/tools\?tab=shots"/);
  assert.match(topMarkup, /href="#\/videos\/v_42\/tools\?tab=qc"/);
  assert.equal((topMarkup.match(/btn-primary/g) ?? []).length, 0);
  assert.deepEqual(calls[0], { view: 'detail', params: { id: 'v_42', tab: 'fullai' } });
  h.destroy();

  const forwarded = [];
  const bh = videosBridge.mountLegacy(doc.createElement('div'), { view: 'detail', params: { id: 'v_42', tab: 'shots' } }, {
    say: () => {},
    paint: () => {},
    load: async () => ({ render: async (el, rest, params) => { forwarded.push({ rest, params }); } }),
  });
  await bh.ready;
  assert.deepEqual(forwarded, [{ rest: ['v_42'], params: { tab: 'shots' } }]);
  bh.destroy();
});

test('community & publishing module graph is acyclic (no circular imports)', () => {
  const files = ['src/core/errors.js', 'src/community/classify.js', 'src/community/comments.js', 'src/community/keyword-dm.js', 'src/publishing/publisher.js'];
  const deps = new Map();
  for (const rel of files) {
    const abs = path.join(ROOT, rel);
    const src = fs.readFileSync(abs, 'utf8');
    const imports = [...src.matchAll(/import\s+[\s\S]*?\s+from\s+['"]([^'"]+)['"]/g)]
      .map((m) => m[1])
      .filter((s) => s.startsWith('.'))
      .map((s) => path.relative(ROOT, path.resolve(path.dirname(abs), s)).replace(/\\/g, '/'));
    deps.set(rel, imports);
  }
  const seen = new Set();
  const active = new Set();
  const dfs = (node) => {
    if (active.has(node)) throw new Error(`Circular dependency detected involving ${node}`);
    if (seen.has(node)) return;
    active.add(node);
    for (const next of deps.get(node) ?? []) {
      if (deps.has(next)) dfs(next);
    }
    active.delete(node);
    seen.add(node);
  };
  for (const f of files) dfs(f);
  assert.ok(seen.size === files.length);
});

test('editor workspace, captions cue seek, effects focus retention, and keyboard shortcuts in browser', { skip: !locateBrowser(), timeout: 120000 }, async (t) => {
  const db = freshDb('editor-ux-browser');
  const settings = settingsFor(db, { presenter: { layout: 'face', mode: 'camera' }, production: { voice: { provider: 'sapi' } } });
  const item = createContentItem(db, { title: 'UX Shortcuts & Effects Fixture', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = ['hook', 'context', 'explanation', 'takeaway', 'cta'].map((role, i) => ({ ...source.scenes[0], id: `p${i + 1}`, role, narration: `Point ${i + 1} explains clearly.`, claimIds: [], delivery: undefined, layout: 'face', visual: { type: 'title', headline: `Point ${i + 1}` } }));
  db.run("INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,content_id,created_at,meta_json) VALUES ('ast_face','presenter_video','face.mp4','face.mp4','hash','user_upload','owned',?,?,'{}')", item.id, new Date().toISOString());
  const version = addVersion(db, item.id, {
    ...source,
    scenes,
    claims: [],
    presenter: { mode: 'camera', assetId: 'ast_face', focusY: 0.4 },
    editSettings: { captions: { cues: [{ start: 1.5, end: 2.8, text: 'First cue' }] } },
  }, { createdBy: 'test' });
  const fixtureDir = path.join(paths.root, 'test', 'fixtures', 'moves');
  const router = createRouter();
  registerEditor(router, { db, getSettings: () => settings });
  registerEditorResources(router, { db });
  registerMoves(router, {
    db,
    getSettings: () => settings,
    libDir: path.join(paths.root, 'src', 'moves', 'lib'),
    sharedDir: path.join(paths.root, 'src', 'moves', 'shared'),
    resolveMove: async (id) => (id === 'fixture-chip' ? (await import(pathToFileURL(path.join(fixtureDir, 'fixture-chip.js')).href)).move : null),
  });
  db.exec(`CREATE TABLE IF NOT EXISTS move_timelines (
    id TEXT PRIMARY KEY,
    content_id TEXT NOT NULL REFERENCES content_items(id),
    version_id TEXT NOT NULL REFERENCES content_versions(id),
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved')),
    director TEXT,
    moves_json TEXT NOT NULL DEFAULT '[]',
    checks_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`);
  db.run(
    'INSERT INTO move_timelines (id, content_id, version_id, status, director, moves_json, checks_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    'mt_ux1', item.id, version.id, 'draft', 'baseline',
    JSON.stringify([{ uid: 'm1', move: 'fixture-chip', moveVersion: 1, anchor: { wordIdx: 0, phrase: 'Point', startTime: 0, duration: 2 }, params: { text: 'Initial', size: 48, color: 'blue' }, place: { zone: 'top', layer: 0 }, status: 'keep', rules: [] }]),
    '[]',
    new Date().toISOString(), new Date().toISOString(),
  );
  const detail = () => ({ item: db.get('SELECT * FROM content_items WHERE id=?', item.id), version: currentVersion(db, item.id), versions: db.all('SELECT * FROM content_versions WHERE content_id=? ORDER BY version_no DESC', item.id), render: null, urls: { video: '/v.mp4' } });
  router.get('/api/fixture', (req, res) => ok(res, { detail: detail(), settings }));
  router.get('/api/content/:id', (req, res) => ok(res, detail()));
  router.get('/api/content/:id/jobs', (req, res) => ok(res, []));
  router.get('/api/content/:id/preview', (req, res) => ok(res, { preview: null, job: null }));
  router.get('/api/content/:id/hooks', (req, res) => ok(res, []));

  const PAGE = '<!doctype html><html><head><meta name="csrf-token" content="fixture"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/css/app.css"><link rel="stylesheet" href="/css/editor.css"><link rel="stylesheet" href="/css/editor-workspace.css"></head><body><main id="view"></main><div id="toasts"></div><script type="module" src="/fixture.js"></script></body></html>';
  const FIXTURE = "import {api,state} from '/js/lib.js';import {mountWorkspace} from '/js/views/editor-workspace.js';const f=await api('GET','/api/fixture');state.settings=f.settings;window.__ws=await mountWorkspace(document.getElementById('view'),{id:f.detail.item.id,load:async()=>({d:(await api('GET','/api/fixture')).detail,jobs:[]})});window.editorReady=true;";

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname === '/moves/lib/fixture-chip.js') return serveFile(req, res, path.join(fixtureDir, 'fixture-chip.js'), fixtureDir);
      const match = router.match(req.method, url.pathname);
      if (match) return await match.handler(req, res, match.params, url);
      if (url.pathname === '/') return send(res, 200, PAGE, { 'content-type': 'text/html; charset=utf-8' });
      if (url.pathname === '/fixture.js') return send(res, 200, FIXTURE, { 'content-type': 'text/javascript; charset=utf-8' });
      const file = path.resolve(paths.public, `.${url.pathname}`);
      if (!file.startsWith(paths.public + path.sep)) return send(res, 404, 'not found');
      return serveFile(req, res, file, paths.public);
    } catch (err) { fail(res, err); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));
  const browser = await launchBrowser({ width: 1440, height: 1000 });
  t.after(() => browser.close());
  const { targetId } = await browser.cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await browser.cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const evalJs = async (expression) => {
    const r = await browser.cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
    if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text}: ${r.exceptionDetails.exception?.description}`);
    return r.result.value;
  };
  const wait = async (expr) => {
    for (let i = 0; i < 80; i++) { if (await evalJs(expr)) return; await new Promise((r) => setTimeout(r, 100)); }
    const info = await evalJs('document.querySelector(".alert.danger")?.textContent ?? document.body.innerText.slice(0, 300)');
    throw new Error(`Timed out waiting for: ${expr}\nPage: ${info}`);
  };

  await browser.cdp.send('Page.enable', {}, sessionId);
  await browser.cdp.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` }, sessionId);
  await wait('window.editorReady');

  // 1. Captions step: Play button jumps preview video clock & [ / ] keyboard seek steps cleanly
  await evalJs('document.querySelector("#ew-tab-captions").click()');
  await wait('Boolean(document.querySelector("[data-cue-seek=\\"0\\"]"))');
  const seekedTime = await evalJs(`(() => {
    const v = document.querySelector(".ew-preview video");
    let setTo = 0;
    Object.defineProperty(v, "readyState", { configurable: true, get: () => 2 });
    Object.defineProperty(v, "duration", { configurable: true, get: () => 30 });
    Object.defineProperty(v, "currentTime", { configurable: true, get: () => setTo, set: (x) => { setTo = x; } });
    document.querySelector("[data-cue-seek='0']").click();
    const afterCue = setTo;
    document.querySelector(".ew-panel").dispatchEvent(new KeyboardEvent("keydown", { key: "]", bubbles: true }));
    const afterStep = setTo;
    return { afterCue, afterStep };
  })()`);
  assert.ok(Math.abs(seekedTime.afterCue - 1.45) < 0.05, `expected cue seek near 1.45s, got ${seekedTime.afterCue}`);
  assert.ok(Math.abs(seekedTime.afterStep - 1.70) < 0.05, `expected ] shortcut step +0.25s to 1.70s, got ${seekedTime.afterStep}`);

  // 2. Effects step: typing into param input keeps DOM element + focus intact & Approve saves first
  await evalJs('document.querySelector("#ew-tab-effects").click()');
  await wait('Boolean(document.querySelector("[data-param-key=\\"text\\"]"))');
  const focusKept = await evalJs(`(() => {
    const inp = document.querySelector('[data-param-key="text"]');
    inp.focus();
    inp.value = 'Updated label';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    return document.activeElement === inp && !document.querySelector('.ew-effects-dirty').hidden;
  })()`);
  assert.equal(focusKept, true, 'input must retain focus across keystrokes without full DOM rebuild');
  await evalJs('document.querySelector("[data-effects-approve]").click()');
  await wait('document.querySelector(".ew-effects-status")?.textContent?.includes("Approved")');
  const savedMoves = JSON.parse(db.get("SELECT moves_json FROM move_timelines WHERE id='mt_ux1'").moves_json);
  assert.equal(savedMoves[0].params.text, 'Updated label', 'Approve auto-saves pending local edits before approving');
});
