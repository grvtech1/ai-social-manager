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

test('editor workspace, captions cue seek, effects focus retention, and no Ctrl+S apply shortcut in browser', { skip: !locateBrowser(), timeout: 120000 }, async (t) => {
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

  // The classic page (public/index.html) always holds the closed "More" menu: a modal dialog that is hidden.
  const MORE_MENU = '<div id="more-menu" class="more-menu" role="dialog" aria-label="More pages" aria-modal="true" hidden></div>';
  const PAGE = `<!doctype html><html><head><meta name="csrf-token" content="fixture"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/css/app.css"><link rel="stylesheet" href="/css/editor.css"><link rel="stylesheet" href="/css/editor-workspace.css"></head><body><main id="view"></main>${MORE_MENU}<div id="toasts"></div><script type="module" src="/fixture.js"></script></body></html>`;
  const FIXTURE = "import {api,state} from '/js/lib.js';import {mountWorkspace} from '/js/views/editor-workspace.js';const f=await api('GET','/api/fixture');state.settings=f.settings;window.mountWs=async()=>{const latest=await api('GET','/api/fixture');window.__ws?.destroy?.();window.__ws=await mountWorkspace(document.getElementById('view'),{id:latest.detail.item.id,load:async()=>({d:(await api('GET','/api/fixture')).detail,jobs:[]})});};await window.mountWs();window.editorReady=true;";

  let applyCalls = 0;
  const movePosts = [];
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (req.method === 'POST' && url.pathname.endsWith('/editor/apply')) applyCalls++;
      if (req.method === 'POST' && /\/moves\/(save|approve)$/.test(url.pathname)) movePosts.push(url.pathname.split('/').pop());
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
    const info = await evalJs('(window.__studioErr || "") + " | " + (document.querySelector(".alert.danger")?.textContent ?? document.body.innerText.slice(0, 300))');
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

  // 1b. Only a dialog that is really open blocks the shortcuts
  const dialogCases = await evalJs(`(() => {
    const v = document.querySelector(".ew-preview video");
    const moved = () => {
      const before = v.currentTime;
      document.querySelector(".ew-panel").dispatchEvent(new KeyboardEvent("keydown", { key: "]", bubbles: true }));
      return v.currentTime !== before;
    };
    const menu = document.getElementById("more-menu");
    menu.hidden = false;
    const menuOpen = moved();
    menu.hidden = true;
    const menuClosedAgain = moved();
    const native = document.body.appendChild(document.createElement("dialog"));
    const nativeClosed = moved();
    native.showModal();
    const nativeOpen = moved();
    native.close();
    native.remove();
    const wrap = document.body.appendChild(document.createElement("div"));
    wrap.innerHTML = '<div role="dialog" aria-modal="true">Sheet</div>';
    const sheetOpen = moved();
    wrap.hidden = true;
    const sheetInHiddenParent = moved();
    wrap.remove();
    return { menuOpen, menuClosedAgain, nativeClosed, nativeOpen, sheetOpen, sheetInHiddenParent };
  })()`);
  assert.deepEqual(dialogCases, { menuOpen: false, menuClosedAgain: true, nativeClosed: true, nativeOpen: false, sheetOpen: false, sheetInHiddenParent: true });

  // 1c. With Shift the bracket keys type "{" and "}": the physical key (e.code) still steps, by 1 s
  const bracketSteps = await evalJs(`(() => {
    const v = document.querySelector(".ew-preview video");
    const step = (init) => {
      v.currentTime = 10;
      document.querySelector(".ew-panel").dispatchEvent(new KeyboardEvent("keydown", { ...init, bubbles: true }));
      return v.currentTime - 10;
    };
    return {
      shiftBack: step({ key: "{", code: "BracketLeft", shiftKey: true }),
      shiftForward: step({ key: "}", code: "BracketRight", shiftKey: true }),
      back: step({ key: "[", code: "BracketLeft" }),
      forward: step({ key: "]", code: "BracketRight" }),
      otherLayout: step({ key: "\\u00fc", code: "BracketLeft" }),
      characterOnly: step({ key: "[" }),
      otherKey: step({ key: "a", code: "KeyA" }),
    };
  })()`);
  assert.deepEqual(bracketSteps, { shiftBack: -1, shiftForward: 1, back: -0.25, forward: 0.25, otherLayout: -0.25, characterOnly: -0.25, otherKey: 0 });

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

  // 2b. Approve with every move dropped saves nothing (the server would strip them all, then refuse) and says why
  const storedTimeline = () => db.get("SELECT moves_json, status FROM move_timelines WHERE id='mt_ux1'");
  const approveWithNothingKept = async () => {
    const stored = storedTimeline();
    const sent = movePosts.length;
    await evalJs('document.querySelector("[data-effects-approve]").click()');
    await wait('Boolean(document.querySelector(".ew-effects .alert.danger"))');
    assert.deepEqual(movePosts.slice(sent), [], 'neither save nor approve may be sent');
    assert.deepEqual(storedTimeline(), stored, 'the stored moves stay as they were');
    assert.equal(await evalJs('document.querySelector(".ew-effects .alert.danger").textContent'), 'Keep at least one move before approving. Nothing was saved.');
  };
  await evalJs('document.querySelector("[data-toggle-keep]").click()');
  await wait('Boolean(document.querySelector(".ew-move-row.drop"))');
  await approveWithNothingKept();
  assert.equal(await evalJs('document.querySelectorAll(".ew-move-row.drop").length'), 1, 'the dropped move is still on screen');
  assert.equal(await evalJs('document.querySelector("[data-effects-approve]").disabled'), false, 'the step is not left busy');
  db.run("UPDATE move_timelines SET moves_json='[]', status='draft' WHERE id='mt_ux1'");
  await evalJs('window.mountWs()');
  await wait('Boolean(document.querySelector(".ew-effects-empty"))');
  await approveWithNothingKept();

  // 3. Ctrl+S / Cmd+S must NEVER invoke Apply, create a version, or confirm dropping a schedule
  const keysText = await evalJs('document.querySelector(".ew-keys")?.textContent ?? ""');
  assert.doesNotMatch(keysText, /Ctrl\+S/i, 'footer shortcut hint must not advertise Ctrl+S');
  await evalJs('document.querySelector("#ew-tab-captions").click()');
  await wait('Boolean(document.querySelector("[data-cue-t=\\"0\\"]"))');
  await evalJs(`(() => {
    document.querySelector('[data-cue-t="0"]').value = 'Dirty caption edit';
    document.querySelector('[data-cue-save="0"]').click();
  })()`);
  await wait('document.querySelector("[data-ew-apply]")?.disabled === false');
  await evalJs(`(() => {
    const target = document.querySelector('.ew-panel');
    for (const ev of [
      { key: 's', ctrlKey: true },
      { key: 'S', ctrlKey: true },
      { key: 's', metaKey: true },
      { key: 's', ctrlKey: true, repeat: true },
    ]) target.dispatchEvent(new KeyboardEvent('keydown', { ...ev, bubbles: true, cancelable: true }));
  })()`);
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(applyCalls, 0, 'Ctrl+S / Cmd+S must never call Apply endpoint');
  assert.equal(db.all('SELECT id FROM content_versions WHERE content_id=?', item.id).length, 1, 'no new version created on Ctrl+S');
  assert.equal(await evalJs('document.querySelector("[data-ew-apply]").disabled'), false, 'dirty draft remains unapplied');

  db.run("UPDATE content_items SET state='scheduled' WHERE id=?", item.id);
  await evalJs('window.mountWs()');
  await wait('document.querySelector("[data-ew-apply]")?.disabled === false');
  await evalJs(`(() => {
    const target = document.querySelector('.ew-panel');
    for (let i = 0; i < 5; i++) {
      target.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, repeat: i > 0, bubbles: true, cancelable: true }));
    }
  })()`);
  await new Promise((r) => setTimeout(r, 150));
  const scheduledApply = await evalJs('({ disabled: document.querySelector("[data-ew-apply]").disabled, confirm: document.querySelector("[data-ew-apply]").dataset.confirm ?? null, text: document.querySelector("[data-ew-apply]").textContent })');
  assert.equal(applyCalls, 0, 'Ctrl+S key repeat on scheduled video must not apply');
  assert.equal(scheduledApply.confirm, null, 'Ctrl+S must never enter schedule-drop confirm step');
  assert.doesNotMatch(scheduledApply.text, /hatega/i);
  assert.equal(db.all('SELECT id FROM content_versions WHERE content_id=?', item.id).length, 1);
});

test('studio renders ?tab= only on first paint and preserves user-clicked tab across refresh', { skip: !locateBrowser(), timeout: 120000 }, async (t) => {
  const db = freshDb('studio-tab-refresh-browser');
  const settings = settingsFor(db, { presenter: { layout: 'face', mode: 'camera' }, production: { voice: { provider: 'sapi' } } });
  const item = createContentItem(db, { title: 'Studio Tab Refresh Fixture', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = ['hook', 'context', 'explanation', 'takeaway', 'cta'].map((role, i) => ({ ...source.scenes[0], id: `p${i + 1}`, role, narration: `Scene ${i + 1} stays clear.`, claimIds: [], delivery: undefined, layout: 'face', visual: { type: 'title', headline: `Scene ${i + 1}` } }));
  addVersion(db, item.id, { ...source, scenes, claims: [], presenter: { mode: 'camera', assetId: null, focusY: 0.4 } }, { createdBy: 'test' });
  db.run("UPDATE content_items SET state='review_required' WHERE id=?", item.id);

  let detailCalls = 0;
  let regenCalls = 0;
  const router = createRouter();
  registerEditor(router, { db, getSettings: () => settings });
  registerEditorResources(router, { db });
  const detail = () => ({
    item: db.get('SELECT * FROM content_items WHERE id=?', item.id),
    version: currentVersion(db, item.id),
    versions: db.all('SELECT * FROM content_versions WHERE content_id=? ORDER BY version_no DESC', item.id),
    approvals: [],
    posts: [],
    exports: [],
    transitions: [],
    render: { id: 'rnd_1', status: 'succeeded', duration_s: 18.4, tts_provider: 'sapi', finished_at: new Date().toISOString(), timings: { scenes: [] } },
    qc: { result: 'pass', render_id: 'rnd_1', created_at: new Date().toISOString(), checks: [] },
    urls: { video: '/v.mp4' },
    next: { who: 'you', text: 'Run QC again before approving.', action: 'qc' },
    costs: 0,
  });
  router.get('/api/fixture', (req, res) => ok(res, { id: item.id, settings }));
  router.get('/api/content', (req, res) => ok(res, [db.get('SELECT * FROM content_items WHERE id=?', item.id)]));
  router.get('/api/content/:id', (req, res) => { detailCalls++; return ok(res, detail()); });
  router.get('/api/content/:id/jobs', (req, res) => ok(res, []));
  router.get('/api/content/:id/takes', (req, res) => ok(res, {}));
  router.get('/api/content/:id/script-quality', (req, res) => ok(res, { warnings: [] }));
  router.get('/api/content/:id/preview', (req, res) => ok(res, { preview: null, job: null }));
  router.get('/api/content/:id/hooks', (req, res) => ok(res, []));
  router.post('/api/content/:id/regenerate', (req, res) => { regenCalls++; return ok(res, { queued: true }); });

  const PAGE = '<!doctype html><html><head><meta name="csrf-token" content="fixture"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/css/app.css"></head><body><main id="view"></main><div id="toasts"></div><script type="module" src="/fixture.js"></script></body></html>';
  const FIXTURE = "window.__studioErr='';window.addEventListener('error',e=>{window.__studioErr+=e.message+'\\n';});window.addEventListener('unhandledrejection',e=>{window.__studioErr+=String(e.reason?.stack??e.reason)+'\\n';});try{const {api,state}=await import('/js/lib.js');const {render}=await import('/js/views/studio.js');const f=await api('GET','/api/fixture');state.settings=f.settings;window.__studio=await render(document.getElementById('view'),[f.id],{tab:'metadata'});window.studioReady=true;}catch(e){window.__studioErr+=String(e?.stack??e);}";

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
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
    const info = await evalJs('(window.__studioErr || "") + " | " + (document.querySelector(".alert.danger")?.textContent ?? document.body.innerText.slice(0, 300))');
    throw new Error(`Timed out waiting for: ${expr}\nPage: ${info}`);
  };

  await browser.cdp.send('Page.enable', {}, sessionId);
  await browser.cdp.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` }, sessionId);
  await wait('window.studioReady && Boolean(document.querySelector("#detail-tabs [data-tab=\\"metadata\\"]"))');

  // 1. First paint opens ?tab=metadata instead of default qc
  const firstPaint = await evalJs(`({
    metadata: document.querySelector('#detail-tabs [data-tab="metadata"]')?.getAttribute('aria-selected'),
    script: document.querySelector('#detail-tabs [data-tab="script"]')?.getAttribute('aria-selected'),
    qc: document.querySelector('#detail-tabs [data-tab="qc"]')?.getAttribute('aria-selected'),
  })`);
  assert.equal(firstPaint.metadata, 'true', 'initial paint must honor ?tab=metadata');
  assert.equal(firstPaint.script, 'false');
  assert.equal(firstPaint.qc, 'false');

  // 2. User clicks Script tab, then an in-page refresh() runs: Script must stay selected
  await evalJs('document.querySelector("#detail-tabs [data-tab=\\"script\\"]").click()');
  await wait('document.querySelector("#detail-tabs [data-tab=\\"script\\"]")?.getAttribute("aria-selected") === "true"');
  const callsBeforeRefresh = detailCalls;
  await evalJs('document.querySelector("[data-next=\\"qc\\"]").click()');
  await wait('document.querySelector("#toasts")?.textContent?.includes("Stage queued") && Boolean(document.querySelector("#detail-tabs [data-tab=\\"script\\"]"))');
  const afterRefresh = await evalJs(`({
    metadata: document.querySelector('#detail-tabs [data-tab="metadata"]')?.getAttribute('aria-selected'),
    script: document.querySelector('#detail-tabs [data-tab="script"]')?.getAttribute('aria-selected'),
    qc: document.querySelector('#detail-tabs [data-tab="qc"]')?.getAttribute('aria-selected'),
    heading: document.querySelector('#detail-body h3')?.textContent ?? '',
  })`);
  assert.equal(regenCalls, 1, 'refresh action should have completed once');
  assert.ok(detailCalls > callsBeforeRefresh, 'refresh() must have re-fetched detail and redrawn tabs');
  assert.equal(afterRefresh.script, 'true', 'refresh must keep user-clicked Script tab instead of snapping back to ?tab=metadata');
  assert.equal(afterRefresh.metadata, 'false');
  assert.equal(afterRefresh.heading, 'Hook options');
});
