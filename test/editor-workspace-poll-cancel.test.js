// LOW fix: polling chain not cancelled when user navigates away (workspace.destroy()).
//
// P1. After destroy(), no further /api/jobs calls must fire.
//     Strategy: click range-preview button → job stays 'queued' forever → polling keeps looping
//     unless cancelled. Call destroy(), wait 5 s, assert job-call count is frozen.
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

const PAGE = '<!doctype html><html><head><meta name="csrf-token" content="fixture"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/css/app.css"><link rel="stylesheet" href="/css/editor.css"><link rel="stylesheet" href="/css/editor-workspace.css"></head><body><main id="view"></main><div id="toasts"></div><script type="module" src="/fixture.js"></script></body></html>';

// Fixture exposes window._workspace so the test can call destroy(),
// and counts /api/jobs calls in window._jobCalls.
const FIXTURE = `
import { api, state } from '/js/lib.js';
import { mountWorkspace } from '/js/views/editor-workspace.js';
window._rangeCalls = 0;
window._jobCalls = 0;
const f0 = window.fetch;
window.fetch = (u, ...a) => {
  if (/\\/api\\/jobs\\//.test(String(u))) window._jobCalls++;
  if (/editor\\/range-draft/.test(String(u))) window._rangeCalls++;
  return f0(u, ...a);
};
window.openWorkspace = async () => {
  const f = await api('GET', '/api/fixture');
  state.settings = f.settings;
  const id = f.detail.item.id;
  window._fixtureId = id;
  window._workspace = await mountWorkspace(document.getElementById('view'), {
    id,
    load: () => Promise.all([
      api('GET', '/api/content/' + encodeURIComponent(id)),
      api('GET', '/api/content/' + encodeURIComponent(id) + '/jobs')
    ]).then(([d, jobs]) => ({ d, jobs }))
  });
  window.workspaceReady = true;
};
window.fixtureReady = true;
`.trim();

test('editor workspace: polling must stop after workspace.destroy() — no /api/jobs calls after unmount',
  { skip: !locateBrowser() && 'no browser installed', timeout: 120_000 },
  async (t) => {
    const db = freshDb('ew-poll-cancel');
    const settings = settingsFor(db, { production: { voice: { provider: 'sapi' } } });
    const idea = getIdea('token-basics');
    const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
    const pkg = packageFromIdea(idea, settings);
    assert.ok(pkg.scenes.length >= 2, 'test needs >= 2 scenes');
    addVersion(db, item.id, pkg, { createdBy: 'test' });
    // Insert a fake succeeded render so canPreviewPart allows the range-go button click.
    const version = currentVersion(db, item.id);
    db.run(
      'INSERT INTO renders (id, content_id, version_id, status, duration_s, video_sha256, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      'rnd_polltest01', item.id, version.id, 'succeeded', 45, 'abc111def222', new Date().toISOString(),
    );

    const router = createRouter();
    registerEditor(router, { db, getSettings: () => settings });
    registerEditorResources(router, { db });

    const detail = () => ({
      item: db.get('SELECT * FROM content_items WHERE id = ?', item.id),
      version: currentVersion(db, item.id),
      versions: db.all('SELECT * FROM content_versions WHERE content_id = ? ORDER BY version_no DESC', item.id),
      render: null, urls: { video: '/test-render.mp4' }, qc: null, approvals: [], posts: [], exports: [], transitions: [], costs: 0,
    });
    router.get('/api/fixture', (req, res) => ok(res, { detail: detail(), settings }));
    router.get('/api/content/:id', (req, res) => ok(res, detail()));
    router.get('/api/content/:id/jobs', (req, res) => ok(res, []));
    router.get('/api/content/:id/editor', (req, res) => ok(res, { dirty: false, stale: false, rev: 0 }));
    router.get('/api/content/:id/preview', (req, res) => ok(res, { preview: null, job: null }));
    router.get('/api/content/:id/hooks', (req, res) => ok(res, []));
    // Always return 'queued' so the poll loop keeps retrying — it will never self-stop
    router.get('/api/jobs/:id', (req, res, { id }) => {
      const j = db.get('SELECT * FROM jobs WHERE id = ?', id);
      if (!j) { ok(res, { id, status: 'queued', type: 'editor.range-draft' }); return; }
      ok(res, { ...j, status: 'queued' });
    });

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

    const browser = await launchBrowser({ width: 1440, height: 900 });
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
      for (let i = 0; i < 150; i++) {
        if (await evalJs(expression)) return;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error(`timed out: ${expression}\nbody: ${await evalJs('document.body.innerText.slice(0,400)')}`);
    };
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` }, sessionId);
    await wait('window.fixtureReady');
    await evalJs('window.openWorkspace()');
    await wait('window.workspaceReady');

    // Confirm workspace was captured
    const hasWorkspace = await evalJs('typeof window._workspace?.destroy === "function"');
    assert.ok(hasWorkspace, 'fixture must expose window._workspace with a destroy() method');

    // Select scene range and click preview — this starts the polling loop
    await evalJs(`
      document.querySelector('.ew-preview [data-range-from]').value = '0';
      document.querySelector('.ew-preview [data-range-to]').value = '1';
      null
    `);
    await evalJs(`document.querySelector('.ew-preview [data-range-go]').click()`);

    // Wait for the range-draft POST to fire (job queued)
    await wait('window._rangeCalls >= 1');

    // Wait until at least one /api/jobs poll fires (poll starts 2s after job is queued)
    await wait('window._jobCalls >= 1');

    // Record count just before destroy
    const countBeforeDestroy = await evalJs('window._jobCalls');

    // Navigate away: call destroy() — must cancel the polling timer
    await evalJs('window._workspace.destroy()');

    // Wait 5 s — two more polls (each 2 s) would fire if the timer was NOT cancelled
    await new Promise((r) => setTimeout(r, 5000));

    const countAfterWait = await evalJs('window._jobCalls');

    // With the bug: 2+ more polls fire → countAfterWait - countBeforeDestroy >= 2
    // With the fix: timer cancelled → no new polls → delta == 0 (or 1 for an in-flight req)
    const delta = countAfterWait - countBeforeDestroy;
    assert.ok(
      delta <= 1,
      `polling must stop on destroy(): got ${delta} more /api/jobs calls after unmount (expected 0; 1 tolerated for in-flight)`,
    );
  });
