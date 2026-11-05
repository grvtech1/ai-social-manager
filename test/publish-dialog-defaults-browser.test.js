// R4-W1 Q3 browser test: the Publish dialog on the real public/ files, with a canned API (no database, no packages).
// Default = the next free slot, already filled; the button says what will happen; Now and Pick a time change the button;
// an empty picked time cannot be sent; a Facebook video over 90 s is blocked inside the dialog with the reason and the
// existing "Make Facebook version" action. Same CDP pattern as test/c2-studio-review-browser.test.js; skipped without a
// browser. Run it alone, one heavy job at a time.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';

const PUBLIC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const TYPES = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.html': 'text/html; charset=utf-8' };
const HOUR = 3_600_000;

const PAGE = '<!doctype html><html><head>'
  + '<meta name="csrf-token" content="fixture"><meta name="viewport" content="width=device-width, initial-scale=1">'
  + '<link rel="stylesheet" href="/css/app.css"><link rel="stylesheet" href="/css/studio.css">'
  + '</head><body><main id="view"></main><div id="modal-root"></div><div id="toasts"></div>'
  + '<script type="module" src="/fixture.js"></script></body></html>';

const FIXTURE = "import {openPublish} from '/js/views/studio.js';import {state} from '/js/lib.js';"
  + "state.settings={publishing:{platforms:['youtube','instagram','facebook'],mode:'publish_approved',timezone:'Asia/Kolkata',postTimes:{youtube:'18:30',instagram:'18:30',facebook:'18:30'}}};"
  + "state.tz='Asia/Kolkata';"
  + "window.openIt=(item,media)=>openPublish(item,()=>{window.refreshed=(window.refreshed||0)+1;},media);window.ready=true;";

// A canned server: the real static files plus the four calls the dialog makes.
async function start(t, { posts = [] } = {}) {
  const seen = { published: [], fbCalls: [], postsServed: false };
  const json = (res, data, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true, data, error: null })); };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/') { res.writeHead(200, { 'content-type': TYPES['.html'] }); return res.end(PAGE); }
    if (url.pathname === '/fixture.js') { res.writeHead(200, { 'content-type': TYPES['.js'] }); return res.end(FIXTURE); }
    if (url.pathname === '/api/accounts') return json(res, { instagram: { details: {} } });
    if (url.pathname === '/api/posts') { seen.postsServed = true; return json(res, posts); }
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (req.method === 'POST' && /\/publish$/.test(url.pathname)) { seen.published.push(JSON.parse(body || '{}')); return json(res, { postIds: ['p1'] }, 201); }
      if (req.method === 'POST' && /\/fb-version/.test(url.pathname)) { seen.fbCalls.push(url.pathname); return json(res, {}); }
      const file = path.resolve(PUBLIC, `.${url.pathname}`);
      if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file)) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
      res.end(fs.readFileSync(file));
    });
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
    if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text}: ${r.exceptionDetails.exception?.description ?? ''}`);
    return r.result.value;
  };
  const wait = async (expression) => {
    for (let i = 0; i < 100; i++) {
      if (await evalJs(expression)) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`Timed out: ${expression}\nPage: ${await evalJs('document.body?.innerText?.slice(0,500)')}`);
  };
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }, sessionId);
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` }, sessionId);
  await wait('window.ready === true');
  return { evalJs, wait, seen };
}

const ITEM = { id: 'c_1', title: 'Test video', scheduled_at: null };
const open = async (page, media = { durationS: 58, fbReady: false, fbNeedsReview: false }) => {
  await page.evalJs(`window.openIt(${JSON.stringify(ITEM)}, ${JSON.stringify(media)})`);
  await page.wait(`document.querySelector('.modal [data-go]') !== null`);
  // The dialog asks the server for the other posts, then works out the slot: wait for the answer and one more beat.
  for (let i = 0; i < 50 && !page.seen.postsServed; i++) await new Promise((r) => setTimeout(r, 100));
  await new Promise((r) => setTimeout(r, 300));
};
const goLabel = (page) => page.evalJs(`document.querySelector('.modal [data-go]').textContent.trim()`);
const pick = (page, value) => page.evalJs(`(() => { const r = document.querySelector('.modal [name=when][value=${value}]'); r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); })()`);
const SCHEDULE_LABEL = /^Schedule for (today|tomorrow|[A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2}), \d{1,2}:\d{2} (AM|PM)$/;

test('Publish dialog: the default is the next free slot, already filled, and the button names it', { skip: !locateBrowser(), timeout: 90_000 }, async (t) => {
  const page = await start(t);
  await open(page);
  assert.equal(await page.evalJs(`document.querySelector('.modal [name=when]:checked').value`), 'slot', 'Next free slot is chosen');
  assert.deepEqual(await page.evalJs(`[...document.querySelectorAll('.modal [name=when]')].map((r) => r.value)`), ['slot', 'now', 'pick']);
  assert.match(await goLabel(page), SCHEDULE_LABEL);
  assert.equal(await page.evalJs(`document.querySelector('.modal [data-go]').disabled`), false);
  assert.equal(await page.evalJs(`document.querySelector('.modal [data-pick]').hidden`), true, 'date and time stay out of the way until "Pick a time"');
  assert.match(await page.evalJs(`document.querySelector('.modal [data-slot-text]').textContent`), /\d:\d\d (AM|PM)/, 'the slot is written next to the choice');
  assert.doesNotMatch(await page.evalJs(`document.querySelector('.modal').innerText`), /approval hash|freshness re-check/, 'the jargon line is behind "How publishing works"');
  assert.equal(await page.evalJs(`document.querySelector('.modal details summary').textContent.trim()`), 'How publishing works');
  await page.evalJs(`document.querySelector('.modal [data-go]').click()`);
  await page.wait(`window.refreshed === 1`);
  const sent = page.seen.published[0];
  assert.match(sent.date, /^\d{4}-\d{2}-\d{2}$/, 'a date was sent');
  assert.equal(sent.time, '18:30');
  assert.deepEqual(sent.platforms, ['youtube', 'instagram', 'facebook']);
});

test('Publish dialog: the next free slot keeps a day away from other videos (one a day)', { skip: !locateBrowser(), timeout: 90_000 }, async (t) => {
  // A video scheduled at 18:30 India time (13:00 UTC) on each of the next 4 days.
  const day0 = Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate(), 13, 0);
  const posts = [-1, 0, 1, 2, 3].map((i) => ({ content_id: `v${i}`, title: `Other ${i}`, state: 'scheduled', scheduled_at: new Date(day0 + i * 24 * HOUR).toISOString() }));
  const page = await start(t, { posts });
  await open(page);
  await page.evalJs(`document.querySelector('.modal [data-go]').click()`);
  await page.wait(`window.refreshed === 1`);
  const { date, time } = page.seen.published[0];
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const slot = Date.UTC(y, m - 1, d, hh, mm) - 5.5 * HOUR;
  for (const p of posts) assert.ok(Math.abs(slot - Date.parse(p.scheduled_at)) >= 20 * HOUR, `${date} ${time} is 20 h or more from ${p.scheduled_at}`);
});

test('Publish dialog: Now and Pick a time change the button; an empty picked time cannot be sent', { skip: !locateBrowser(), timeout: 90_000 }, async (t) => {
  const page = await start(t);
  await open(page);
  await pick(page, 'now');
  assert.equal(await goLabel(page), 'Publish now to 3 platforms');
  await page.evalJs(`(() => { const c = document.querySelector('.modal [name=pf][value=instagram]'); c.checked = false; c.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  assert.equal(await goLabel(page), 'Publish now to 2 platforms');
  await pick(page, 'pick');
  assert.equal(await page.evalJs(`document.querySelector('.modal [data-pick]').hidden`), false, 'Pick a time shows day and time');
  assert.match(await goLabel(page), SCHEDULE_LABEL, 'the picked time starts as the slot and the label names it');
  // Clear the day and press the button: nothing is sent, the error sits beside the field and the field has focus.
  await page.evalJs(`(() => { const d = document.querySelector('.modal [name=date]'); d.value = ''; d.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  assert.equal(await goLabel(page), 'Schedule', 'no time, no promise in the button');
  await page.evalJs(`document.querySelector('.modal [data-go]').click()`);
  assert.equal(page.seen.published.length, 0, 'nothing was sent');
  assert.match(await page.evalJs(`document.querySelector('.modal [data-err="when"]').textContent`), /day and time/i);
  assert.equal(await page.evalJs(`document.querySelector('.modal [data-err="when"]').getAttribute('role')`), 'alert', 'the error is announced');
  assert.equal(await page.evalJs(`document.activeElement?.getAttribute('name')`), 'date', 'focus moved to the field that needs fixing');
  assert.equal(await page.evalJs(`document.querySelector('.modal [name=date]').getAttribute('aria-invalid')`), 'true');
  // Now publish at once: no date or time is sent.
  await pick(page, 'now');
  await page.evalJs(`document.querySelector('.modal [data-go]').click()`);
  await page.wait(`window.refreshed === 1`);
  assert.equal(page.seen.published[0].date, undefined);
  assert.deepEqual(page.seen.published[0].platforms, ['youtube', 'facebook']);
});

test('Publish dialog: a Facebook video over 90 s is blocked inside the dialog with the reason and the Make Facebook version action', { skip: !locateBrowser(), timeout: 90_000 }, async (t) => {
  const page = await start(t);
  await open(page, { durationS: 120, fbReady: false, fbNeedsReview: false });
  const fb = `document.querySelector('.modal [name=pf][value=facebook]')`;
  assert.equal(await page.evalJs(`${fb}.disabled`), true, 'Facebook cannot be ticked');
  assert.equal(await page.evalJs(`${fb}.checked`), false);
  const reason = await page.evalJs(`document.querySelector('.modal [data-fb-why]').textContent`);
  assert.match(reason, /120 s/);
  assert.match(reason, /90 s/);
  assert.equal(await page.evalJs(`${fb}.getAttribute('aria-describedby')`), await page.evalJs(`document.querySelector('.modal [data-fb-why]').id`), 'the reason is tied to the box');
  await pick(page, 'now');
  assert.equal(await goLabel(page), 'Publish now to 2 platforms', 'Facebook is not counted');
  assert.equal(await page.evalJs(`document.querySelector('.modal [data-fb-fix]').textContent.trim()`), 'Make Facebook version');
  await page.evalJs(`document.querySelector('.modal [data-fb-fix]').click()`);
  await page.wait(`window.refreshed === 1`);
  assert.deepEqual(page.seen.fbCalls, ['/api/content/c_1/fb-version']);
  assert.equal(page.seen.published.length, 0, 'making the version does not publish');
});

test('Publish dialog: a Facebook video of 90 s or less, or with its checked Facebook version, can go to Facebook', { skip: !locateBrowser(), timeout: 90_000 }, async (t) => {
  const page = await start(t);
  await open(page, { durationS: 120, fbReady: true, fbNeedsReview: false });
  assert.equal(await page.evalJs(`document.querySelector('.modal [name=pf][value=facebook]').disabled`), false);
  assert.equal(await page.evalJs(`document.querySelector('.modal [data-fb-fix]')`), null);
});
