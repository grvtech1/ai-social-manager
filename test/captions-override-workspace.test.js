// Caption timing editor — browser (CDP) test.
// Verifies the Captions step shows editable cue rows when the version has custom caption cues,
// that the ±0.1 s nudge button changes the input value, and that clicking "Lagao" sends a
// caption.override command through the draft API.  Mirrors test/editor-workspace.test.js pattern.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import http from 'node:http';
import {freshDb, settingsFor} from './helpers.js';
import {createContentItem, addVersion, currentVersion} from '../src/content/store.js';
import {packageFromIdea} from '../src/scripting/template.js';
import {getIdea} from '../src/research/ideas.js';
import {createRouter, ok, fail, serveFile, send} from '../src/web/http.js';
import {registerEditor} from '../src/web/api-editor.js';
import {registerEditorResources} from '../src/web/api-editor-resources.js';
import {paths} from '../src/config.js';
import {launchBrowser, locateBrowser} from '../src/media/cdp.js';

const PAGE = '<!doctype html><html><head><meta name="csrf-token" content="fixture"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/css/app.css"><link rel="stylesheet" href="/css/editor.css"><link rel="stylesheet" href="/css/editor-workspace.css"></head><body><main id="view"></main><div id="toasts"></div><script type="module" src="/fixture.js"></script></body></html>';
// Same fixture script as editor-workspace.test.js
const FIXTURE = "import {api,state} from '/js/lib.js';import {mountWorkspace} from '/js/views/editor-workspace.js';let ws=null;async function draw(){const f=await api('GET','/api/fixture');state.settings=f.settings;ws?.destroy();ws=await mountWorkspace(document.getElementById('view'),{id:f.detail.item.id,load:async()=>({d:(await api('GET','/api/fixture')).detail,jobs:[]})});window.editorReady=true;}window.remount=async()=>{window.editorReady=false;await draw();};draw().catch(e=>{window.editorError=e.message;});";

test('captions step: cue rows render, nudge ±0.1 s, Lagao saves caption.override', {skip: !locateBrowser(), timeout: 120000}, async (t) => {
  const db = freshDb('caption-workspace');
  const settings = settingsFor(db, {production: {voice: {provider: 'sapi'}}});
  const item = createContentItem(db, {title: 'Caption timing fixture', series: 'ai-in-30', pillar: 'tutorial'});
  const source = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = ['hook', 'context', 'explanation', 'takeaway', 'cta'].map((role, i) => ({
    ...source.scenes[0], id: `p${i + 1}`, role, narration: `Point ${i + 1} shows a useful example.`, claimIds: [], delivery: undefined,
  }));
  // Seed two custom caption cues so the Captions editor shows the timing rows immediately
  // (no render needed — editSettings.captions.cues is present in the base package).
  const pkg = {
    ...source, scenes, claims: [],
    presenter: {mode: 'none', assetId: null, focusY: 0.4},
    editSettings: {captions: {cues: [
      {start: 1.0, end: 3.0, text: 'Hello world'},
      {start: 3.5, end: 5.5, text: 'Second cue'},
    ]}},
  };
  addVersion(db, item.id, pkg, {createdBy: 'test'});

  const router = createRouter();
  registerEditor(router, {db, getSettings: () => settings});
  registerEditorResources(router, {db});
  // C2 Slice 3: editor-workspace.js shell() returns false when urls?.video is falsy,
  // showing "Make the full video first." instead of the step content.  The fixture must
  // carry a truthy urls.video so the step rail and Captions step are reachable.
  const detail = () => ({
    item: db.get('SELECT * FROM content_items WHERE id=?', item.id),
    version: currentVersion(db, item.id),
    versions: db.all('SELECT * FROM content_versions WHERE content_id=? ORDER BY version_no DESC', item.id),
    render: null,
    urls: { video: '/fixture-stub.mp4', cover: null, srt: null, vtt: null, fb: null, fbNeedsReview: false, scenes: [] },
  });
  router.get('/api/fixture', (req, res) => ok(res, {detail: detail(), settings}));
  router.get('/api/content/:id/preview', (req, res) => ok(res, {preview: null, job: null}));
  router.get('/api/content/:id/hooks', (req, res) => ok(res, []));
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      const match = router.match(req.method, url.pathname);
      if (match) return await match.handler(req, res, match.params, url);
      if (url.pathname === '/') return send(res, 200, PAGE, {'content-type': 'text/html; charset=utf-8'});
      if (url.pathname === '/fixture.js') return send(res, 200, FIXTURE, {'content-type': 'text/javascript; charset=utf-8'});
      const file = path.resolve(paths.public, `.${url.pathname}`);
      if (!file.startsWith(paths.public + path.sep)) return send(res, 404, 'not found');
      return serveFile(req, res, file, paths.public);
    } catch (err) { fail(res, err); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const browser = await launchBrowser({width: 1440, height: 1000});
  t.after(() => browser.close());
  const cdp = browser.cdp;
  const {targetId} = await cdp.send('Target.createTarget', {url: 'about:blank'});
  const {sessionId} = await cdp.send('Target.attachToTarget', {targetId, flatten: true});
  const evalJs = async (expression) => {
    const r = await cdp.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ': ' + r.exceptionDetails.exception?.description);
    return r.result.value;
  };
  const wait = async (expression) => {
    for (let i = 0; i < 100; i++) {
      if (await evalJs(expression)) return;
      await new Promise(r => setTimeout(r, 100));
    }
    throw new Error(`Browser condition timed out: ${expression}; ${await evalJs('window.editorError??document.body.innerText.slice(0,400)')}`);
  };
  const getDraft = () => evalJs(`fetch('/api/content/${item.id}/editor').then(r=>r.json()).then(j=>j.data??j)`);

  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Page.navigate', {url: `http://127.0.0.1:${server.address().port}/`}, sessionId);
  await wait('window.editorReady');

  // 1. Navigate from the Cut (first) step to the Captions step
  await evalJs('document.querySelector("[data-ew-next]").click()');
  await wait('document.querySelector("[data-cap-layout]")');

  // 2. Two cue rows rendered — one per seeded custom cue
  const rowCount = await evalJs('document.querySelectorAll(".ew-cue-row").length');
  assert.equal(rowCount, 2, 'two seeded caption cues → two .ew-cue-row elements');
  const listPresent = await evalJs('document.querySelector(".ew-cue-list") !== null');
  assert.ok(listPresent, '.ew-cue-list container is in the DOM');
  const emptyPresent = await evalJs('document.querySelector(".ew-cue-empty") !== null');
  assert.equal(emptyPresent, false, 'no .ew-cue-empty placeholder when cues are loaded');

  // 3. Cue-0 start input is pre-populated to the seeded value (1.0 s)
  const startBefore = await evalJs("Number(document.querySelector('[data-cue-s=\"0\"]').value)");
  assert.equal(startBefore, 1.0, 'cue-0 start input pre-populated to 1.0 s');

  // 4. Nudge +0.1 s on cue-0 start
  await evalJs("document.querySelector('[data-nudge=\"s+\"][data-idx=\"0\"]').click()");
  const startAfter = await evalJs("Number(document.querySelector('[data-cue-s=\"0\"]').value)");
  assert.equal(Number(startAfter.toFixed(1)), 1.1, 'after nudge +0.1, cue-0 start input = 1.1');

  // 5. Click "Lagao" to save the override via caption.override command
  await evalJs("document.querySelector('[data-cue-save=\"0\"]').click()");
  await wait(`fetch('/api/content/${item.id}/editor').then(r=>r.json()).then(j=>(j.data??j).project.package.editSettings?.captionOverride?.length>0)`);
  const saved = await getDraft();
  const ov0 = saved.project.package.editSettings.captionOverride.find((o) => o.cueIndex === 0);
  assert.ok(ov0, 'captionOverride entry for cueIndex 0 stored in the draft');
  assert.equal(ov0.startMs, 1100, 'startMs = 1100 ms (1.0 + 0.1 s nudge → 1100 ms)');
  assert.equal(ov0.endMs, 3000, 'endMs unchanged at 3000 ms');
  assert.equal(ov0.text, 'Hello world', 'text preserved from the seeded cue');

  // 6. No render job or new version was created — all changes are draft-only
  assert.equal(db.get('SELECT COUNT(*) AS n FROM jobs').n, 0, 'no render job queued');
  assert.equal(db.get('SELECT COUNT(*) AS n FROM content_versions').n, 1, 'still one version — command went to the draft');

  // 7. Neighbour overlap: set cue-0 end to 3.7 s (cue-1 starts at 3.5 s) and click Lagao.
  //    After step-5's success the panel repaints and the end input shows 3.0 (saved override).
  //    Directly set it to 3.7 (past cue-1 start); the command is rejected and the Hinglish
  //    error message appears inside .alert.danger in the panel.
  await wait('!document.querySelector(".ew-controls[disabled]")');  // wait for repaint to finish
  await evalJs("document.querySelector('[data-cue-e=\"0\"]').value = '3.7'");
  await evalJs("document.querySelector('[data-cue-save=\"0\"]').click()");
  await wait('document.querySelector(".alert.danger")');
  const errorText = await evalJs('document.querySelector(".alert.danger").textContent');
  assert.match(errorText, /takra|overlap/i, 'Hinglish error message shown in panel for neighbour overlap');
});
