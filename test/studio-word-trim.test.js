// [slice2-word-trim] M2 Slice 2 browser test: word-boundary trim buttons in the Cut step.
// Seeded take with 6 words; lines-engine takePlan; three assertions:
//   1. "Yahan tak kaato (ant)" sends trim.atWord and the draft gets the exclude range.
//   2. Undo clears the exclude range.
//   3. A word whose trim would drop a story line shows window.confirm; stubbing it to
//      return true applies the trim; stubbing it to return false leaves the draft clean.
// Skip when no browser is installed (CI without a display).
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import http from 'node:http';
import { freshDb, settingsFor } from './helpers.js';
import { createContentItem, addVersion, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { createRouter, ok, fail, serveFile, send } from '../src/web/http.js';
import { registerEditor } from '../src/web/api-editor.js';
import { registerEditorResources } from '../src/web/api-editor-resources.js';
import { paths } from '../src/config.js';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';
import { nowIso } from '../src/core/util.js';

// Predictable words: word 4 = "great" [2.0, 2.5], word 0 = "Hello" [0.0, 0.5].
const WORDS = [
  { text: 'Hello', start: 0.0, end: 0.5 },
  { text: 'World', start: 0.6, end: 1.0 },
  { text: 'this',  start: 1.1, end: 1.5 },
  { text: 'is',    start: 1.6, end: 1.9 },
  { text: 'great', start: 2.0, end: 2.5 },
  { text: 'stuff', start: 2.6, end: 3.0 },
];

// Minimal page + fixture module (same structure as editor-workspace.test.js).
const PAGE = '<!doctype html><html><head><meta name="csrf-token" content="fixture"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/css/app.css"><link rel="stylesheet" href="/css/editor.css"><link rel="stylesheet" href="/css/editor-workspace.css"></head><body><main id="view"></main><div id="toasts"></div><script type="module" src="/fixture.js"></script></body></html>';
const FIXTURE = "import {api,state} from '/js/lib.js';import {mountWorkspace} from '/js/views/editor-workspace.js';let ws=null;async function draw(){const f=await api('GET','/api/fixture');state.settings=f.settings;ws?.destroy();ws=await mountWorkspace(document.getElementById('view'),{id:f.detail.item.id,load:async()=>({d:(await api('GET','/api/fixture')).detail,jobs:[]})});window.editorReady=true;}draw().catch(e=>{window.editorError=e.message;});";

test('word-trim Cut step: Yahan tak kaato sends trim.atWord, undo clears it, line-drop triggers confirm', {
  skip: !locateBrowser(),
  timeout: 120_000,
}, async (t) => {
  // ── Seed DB ──────────────────────────────────────────────────────────────────
  const db = freshDb('studio-word-trim');
  const settings = settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const item = createContentItem(db, { title: 'Word trim browser fixture', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = ['hook', 'context', 'explanation', 'takeaway', 'cta'].map((role, i) => ({
    ...source.scenes[0], id: `p${i + 1}`, role,
    narration: `Point ${i + 1} begins here. The second line is complete.`,
    claimIds: [], beats: [], delivery: undefined,
  }));

  // Take asset with a 6-word transcript; all words are within scene window [0, 5].
  db.run(
    'INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,content_id,created_at,meta_json) VALUES (?,?,?,?,?,?,?,?,?,?)',
    'bwt_take', 'take_video', 'take.mp4', 'take.mp4', 'sha256bwt',
    'user_upload', 'owned', item.id, nowIso(),
    JSON.stringify({ takeLook: { seconds: 5 }, transcript: { source: 'test', method: 'asr', clock: 'file', words: WORDS } })
  );

  // Lines for the hook scene (p1): p1:1 [0, 0.5] and p1:2 [0.5, 1.0].
  // Trimming word 0 side='end' produces [0.5, 5] which fully covers p1:2 → line-drop guard fires.
  const pkg = { ...source, scenes, claims: [], presenter: { mode: 'none', assetId: null, focusY: 0.4 } };
  pkg.takePlan = {
    engine: 'lines', madeAt: nowIso(), by: 'fixture',
    points: scenes.map(s => ({ sceneId: s.id, takeId: 'bwt_take', start: 0, end: 5, score: 1, why: 'fixture', added: [], drop: [], alternatives: [] })),
    lines: scenes.flatMap(s => [1, 2].map(i => ({
      id: `${s.id}:${i}`, sceneId: s.id,
      text: i === 1 ? `Point ${Number(s.id.slice(1))} begins here.` : 'The second line is complete.',
      status: 'kept', takeId: 'bwt_take',
      start: (i - 1) * 0.5, end: i * 0.5, coverage: 1, why: 'fixture',
    }))),
    pieces: [],
  };
  addVersion(db, item.id, pkg, { createdBy: 'test' });

  // ── Server ────────────────────────────────────────────────────────────────────
  const router = createRouter();
  registerEditor(router, { db, getSettings: () => settings });
  registerEditorResources(router, { db });
  const detail = () => ({
    item: db.get('SELECT * FROM content_items WHERE id = ?', item.id),
    version: currentVersion(db, item.id),
    versions: db.all('SELECT * FROM content_versions WHERE content_id = ? ORDER BY version_no DESC', item.id),
    render: null, urls: { video: '/v.mp4' },
  });
  router.get('/api/fixture', (req, res) => ok(res, { detail: detail(), settings }));
  router.get('/api/content/:id/preview', (req, res) => ok(res, { preview: null, job: null }));
  router.get('/api/content/:id/hooks', (req, res) => ok(res, []));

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
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));

  // ── Browser ───────────────────────────────────────────────────────────────────
  const browser = await launchBrowser({ width: 1440, height: 1000 });
  t.after(() => browser.close());
  const cdp = browser.cdp;
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const evalJs = async (expression) => {
    const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ': ' + r.exceptionDetails.exception?.description);
    return r.result.value;
  };
  const wait = async (expression) => {
    for (let i = 0; i < 100; i++) {
      if (await evalJs(expression)) return;
      await new Promise(r => setTimeout(r, 100));
    }
    throw new Error(`Timed out: ${expression}; ${await evalJs('window.editorError ?? document.body.innerText.slice(0, 400)')}`);
  };
  // Fetches the current draft from the server (bypasses the in-page cache).
  const getDraft = () => evalJs(`fetch('/api/content/${item.id}/editor').then(r=>r.json()).then(j=>j.data??j)`);

  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` }, sessionId);
  await wait('window.editorReady');

  // Cut step is the default; the word list appears once the editroom has loaded its takes.
  await wait(`document.querySelector('.ew-steps .active')?.dataset.step === 'cut'`);
  await wait(`document.querySelector('[data-trim-word-end]') !== null`);

  // ── 1. Yahan tak kaato on word 4 ("great" end=2.5) ───────────────────────────
  // side='end': from=word4.end=2.5, to=pt.end=5.
  // Lines p1:1[0,0.5] and p1:2[0.5,1.0] are NOT covered by [2.5,5] → no confirm dialog.
  await evalJs(`document.querySelector('[data-trim-word-end="4"]').click()`);
  await wait(`fetch('/api/content/${item.id}/editor').then(r=>r.json()).then(j=>(j.data??j).project.package.takePlan?.takeExcludes?.[0]?.ranges?.[0]?.from===2.5)`);
  const afterTrim = await getDraft();
  const range = afterTrim.project.package.takePlan.takeExcludes?.[0]?.ranges?.[0];
  assert.ok(range, 'takeExcludes populated after trim');
  assert.ok(Math.abs(range.from - 2.5) < 0.01, `from=${range.from} should be word 4 end (2.5)`);
  assert.ok(Math.abs(range.to - 5) < 0.01, `to=${range.to} should be pt.end (5)`);

  // ── 2. Undo removes the exclude range ────────────────────────────────────────
  await evalJs(`document.querySelector('[data-undo]').click()`);
  await wait(`fetch('/api/content/${item.id}/editor').then(r=>r.json()).then(j=>!(j.data??j).project.package.takePlan?.takeExcludes?.length)`);
  const afterUndo = await getDraft();
  assert.equal(afterUndo.project.package.takePlan?.takeExcludes, undefined, 'takeExcludes absent after undo');

  // ── 3a. Line-drop confirm path — confirm returns true → trim is applied ───────
  // word 0 side='end': from=0.5, to=5 covers p1:2[0.5,1.0] → line-drop guard fires → confirm.
  await evalJs('window._confirmCalled = false; window.confirm = () => { window._confirmCalled = true; return true; }');
  await evalJs(`document.querySelector('[data-trim-word-end="0"]').click()`);
  await wait(`fetch('/api/content/${item.id}/editor').then(r=>r.json()).then(j=>!!(j.data??j).project.package.takePlan?.takeExcludes?.length)`);
  assert.equal(await evalJs('window._confirmCalled'), true, 'confirm was shown for line-drop trim');
  const afterConfirm = await getDraft();
  const confirmRange = afterConfirm.project.package.takePlan.takeExcludes?.[0]?.ranges?.[0];
  assert.ok(confirmRange, 'exclude applied after user confirmed line drop');
  assert.ok(Math.abs(confirmRange.from - 0.5) < 0.01, `from=${confirmRange.from} should be word 0 end (0.5)`);

  // ── 3b. Cancel the trim: confirm returns false → draft stays unchanged ────────
  // Undo the line-drop first, then stub confirm to return false.
  await evalJs(`document.querySelector('[data-undo]').click()`);
  await wait(`fetch('/api/content/${item.id}/editor').then(r=>r.json()).then(j=>!(j.data??j).project.package.takePlan?.takeExcludes?.length)`);
  await evalJs('window._confirmCalled = false; window.confirm = () => { window._confirmCalled = true; return false; }');
  await evalJs(`document.querySelector('[data-trim-word-end="0"]').click()`);
  // After user cancels, the editroom shows the line-drop error in .alert.danger and the draft is unchanged.
  await wait(`document.querySelector('.alert.danger') !== null`);
  assert.equal(await evalJs('window._confirmCalled'), true, 'confirm still shown when user cancels');
  const afterCancel = await getDraft();
  assert.equal(afterCancel.project.package.takePlan?.takeExcludes, undefined, 'no exclude after user cancelled line-drop trim');
});
