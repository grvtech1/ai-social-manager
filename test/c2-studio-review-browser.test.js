// C2 browser test: a video waiting for review (render + quality-check report) must open, and its Checks tab must
// show the decision card. The C2 decision card used canApprove/item from another function's scope, so the whole
// video page failed with "Could not load this view: canApprove is not defined" (caught by the screen run, 1 Nov).
// Same CDP pattern as test/wave-k1-browser.test.js; skipped on machines without a browser.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { createRouter, ok, fail, serveFile, send } from '../src/web/http.js';
import { registerContent } from '../src/web/api-content.js';
import { registerTakes } from '../src/web/api-takes.js';
import { paths } from '../src/config.js';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';

const PAGE = '<!doctype html><html><head>'
  + '<meta name="csrf-token" content="fixture">'
  + '<meta name="viewport" content="width=device-width, initial-scale=1">'
  + '<link rel="stylesheet" href="/css/app.css">'
  + '<link rel="stylesheet" href="/css/studio.css">'
  + '</head><body><main id="view"></main><div id="toasts"></div>'
  + '<script type="module" src="/fixture.js"></script></body></html>';

const fixtureFor = (itemId) => "import {render} from '/js/views/studio.js';"
  + "import {state,api} from '/js/lib.js';"
  + "(async()=>{const s=await api('GET','/api/settings');state.settings=s.settings;"
  + "state.tz=s.settings.publishing.timezone;"
  + "await render(document.getElementById('view'),['" + itemId + "']);window.studioReady=true;})()"
  + ".catch(err=>{window.studioError=String(err.message);console.error(err);});";

async function seedReviewItem(db, settings, { result, checks }) {
  const item = createContentItem(db, { title: 'Review test video', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), settings);
  const version = addVersion(db, item.id, { ...source, presenter: { mode: 'none', assetId: null, focusY: 0.4 } }, { createdBy: 'test' });
  db.run("INSERT INTO renders (id, content_id, version_id, status, dir, video_path, duration_s, tts_provider, timings_json, created_at) VALUES ('rnd_rev', ?, ?, 'succeeded', '', '', 30, 'upload', '{}', datetime('now'))", item.id, version.id);
  db.run("INSERT INTO qc_reports (id, content_id, version_id, render_id, result, checks_json, created_at) VALUES ('qc_rev', ?, ?, 'rnd_rev', ?, ?, datetime('now'))", item.id, version.id, result, JSON.stringify(checks));
  db.run("UPDATE content_items SET state = 'review_required' WHERE id = ?", item.id);
  return item;
}

async function openStudio(t, db, settings, itemId) {
  const router = createRouter();
  registerContent(router, { db, getSettings: () => settings, secrets: null });
  registerTakes(router, { db, secrets: null, getSettings: () => settings });
  router.get('/api/settings', (req, res) => ok(res, { settings, ops: { emergencyStop: false } }));
  const fixture = fixtureFor(itemId);
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      const match = router.match(req.method, url.pathname);
      if (match) return await match.handler(req, res, match.params, url);
      if (url.pathname === '/') return send(res, 200, PAGE, { 'content-type': 'text/html; charset=utf-8' });
      if (url.pathname === '/fixture.js') return send(res, 200, fixture, { 'content-type': 'text/javascript; charset=utf-8' });
      const file = path.resolve(paths.public, `.${url.pathname}`);
      if (!file.startsWith(paths.public + path.sep)) return send(res, 404, 'not found');
      return serveFile(req, res, file, paths.public);
    } catch (err) { fail(res, err); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));
  const browser = await launchBrowser({ width: 390, height: 844 });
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
    throw new Error(`Timed out: ${expression}\nPage: ${await evalJs('document.body?.innerText?.slice(0,400)')}`);
  };
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }, sessionId);
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` }, sessionId);
  await wait('window.studioReady || window.studioError');
  return { evalJs, wait };
}

const noLoadError = (page) => page.evalJs(`!/Could not load this view/.test(document.body.innerText)`);

test('C2 review page: a video in review opens, Checks shows the decision card with an active Approve', { skip: !locateBrowser(), timeout: 90_000 }, async (t) => {
  const db = freshDb('c2-review-ok');
  const settings = settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const item = await seedReviewItem(db, settings, { result: 'pass', checks: [{ id: 'hook.matches', status: 'pass', label: 'Hook' }] });
  const page = await openStudio(t, db, settings, item.id);
  assert.equal(await page.evalJs('window.studioError ?? null'), null);
  assert.equal(await noLoadError(page), true, 'the video page must not show "Could not load this view"');
  await page.evalJs(`document.querySelector('#detail-tabs [data-tab="qc"]').click()`);
  await page.wait(`document.querySelector('.qc-decision') !== null`);
  assert.equal(await noLoadError(page), true, 'the Checks tab must not break the page');
  assert.equal(await page.evalJs(`document.querySelector('.qc-decision [data-next="approve"]').getAttribute('aria-disabled')`), null, 'passing checks: Approve is active');
});

test('C2 review page: a failing check keeps Approve disabled in the decision card', { skip: !locateBrowser(), timeout: 90_000 }, async (t) => {
  const db = freshDb('c2-review-fail');
  const settings = settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const item = await seedReviewItem(db, settings, { result: 'fail', checks: [{ id: 'facts.pack', status: 'fail', label: 'Facts' }] });
  const page = await openStudio(t, db, settings, item.id);
  assert.equal(await noLoadError(page), true);
  await page.evalJs(`document.querySelector('#detail-tabs [data-tab="qc"]').click()`);
  await page.wait(`document.querySelector('.qc-decision') !== null`);
  assert.equal(await page.evalJs(`document.querySelector('.qc-decision [data-next="approve"]').getAttribute('aria-disabled')`), 'true', 'a non-overridable fail keeps Approve disabled');
});
