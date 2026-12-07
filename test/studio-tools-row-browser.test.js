// 7 Dec browser test of the OLD video page (#/studio/<id>): the tool row has no "..." dropdown (every tool is a visible button, Cancel last),
// and a failed render says its reason once (the next-step box already says it: no render-failed box and no failed-job box repeats it).
// Same pattern as test/c2-studio-review-browser.test.js: the real server routes on a seeded database, the real page, a browser.
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/studio-tools-row-browser.test.js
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

const NO_VOICE = 'Uploaded narration is handled separately';
const PAGE = '<!doctype html><html><head>'
  + '<meta name="csrf-token" content="fixture">'
  + '<meta name="viewport" content="width=device-width, initial-scale=1">'
  + '<link rel="stylesheet" href="/css/app.css">'
  + '<link rel="stylesheet" href="/css/studio.css">'
  + '</head><body><main id="view"></main><div id="toasts"></div><div id="modal-root"></div>'
  + '<script type="module" src="/fixture.js"></script></body></html>';

const fixtureFor = (itemId) => "import {render} from '/js/views/studio.js';"
  + "import {state,api} from '/js/lib.js';"
  + "(async()=>{const s=await api('GET','/api/settings');state.settings=s.settings;"
  + "state.tz=s.settings.publishing.timezone;"
  + "await render(document.getElementById('view'),['" + itemId + "']);window.studioReady=true;})()"
  + ".catch(err=>{window.studioError=String(err.message);console.error(err);});";

function seedVideo(db, settings, { title, state, reason = null, failedRender = null, failedJobs = [] }) {
  const item = createContentItem(db, { title, series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), settings);
  const version = addVersion(db, item.id, { ...source, presenter: { mode: 'none', assetId: null, focusY: 0.4 } }, { createdBy: 'test' });
  if (failedRender) db.run("INSERT INTO renders (id, content_id, version_id, status, dir, video_path, error, created_at) VALUES ('rnd_failed', ?, ?, 'failed', '', '', ?, datetime('now'))", item.id, version.id, failedRender);
  failedJobs.forEach((message, i) => db.run("INSERT INTO jobs (id, type, payload_json, status, priority, attempts, max_attempts, run_after, last_error, created_at, updated_at) VALUES (?, 'content.render', ?, 'failed', 0, 1, 1, datetime('now'), ?, datetime('now', ?), datetime('now'))", `job_failed${i}`, JSON.stringify({ contentId: item.id }), message, `-${i + 1} minutes`));
  db.run('UPDATE content_items SET state = ?, state_reason = ? WHERE id = ?', state, reason, item.id);
  return item;
}

async function openStudio(t, db, settings, itemId, width) {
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
  const browser = await launchBrowser({ width, height: 900 });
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
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 }, sessionId);
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` }, sessionId);
  await wait('window.studioReady || window.studioError');
  assert.equal(await evalJs('window.studioError ?? null'), null);
  return { evalJs, wait };
}

const ROW = '[...document.querySelectorAll("#detail .production-row > .btn, #detail .production-row > .can-do-wrap > .btn")]';
const skip = !locateBrowser();

for (const width of [1280, 390]) {
  test(`old page, ${width} px, a script waiting for recording: every tool is a visible button in the row, Cancel last; no dropdown; nothing off the side`, { skip, timeout: 90_000 }, async (t) => {
    const db = freshDb(`studio-row-${width}`);
    const settings = settingsFor(db, { production: { voice: { provider: 'sapi' } } });
    const item = seedVideo(db, settings, { title: 'Row test video', state: 'scripted' });
    const page = await openStudio(t, db, settings, item.id, width);
    await page.wait('document.querySelector("#detail .production-row") !== null');
    assert.equal(await page.evalJs('document.querySelectorAll("[data-tools-more], .tools-more-dropdown, #detail .production-row [role=menu], #detail .production-row [aria-haspopup]").length'), 0, 'no dropdown');
    const labels = await page.evalJs(`${ROW}.map((b) => b.textContent.trim())`);
    for (const label of ['AI voice video', 'Record voice / camera', 'Add narration / media', 'Teleprompter', 'Layout & media', 'AI clips (free)…', 'Regenerate…', 'AI compare…', 'AI image…', 'Hinglish version', 'Reschedule', 'Reject', 'Cancel item']) {
      assert.ok(labels.includes(label), `${label} is a visible button of the row (${labels.join(' | ')})`);
    }
    assert.equal(labels.at(-1), 'Cancel item', 'Cancel is last');
    assert.equal(await page.evalJs(`${ROW}.every((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.left >= 0 && r.right <= innerWidth; })`), true, 'every button is on the screen');
    assert.equal(await page.evalJs('document.documentElement.scrollWidth <= innerWidth'), true, 'no sideways overflow');
    await page.evalJs('document.querySelector("#detail [data-act=aivoice]").click()');
    await page.wait('document.querySelector("#detail-tabs [data-tab=fullai]").classList.contains("active")');
    await page.evalJs('document.querySelector("#detail .production-row [data-act=regen]").click()');
    await page.wait('document.querySelector("#modal-root .modal") !== null');
  });
}

test('old page, 1280 px, a failed video with no voice: the blue box says so in plain words, its button opens AI voice video, and nothing repeats the raw sentence', { skip, timeout: 90_000 }, async (t) => {
  const db = freshDb('studio-row-failed');
  const settings = settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const item = seedVideo(db, settings, { title: 'Failed video', state: 'failed', reason: `Render failed: ${NO_VOICE}`, failedRender: NO_VOICE, failedJobs: [NO_VOICE, NO_VOICE] });
  const page = await openStudio(t, db, settings, item.id, 1280);
  await page.wait('document.querySelector("#detail .detail-head") !== null');
  const head = await page.evalJs('document.querySelector("#detail .detail-head").innerText');
  assert.equal(head.split('This video has no voice yet. Make the AI voice, or record it yourself.').length - 1, 1, `the step says it once:
${head}`);
  assert.equal(head.split(NO_VOICE).length - 1, 0, 'the raw sentence is not shown at all: not in the step, the render box or a job box');
  assert.equal(head.includes('Check job error, then retry'), false, 'no retry advice that would fail again');
  const repeats = await page.evalJs(`[...document.querySelectorAll("#detail .detail-head .alert")].filter((e) => /render failed|content.render/i.test(e.innerText)).length`);
  assert.equal(repeats, 0, 'no render-failed box and no failed-job box');
  assert.equal(await page.evalJs('document.querySelectorAll("#detail .detail-head .next-step").length'), 1);
  assert.equal(await page.evalJs('document.querySelector("#detail .next-step .btn-cta").textContent.trim()'), 'Make the AI voice');
  await page.evalJs('document.querySelector("#detail .next-step .btn-cta").click()');
  await page.wait('document.querySelector("#detail-tabs [data-tab=fullai]").classList.contains("active")');
});

test('old page, 1280 px, a failed render and a failed job with different messages: both are shown, each once', { skip, timeout: 90_000 }, async (t) => {
  const db = freshDb('studio-row-failed-two');
  const settings = settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const item = seedVideo(db, settings, { title: 'Failed twice', state: 'failed', reason: 'Render failed: the voice engine stopped', failedRender: 'The voice engine stopped', failedJobs: ['The disk is full', 'The disk is full'] });
  const page = await openStudio(t, db, settings, item.id, 1280);
  await page.wait('document.querySelector("#detail .detail-head") !== null');
  const head = await page.evalJs('document.querySelector("#detail .detail-head").innerText');
  assert.equal(head.split('The voice engine stopped').length - 1, 1, 'the render reason once');
  assert.equal(head.split('The disk is full').length - 1, 1, 'a different job message once, not twice');
});
