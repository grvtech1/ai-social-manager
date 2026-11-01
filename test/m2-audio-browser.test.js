// M2 Slice 6 browser tests: recovery banner age gate + music mute in Sounds step.
// Pattern: test/studio-editor-entry.test.js (CDP-based real browser).
// TDD: written before the gap fixes; must fail (RED) first.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { createContentItem, addVersion, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { createRouter, ok, fail, serveFile, send } from '../src/web/http.js';
import { registerEditor } from '../src/web/api-editor.js';
import { registerEditorResources } from '../src/web/api-editor-resources.js';
import { paths } from '../src/config.js';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';

const PAGE = '<!doctype html><html><head><meta name="csrf-token" content="fixture"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/css/app.css"><link rel="stylesheet" href="/css/editor.css"><link rel="stylesheet" href="/css/editor-workspace.css"></head><body><main id="view"></main><div id="toasts"></div><div id="modal-root"></div><script type="module" src="/fixture.js"></script></body></html>';

// window.openWorkspace(step) opens the full editor workspace for the fixture video.
const FIXTURE = "import {api,state,mount} from '/js/lib.js';import {render} from '/js/views/editor.js';"
  + "window.openWorkspace=async(step)=>{const f=await api('GET','/api/fixture');state.settings=f.settings;await render(document.getElementById('view'),[f.detail.item.id],{step});window.workspaceReady=true;};"
  + "window.fixtureReady=true;";

function makeServer(db, settings, item) {
  const router = createRouter();
  registerEditor(router, { db, getSettings: () => settings });
  registerEditorResources(router, { db });
  const detail = () => ({
    item: db.get('SELECT * FROM content_items WHERE id=?', item.id),
    version: currentVersion(db, item.id),
    versions: db.all('SELECT * FROM content_versions WHERE content_id=? ORDER BY version_no DESC', item.id),
    render: null,
    // C2 Slice 3: shell() returns false when urls?.video is falsy, blocking the editor.
    // Provide a truthy urls.video so the Sounds step is reachable in the browser.
    urls: { video: '/fixture-stub.mp4', cover: null, srt: null, vtt: null, fb: null, fbNeedsReview: false, scenes: [] },
  });
  router.get('/api/fixture', (req, res) => ok(res, { detail: detail(), settings }));
  router.get('/api/content/:id', (req, res) => ok(res, detail()));
  router.get('/api/content/:id/jobs', (req, res) => ok(res, []));
  router.get('/api/content/:id/preview', (req, res) => ok(res, { preview: null, job: null }));
  router.get('/api/content/:id/hooks', (req, res) => ok(res, []));
  router.get('/api/content/:id/voice-candidates', (req, res) => ok(res, null));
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
  return server;
}

test('M2 Slice 6 browser: recovery banner + music mute in Sounds step', { skip: !locateBrowser() && 'no browser found', timeout: 120_000 }, async (t) => {
  const db = freshDb('m2-browser');
  const settings = settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const item = createContentItem(db, { title: 'Audio browser test', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = ['hook', 'context', 'explanation', 'takeaway', 'cta'].map((role, i) => ({
    ...source.scenes[0], id: `p${i + 1}`, role,
    narration: `Point ${i + 1} is illustrative.`, claimIds: [], delivery: undefined,
  }));
  addVersion(db, item.id, { ...source, scenes, claims: [], presenter: { mode: 'none', assetId: null, focusY: 0.4 } }, { createdBy: 'test' });

  const server = makeServer(db, settings, item);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));

  const browser = await launchBrowser({ width: 1440, height: 1000 });
  t.after(() => browser.close());
  const cdp = browser.cdp;
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const evalJs = async (expression) => {
    const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ': ' + (r.exceptionDetails.exception?.description ?? ''));
    return r.result.value;
  };
  const wait = async (expression) => {
    for (let i = 0; i < 100; i++) {
      if (await evalJs(expression)) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`Browser condition timed out: ${expression}; ${await evalJs('document.body.innerText.slice(0,400)')}`);
  };
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` }, sessionId);
  await wait('window.fixtureReady');

  // ── Test 1: dirty draft > 10 min old → recovery banner shows ────────────────
  {
    // Create a dirty draft then backdate its updated_at to 11 minutes ago
    let d = getEditorDraft(db, item.id);
    commandEditorDraft(db, item.id, d.rev, { type: 'style.set', cardStyle: 'neo' });
    const old = new Date(Date.now() - 11 * 60 * 1000).toISOString();
    db.run('UPDATE edit_drafts SET updated_at = ? WHERE content_id = ?', old, item.id);

    // Open the editor workspace at the Sounds step (Sounds step loads the draft via mountDraftPanel)
    await evalJs(`window.openWorkspace('sounds')`);
    await wait(`window.workspaceReady`);
    // Wait for the Sounds panel to be loaded (it mounts a mountDraftPanel which reads the draft)
    await wait(`document.querySelector('.ew[data-ew-step="sounds"]') !== null`);
    // Give the async draft fetch time to settle
    await new Promise((r) => setTimeout(r, 800));

    const bannerHidden = await evalJs(`document.querySelector('[data-ew-recovery]')?.hidden ?? true`);
    assert.strictEqual(bannerHidden, false, 'recovery banner must show for dirty draft older than 10 min');

    // Banner text should mention recovery
    const bannerText = await evalJs(`document.querySelector('[data-ew-recovery]')?.textContent ?? ''`);
    assert.ok(bannerText.includes('Incomplete edit found') || bannerText.includes('keep going'), `banner text should be English recovery message, got: "${bannerText}"`);
  }

  // ── Test 2: dirty draft < 10 min old → recovery banner stays hidden ──────────
  {
    // Reset draft, add new command (updated_at = now = within 10 min)
    let d = getEditorDraft(db, item.id);
    commandEditorDraft(db, item.id, d.rev, { type: 'style.set', cardStyle: 'blue' });
    // updated_at is now (just updated) — within the 10-minute window

    // Re-navigate to reset workspaceReady and recoveryShown
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` }, sessionId);
    await wait('window.fixtureReady');
    // Reset the workspace flag
    await evalJs(`window.workspaceReady = false`);

    await evalJs(`window.openWorkspace('sounds')`);
    await wait(`window.workspaceReady`);
    await wait(`document.querySelector('.ew[data-ew-step="sounds"]') !== null`);
    await new Promise((r) => setTimeout(r, 800));

    const bannerHidden = await evalJs(`document.querySelector('[data-ew-recovery]')?.hidden ?? true`);
    assert.strictEqual(bannerHidden, true, 'recovery banner must NOT show for dirty draft updated within 10 min (active session)');
  }

  // ── Test 3: music mute checkbox → draft.music.mute=true, no render job ───────
  {
    // Navigate fresh to get a clean workspace
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` }, sessionId);
    await wait('window.fixtureReady');
    await evalJs(`window.workspaceReady = false`);

    // Reset the draft to clean
    let d = getEditorDraft(db, item.id);
    // Reset to base
    const { resetEditorDraft } = await import('../src/content/edit-drafts.js');
    resetEditorDraft(db, item.id, d.rev);
    d = getEditorDraft(db, item.id);
    assert.strictEqual(d.dirty, false, 'draft must be clean before mute test');

    await evalJs(`window.openWorkspace('sounds')`);
    await wait(`window.workspaceReady`);
    await wait(`document.querySelector('[data-ew-step="sounds"]') !== null || document.querySelector('.ew[data-ew-step="sounds"]') !== null`);
    // Wait for Sounds step panel to fully render with the checkbox
    await wait(`document.querySelector('[data-music-mute]') !== null`);

    // Tick the music mute checkbox
    await evalJs(`document.querySelector('[data-music-mute]').checked = true`);
    // Click "Save sounds"
    await evalJs(`document.querySelector('[data-audio-save]').click()`);

    // Wait for the command to be processed (the panel redraws)
    await new Promise((r) => setTimeout(r, 600));

    // Verify draft now has music.mute=true via the DB
    const draft = getEditorDraft(db, item.id);
    const musicEdit = draft.project.package.editSettings?.music;
    assert.strictEqual(musicEdit?.mute, true, `draft must have music.mute=true after ticking the checkbox; got editSettings.music=${JSON.stringify(musicEdit)}`);

    // Verify no render jobs were queued (commands never queue renders; only Apply does)
    const jobs = db.all("SELECT * FROM jobs WHERE type='content.render' OR type='content.preview'");
    assert.strictEqual(jobs.length, 0, 'no render job must be queued after a draft command (only Apply queues renders)');
  }
});
