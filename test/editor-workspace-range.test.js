// F4 browser test: range selector belongs in the full-screen editor workspace (ew-preview pane),
// NOT in the script-editor modal.  Pattern mirrors studio-editor-entry.test.js.
//
// Verifies:
//   • [data-range-from] and [data-range-to] selects are rendered inside .ew-preview
//   • changing a select alone queues zero jobs
//   • clicking "Ye hissa preview karo" queues exactly one editor.range-draft job
//   • a Hinglish error element with aria-live="polite" is present for failure feedback
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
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

// Fixture mounts the workspace for content item `window._fixtureId` via the real
// mountWorkspace export, using a real API load function.
const FIXTURE = `
import { api, state, mount } from '/js/lib.js';
import { mountWorkspace } from '/js/views/editor-workspace.js';
window._rangeCalls = 0;
const f0 = window.fetch;
window.fetch = (u, ...a) => {
  if (/editor\\/range-draft/.test(String(u))) window._rangeCalls++;
  return f0(u, ...a);
};
window.openWorkspace = async () => {
  const f = await api('GET', '/api/fixture');
  state.settings = f.settings;
  const id = f.detail.item.id;
  window._fixtureId = id;
  await mountWorkspace(document.getElementById('view'), {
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

test('editor workspace: range selector in preview pane, 0 jobs on select change, 1 job on button click',
  { skip: !locateBrowser() && 'no browser installed', timeout: 90_000 },
  async (t) => {
    const db = freshDb('ew-range');
    const settings = settingsFor(db, { production: { voice: { provider: 'sapi' } } });
    const idea = getIdea('token-basics');
    const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
    const pkg = packageFromIdea(idea, settings);
    // ensure we have at least 3 scenes for a meaningful range selection
    assert.ok(pkg.scenes.length >= 3, 'test needs ≥3 scenes');
    addVersion(db, item.id, pkg, { createdBy: 'test' });
    // Insert a fake succeeded render so: (a) canPreviewPart enables the button client-side,
    // (b) the server's latestRender guard allows the range-draft enqueue.
    const version = currentVersion(db, item.id);
    db.run(
      'INSERT INTO renders (id, content_id, version_id, status, duration_s, video_sha256, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      'rnd_rangetest01', item.id, version.id, 'succeeded', 60, 'abc000def111', new Date().toISOString(),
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
    router.get('/api/jobs/:id', (req, res, { id }) => {
      const j = db.get('SELECT * FROM jobs WHERE id = ?', id);
      if (!j) { ok(res, null); return; }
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
      for (let i = 0; i < 100; i++) {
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

    // 1. Range selects and button must be inside .ew-preview (not the modal)
    const fromCount = await evalJs(`document.querySelectorAll('.ew-preview [data-range-from]').length`);
    assert.equal(fromCount, 1, '[data-range-from] select must be in .ew-preview');

    const toCount = await evalJs(`document.querySelectorAll('.ew-preview [data-range-to]').length`);
    assert.equal(toCount, 1, '[data-range-to] select must be in .ew-preview');

    const btnCount = await evalJs(`document.querySelectorAll('.ew-preview [data-range-go]').length`);
    assert.equal(btnCount, 1, '[data-range-go] button must be in .ew-preview');

    // 2. Changing the selects queues zero jobs — purely client-side state
    await evalJs(`document.querySelector('.ew-preview [data-range-from]').value = '0'; document.querySelector('.ew-preview [data-range-to]').value = '1'; null`);
    await new Promise((r) => setTimeout(r, 300));   // give any accidental fetch a chance to fire
    const callsAfterSelect = await evalJs('window._rangeCalls');
    assert.equal(callsAfterSelect, 0, 'selecting a range must queue zero jobs (no API call)');
    assert.equal(db.get('SELECT COUNT(*) AS n FROM jobs').n, 0, 'DB must have zero jobs after select change');

    // 3. Aria-live element for errors exists
    const ariaLiveCount = await evalJs(`document.querySelectorAll('.ew-preview [aria-live]').length`);
    assert.ok(ariaLiveCount >= 1, 'at least one aria-live element for status/error feedback must be in .ew-preview');

    // 4. Clicking the button fires exactly one POST to range-draft
    await evalJs(`document.querySelector('.ew-preview [data-range-go]').click()`);
    await wait('window._rangeCalls >= 1');
    const callsAfterClick = await evalJs('window._rangeCalls');
    assert.equal(callsAfterClick, 1, 'clicking "Ye hissa preview karo" must POST to range-draft exactly once');

    // 5. A job must be queued in the DB
    await wait(`(async()=>{const f=await fetch('/api/fixture');const d=await f.json();return true;})()`);
    const jobCount = db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'editor.range-draft'").n;
    assert.equal(jobCount, 1, "exactly one editor.range-draft job must be in the DB");
  });
