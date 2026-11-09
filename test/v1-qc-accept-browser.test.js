// QC single tick on the OLD UI (the default Studio page), end to end through the real content routes: a video whose only
// failing check is a taste check opens the Approve window with ONE box, "I watched this version and it is fine as it
// is"; Approve stays grey and says why until he ticks it (and the other checks); approving stores the tick as accepted
// overrides bound to the render, with a qc.accept audit row. A hard check shows no box. Same CDP pattern as
// test/c2-studio-review-browser.test.js; skipped on machines without a browser.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { createRouter, ok, fail, serveFile, send } from '../src/web/http.js';
import { registerContent } from '../src/web/api-content.js';
import { registerTakes } from '../src/web/api-takes.js';
import { paths } from '../src/config.js';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';
import { parseJson } from '../src/core/util.js';

const PAGE = '<!doctype html><html><head><meta name="csrf-token" content="fixture"><meta name="viewport" content="width=device-width, initial-scale=1">'
  + '<link rel="stylesheet" href="/css/app.css"><link rel="stylesheet" href="/css/studio.css"></head><body><main id="view"></main><div id="modal-root"></div><div id="toasts"></div>'
  + '<script type="module" src="/fixture.js"></script></body></html>';
const fixtureFor = (itemId) => "import {render} from '/js/views/studio.js';import {state,api} from '/js/lib.js';"
  + "(async()=>{const s=await api('GET','/api/settings');state.settings=s.settings;state.tz=s.settings.publishing.timezone;"
  + "await render(document.getElementById('view'),['" + itemId + "']);window.studioReady=true;})().catch(err=>{window.studioError=String(err.message);console.error(err);});";

const TASTE = { id: 'series.length', status: 'fail', label: 'Length keeps the series promise', group: 'Craft', detail: '32.2s for "AI in 30 Seconds" (≤ 30s).', fix: 'Tighten the script.' };
const HARD = { id: 'facts.pack', status: 'fail', label: 'Only fact-pack facts', group: 'Accuracy', detail: 's2: "550" is in no confirmed fact', fix: 'Say it without that number.' };
const MANUAL = { id: 'presenter.review', status: 'manual', label: 'People on screen look right', group: 'Privacy', detail: 'Watch the whole video once.' };

async function seed(db, settings, checks) {
  const item = createContentItem(db, { title: 'Workflow vs agent', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), settings);
  const version = addVersion(db, item.id, { ...source, presenter: { mode: 'none', assetId: null, focusY: 0.4 } }, { createdBy: 'test' });
  const { renderId } = await fakeRenderAndQc(db, item.id, version.id, { qcResult: 'fail', checks });
  return { item, version, renderId };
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
  const browser = await launchBrowser({ width: 1280, height: 900 });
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
    throw new Error(`Timed out: ${expression}\nPage: ${await evalJs('document.body?.innerText?.slice(0,600)')}`);
  };
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` }, sessionId);
  await wait('window.studioReady || window.studioError');
  return { evalJs, wait };
}

// The page's next step ("2 checks did not pass. Fix them, or watch the video and tick ...") carries the Approve button.
const openApproveWindow = async (page) => {
  await page.wait(`document.querySelector('.next-step [data-next="approve"]') !== null`);
  assert.match(await page.evalJs(`document.querySelector('.next-step').textContent`), /I watched this version and it is fine as it is/);
  await page.evalJs(`document.querySelector('.next-step [data-next="approve"]').click()`);
  await page.wait(`document.querySelector('[data-go]') !== null`);
};

test('old UI: one tick in the Approve window accepts the taste fail; Approve says why until then; the approval is stored and audited', { skip: !locateBrowser(), timeout: 90_000 }, async (t) => {
  const db = freshDb('v1-qc-accept');
  const settings = settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const { item, renderId } = await seed(db, settings, [TASTE, MANUAL]);
  const page = await openStudio(t, db, settings, item.id);
  assert.equal(await page.evalJs('window.studioError ?? null'), null);
  await page.evalJs(`document.querySelector('#detail-tabs [data-tab="qc"]').click()`);
  await page.wait(`document.querySelector('.qc-decision') !== null`);
  assert.equal(await page.evalJs('document.body.innerText.includes("I like it")'), false, 'the old per-check button is gone');
  await openApproveWindow(page);
  assert.equal(await page.evalJs('document.querySelectorAll("[data-accept]").length'), 1, 'one box');
  assert.equal(await page.evalJs('document.querySelectorAll("[data-override-id]").length'), 0, 'no reason boxes');
  assert.match(await page.evalJs('document.body.innerText'), /I watched this version and it is fine as it is/);
  assert.equal(await page.evalJs('document.querySelector("[data-go]").disabled'), true);
  assert.equal(await page.evalJs('document.querySelector("[data-why]").textContent'), "Tick 'I watched this version' to approve");
  await page.evalJs('(() => { const b = document.querySelector("[data-accept]"); b.click(); })()');
  const acks = await page.evalJs('document.querySelectorAll("[data-ack]").length');
  assert.ok(acks >= 1);
  assert.equal(await page.evalJs('document.querySelector("[data-why]").textContent'), `Tick ${acks} check${acks === 1 ? '' : 's'} to approve`, 'the manual checks keep their own ticks');
  await page.evalJs('document.querySelectorAll("[data-ack]").forEach((b) => b.click())');
  assert.equal(await page.evalJs('document.querySelector("[data-go]").disabled'), false);
  await page.evalJs('document.querySelector("[data-go]").click()');
  await page.wait(`document.querySelector('[data-go]') === null`);
  const approval = db.get("SELECT * FROM approvals WHERE content_id = ? AND decision = 'approved'", item.id);
  assert.ok(approval, 'approved');
  assert.equal(approval.render_id, renderId);
  const [o] = parseJson(approval.overrides_json, []);
  assert.equal(o.id, 'series.length');
  assert.equal(o.accepted, true);
  assert.match(o.reason, /^Owner watched this version and accepted: Length keeps the series promise \(/);
  assert.equal(JSON.parse(db.get("SELECT details_json FROM audit_log WHERE action = 'qc.accept'").details_json).device, 'laptop');
  await page.wait(`/Accepted by you on/.test(document.body.innerText)`);
});

test('old UI: a hard check in the Approve window: no box, Approve says to fix it first', { skip: !locateBrowser(), timeout: 90_000 }, async (t) => {
  const db = freshDb('v1-qc-hard');
  const settings = settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const { item } = await seed(db, settings, [TASTE, HARD]);
  const page = await openStudio(t, db, settings, item.id);
  await page.evalJs(`document.querySelector('#detail-tabs [data-tab="qc"]').click()`);
  await page.wait(`document.querySelector('.qc-decision') !== null`);
  assert.equal(await page.evalJs(`document.querySelector('.qc-decision [data-next="approve"]').getAttribute('aria-disabled')`), 'true', 'the hard check keeps Approve shut on the card');
  assert.match(await page.evalJs('document.body.textContent'), /no tick for this one/i);
});
