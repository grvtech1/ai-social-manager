// Browser test: a video whose post waits in the manual check. The real Videos route (public/v2) and the real old
// publishing view; the app server is a fetch stub that records every change (window.__sent). At 390 and 1280: the saved
// words and both ways out on the video page, Retry only after a confirm that warns of a second post, his own link
// recorded for the right platform, nothing to retry while a job checks it, and the page following the check. When he
// approved the video again since, "Not on my account" takes the place of Retry and closes the post only after a confirm.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-manual-check-browser.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(root, 'public');
const skip = !locateBrowser() ? 'no browser installed' : false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };

const FIXTURE_HTML = '<!doctype html><html lang="en" data-look="reelpop" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="csrf-token" content="x"><link rel="stylesheet" href="/v2/css/fixture.css"></head><body><div class="app"><main id="view" data-kind="v2" tabindex="-1"></main></div><div id="announce-polite"></div><div id="alert-region"></div><div id="modal-root"></div><div id="toasts" class="toasts"></div><script type="module" src="/fixture.js"></script></body></html>';

// c1: a video left "uploading" whose Instagram post waits for him. ?manual=0: the app is still checking it by itself.
// ?checking=1: a job checks it right now. ?approval=0: he rejected the video meanwhile. ?view=old: the old publishing
// view, ?view=studio: the old Studio page, instead of the new video page. ?gone=1: the post is from an earlier version and
// its approval is not the active one.
const FIXTURE_JS = `
const query = new URLSearchParams(location.search);
const NOW = Date.now(); const iso = (ms) => new Date(ms).toISOString(); const AT = iso(NOW - 600000);
const HINT = 'Open Instagram: if the video is there, press "I posted it myself" (old page: "Record manual post") and paste its link; if it is not there, press Retry to upload it again.';
const item = { id: 'c1', title: 'Video c1', state: 'uploading', created_at: AT, updated_at: AT, current_version_id: 'v1', approved_version_id: 'v1', approvalId: 'a1', target_platforms_json: '["instagram"]' };
const post = { id: 'p1', content_id: 'c1', title: 'Video c1', platform: 'instagram', state: 'needs_reconciliation', mode: 'publish', needsManualCheck: query.get('manual') !== '0', checking: query.get('checking') === '1',
  recovery_hint: HINT, version_id: 'v1', approval_id: 'a1', scheduled_at: AT, updated_at: AT, attemptsLog: [] };
window.__post = post;
const gone = query.get('gone') === '1';
const approvalId = gone ? 'a2' : 'a1';
if (gone) {
  Object.assign(post, { approvalGone: true, version_id: 'v0', recovery_hint: 'This post was made with an earlier approval. If the video is not there, press "Not on my account".' });
  Object.assign(item, { state: 'approved', approvalId });
}
if (query.get('approval') === '0') Object.assign(item, { state: 'rejected', approved_version_id: null, approvalId: null });
const answer = (data) => new Response(JSON.stringify({ ok: true, data }), { headers: { 'content-type': 'application/json' } });
window.fetch = async (url, opts = {}) => {
  const p = new URL(url, location.href).pathname;
  if (opts.method && opts.method !== 'GET') {
    (window.__sent ??= []).push({ path: p, body: JSON.parse(opts.body ?? 'null') });
    if (p === '/api/posts/p1/retry') { Object.assign(post, { state: 'scheduled', needsManualCheck: false, recovery_hint: null }); return answer(post); }
    if (p === '/api/content/c1/manual-post') { Object.assign(post, { state: 'published', needsManualCheck: false, mode: 'manual', published_at: iso(Date.now()) }); item.state = 'published'; return answer({ ...post, verification: { status: 'unknown' } }); }
    if (p === '/api/posts/p1/cancel') { Object.assign(post, { state: 'cancelled', needsManualCheck: false, approvalGone: false, recovery_hint: null, last_error: 'Closed.' }); return answer(post); }
    return answer({});
  }
  if (p === '/api/overview') return answer({ alerts: [], worker: { running: true }, counts: {} });
  if (p === '/api/content') return answer([item]);
  if (p === '/api/posts') return answer([{ ...post }]);
  if (p === '/api/accounts') return answer({ mode: 'publish_approved', youtube: { status: 'disconnected', requestedScopes: [] }, instagram: { status: 'disconnected', details: {} }, facebook: { status: 'disconnected', requestedScopes: [], details: {} } });
  if (p === '/api/bundles') return answer([]);
  if (p.startsWith('/api/jobs') || p.endsWith('/jobs')) return answer([]);
  if (p !== '/api/content/c1') return answer({});
  return answer({ item: { ...item, language: 'en', targetPlatforms: ['instagram'] }, version: { id: 'v1', version_no: 1, package: { scenes: [] } }, versions: [], render: { id: 'r1', duration_s: 30 }, qc: null,
    approvals: [{ id: approvalId, version_id: 'v1', render_id: 'r1', decision: 'approved', revoked_at: null }], posts: [{ ...post }], urls: {}, next: { text: '' }, costs: 0 });
};
if (query.get('view') === 'old') {
  const { render } = await import('/js/views/publishing.js');
  await render(document.getElementById('view'));
} else if (query.get('view') === 'studio') {
  const { render } = await import('/js/views/studio.js');
  await render(document.getElementById('view'), ['c1']);
} else {
  location.hash = '#/videos/c1';
  const { render } = await import('/v2/features/videos/videos.route.js');
  const { getAppData } = await import('/v2/core/store.js');
  const { state: shell } = await import('/v2/core/dom.js');
  shell.settings = { publishing: { timezone: 'Asia/Kolkata', platforms: ['instagram'], postTimes: { youtube: '18:30' } } };
  shell.tz = 'Asia/Kolkata';
  window.__page = render(document.getElementById('view'), ['c1'], {});
  window.__reload = () => getAppData().load({ force: true });
  await getAppData().load();
}
window.__ready = true;
`;

function startFixtureServer() {
  const v2css = fs.readFileSync(path.join(PUBLIC, 'v2', 'css', 'v2.css'), 'utf8');
  const wanted = [['components/primitives.css', 'components'], ['components/widgets.css', 'components'], ['features/videos.css', 'features']];
  const cssText = wanted.reduce((css, [file, layer]) => (css.includes(file) ? css : css.replace(/(@layer [^;]+;)/, `$1\n@import url('./${file}') layer(${layer});`)), v2css);
  const generated = { '/fixture.html': ['text/html', FIXTURE_HTML], '/fixture.js': ['text/javascript', FIXTURE_JS], '/v2/css/fixture.css': ['text/css', cssText] };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const gen = generated[url.pathname];
    if (gen) { res.writeHead(200, { 'content-type': gen[0] }); res.end(gen[1]); return; }
    const file = path.join(PUBLIC, path.normalize(decodeURIComponent(url.pathname)));
    if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

let booting = null;
function boot() {
  booting ??= (async () => {
    const { server, port } = await startFixtureServer();
    const browser = await launchBrowser({ width: 1280, height: 900 });
    const { cdp } = browser;
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const send = (m, p = {}) => cdp.send(m, p, sessionId);
    await send('Page.enable');
    await send('Runtime.enable');
    const errors = [];
    cdp.on('Runtime.exceptionThrown', (p, sid) => { if (sid === sessionId) errors.push(String(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text)); });
    const evalJs = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text}: ${r.exceptionDetails.exception?.description ?? ''}`);
      return r.result.value;
    };
    const until = async (expression, tries = 50) => { for (let i = 0; i < tries; i += 1) { if (await evalJs(expression).catch(() => false)) return true; await sleep(100); } return false; };
    const open = async ({ width = 1280, query = '', ready = 'Boolean(document.querySelector("#vdetail .vd-title"))' } = {}) => {
      await send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 600 });
      await send('Page.navigate', { url: `http://127.0.0.1:${port}/fixture.html?n=${Math.random()}${query}` });
      assert.equal(await until('window.__ready === true', 100), true, `the fixture page drew (${errors.join(' | ')})`);
      assert.equal(await until(ready), true, 'the page drew');
      await sleep(300);
    };
    return { evalJs, until, open, errors, close: async () => { await browser.close().catch(() => {}); server.close(); } };
  })();
  return booting;
}
test.after(async () => { if (booting) await (await booting).close(); });

const SENT = '(window.__sent ?? [])';
const STATUS = 'document.querySelector("#vdetail [data-slot=status]")';
const button = (action) => `${STATUS}.querySelector('[data-action="${action}"]')`;
const dialogs = 'document.querySelectorAll("dialog[open]").length';
const inDialog = (role) => `document.querySelector("dialog[open] [data-dialog-role=${role}]")`;

for (const width of [390, 1280]) {
  test(`${width} px: the video page shows the saved words and both ways out, and nothing calls it uploading`, { skip }, async () => {
    const { evalJs, open, errors } = await boot();
    await open({ width });
    const status = await evalJs(`${STATUS}.textContent`);
    assert.ok(status.includes('Instagram needs your check.'), status);
    assert.ok(status.includes('press "I posted it myself"'), status);
    assert.equal(await evalJs(`${button('manual-check-link')}.textContent.trim()`), 'I posted it myself…');
    assert.equal(await evalJs(`${button('manual-check-retry')}.textContent.trim()`), 'Retry…');
    const all = await evalJs('document.getElementById("view").textContent');
    assert.doesNotMatch(all, /Uploading now|sending it out|upload failed/);
    assert.ok(all.includes('Needs your check'), 'the Publishing tab says so');
    if (width >= 600) assert.ok((await evalJs('document.querySelector("#vlist").textContent')).includes('Instagram needs your check'), 'the list row');
    await evalJs('document.querySelector("#vdetail .vd-acts .pp-menu__btn").click()');
    assert.ok((await evalJs('[...document.querySelectorAll("#vdetail .pp-menu__item")].map((b) => b.textContent.trim())')).includes('I posted it myself…'));
    if (width < 600) {
      const heights = await evalJs(`[${button('manual-check-link')}, ${button('manual-check-retry')}].map((b) => Math.round(b.getBoundingClientRect().height))`);
      assert.ok(heights.every((h) => h >= 44), `44 px targets (${heights})`);
    }
    assert.equal(await evalJs('document.documentElement.scrollWidth <= innerWidth'), true, 'no sideways overflow');
    assert.deepEqual(errors, []);
  });

  test(`${width} px: Retry asks first, warns of a second post, and sends only after the confirm`, { skip }, async () => {
    const { evalJs, until, open, errors } = await boot();
    await open({ width });
    await evalJs(`${button('manual-check-retry')}.click()`);
    assert.equal(await until(`${dialogs} === 1`), true, 'one dialog');
    const text = await evalJs('document.querySelector("dialog[open]").textContent');
    assert.ok(text.includes('Open your Instagram account first') && text.includes('second post'), text);
    assert.equal(await until(`document.activeElement === ${inDialog('cancel')}`), true, 'the focus starts on Not now');
    await evalJs(`${inDialog('cancel')}.click()`);
    assert.equal(await until(`${dialogs} === 0`), true);
    assert.deepEqual(await evalJs(SENT), [], 'Not now sends nothing');

    assert.equal(await until(`!${button('manual-check-retry')}.hasAttribute('aria-busy')`), true);
    await evalJs(`${button('manual-check-retry')}.click()`);
    assert.equal(await until(`${dialogs} === 1`), true);
    await evalJs(`${inDialog('confirm')}.click()`);
    assert.equal(await until(`${SENT}.length === 1`), true);
    assert.deepEqual(await evalJs(SENT), [{ path: '/api/posts/p1/retry', body: null }]);
    assert.equal(await until(`!${button('manual-check-retry')}`), true, 'the page was read again');
    assert.deepEqual(errors, []);
  });

  test(`${width} px: "I posted it myself" records his link for that platform`, { skip }, async () => {
    const { evalJs, until, open, errors } = await boot();
    await open({ width });
    await evalJs(`${button('manual-check-link')}.click()`);
    assert.equal(await until('Boolean(document.querySelector("#modal-root [name=url]"))'), true, 'the dialog opened');
    assert.equal(await evalJs('document.querySelector("#modal-root [name=platform]").value'), 'instagram');
    await evalJs('(() => { document.querySelector("#modal-root [name=url]").value = "https://www.instagram.com/reel/ABC123xyz/"; document.querySelector("#modal-root [data-go]").click(); })()');
    assert.equal(await until(`${SENT}.length === 1`), true);
    assert.deepEqual(await evalJs(SENT), [{ path: '/api/content/c1/manual-post', body: { platform: 'instagram', url: 'https://www.instagram.com/reel/ABC123xyz/' } }]);
    assert.equal(await until(`!${button('manual-check-link')}`), true, 'the page was read again');
    assert.deepEqual(errors, []);
  });
}

test('while a job checks it there is no Retry, and the page says why', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ query: '&checking=1' });
  assert.equal(await evalJs(`${button('manual-check-retry')}`), null);
  assert.ok(await evalJs(`Boolean(${button('manual-check-link')})`));
  assert.ok((await evalJs(`${STATUS}.textContent`)).includes('The app is checking right now.'));
});

test('an open page shows both ways out as soon as the check gives up, with no change to the video itself', { skip }, async () => {
  const { evalJs, until, open } = await boot();
  await open({ query: '&manual=0' });
  assert.equal(await evalJs(`${button('manual-check-retry')}`), null);
  await evalJs('(() => { window.__post.needsManualCheck = true; return window.__reload(); })()');
  assert.equal(await until(`Boolean(${button('manual-check-retry')})`), true);
});

const OLD_ROW = 'document.querySelector("#view table")';
const OLD = { query: '&view=old', ready: `Boolean(${OLD_ROW})` };

test('the old publishing view (inside "Open publishing tools"): Retry on a manual-check post asks first', { skip }, async () => {
  const { evalJs, until, open } = await boot();
  await open(OLD);
  await evalJs('(() => { window.__asked = []; window.confirm = (m) => { window.__asked.push(m); return false; }; document.querySelector("[data-retry=p1]").click(); })()');
  await sleep(200);
  const asked = await evalJs('window.__asked');
  assert.equal(asked.length, 1);
  assert.match(asked[0], /Open your Instagram account first.*second post/);
  assert.deepEqual(await evalJs(SENT), []);
  await evalJs('(() => { window.confirm = () => true; document.querySelector("[data-retry=p1]").click(); })()');
  assert.equal(await until(`${SENT}.length === 1`), true);
});

const RECORD = 'document.querySelector("#view [data-act=manual]")';
const studio = (query = '') => ({ query: `&view=studio${query}`, ready: 'Boolean(document.querySelector("#view .detail-head"))' });

for (const [what, query] of [['while the video is uploading', ''], ['after he rejected the video', '&approval=0']]) {
  test(`the old Studio offers "Record manual post" for a manual-check post ${what}`, { skip }, async () => {
    const { evalJs, until, open, errors } = await boot();
    await open(studio(query));
    assert.equal(await until(`Boolean(${RECORD})`), true, errors.join(' | '));
    assert.equal(await evalJs(`${RECORD}.textContent.trim()`), 'Record manual post');
    await evalJs(`${RECORD}.click()`);
    assert.equal(await until('Boolean(document.querySelector("#modal-root [name=url]"))'), true, 'the dialog opened');
    assert.equal(await evalJs('document.querySelector("#modal-root [name=platform]").value'), 'instagram');
    await evalJs('(() => { document.querySelector("#modal-root [name=url]").value = "https://www.instagram.com/reel/ABC123xyz/"; document.querySelector("#modal-root [data-go]").click(); })()');
    assert.equal(await until(`${SENT}.length === 1`), true);
    assert.equal((await evalJs(SENT))[0].path, '/api/content/c1/manual-post');
  });
}

test('the old Studio does not offer it for a video the app is simply uploading', { skip }, async () => {
  const { evalJs, until, open } = await boot();
  await open(studio('&manual=0'));
  assert.equal(await until('Boolean(document.querySelector("#view [data-act=upload]"))'), true);
  assert.equal(await evalJs(RECORD), null);
});

test('the new video page still offers the link after he rejected the video', { skip }, async () => {
  const { evalJs, until, open } = await boot();
  await open({ query: '&approval=0' });
  await evalJs('document.querySelector("#vdetail .vd-acts .pp-menu__btn").click()');
  assert.ok((await evalJs('[...document.querySelectorAll("#vdetail .pp-menu__item")].map((b) => b.textContent.trim())')).includes('I posted it myself…'));
  await evalJs(`${button('manual-check-link')}.click()`);
  assert.equal(await until('Boolean(document.querySelector("#modal-root [name=url]"))'), true);
});

test('the old publishing view offers no Retry while a job checks the post', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ ...OLD, query: '&view=old&checking=1' });
  assert.equal(await evalJs('document.querySelector("[data-retry=p1]")'), null);
});

for (const width of [390, 1280]) {
  test(`${width} px: with the approval gone, "Not on my account" asks first and closes the post only after the confirm`, { skip }, async () => {
    const { evalJs, until, open, errors } = await boot();
    await open({ width, query: '&gone=1' });
    assert.equal(await evalJs(`${button('manual-check-retry')}`), null);
    assert.equal(await evalJs(`${button('manual-check-close')}.textContent.trim()`), 'Not on my account…');
    assert.ok(await evalJs(`Boolean(${button('manual-check-link')})`), 'the link is still offered');
    if (width < 600) assert.ok(await evalJs(`Math.round(${button('manual-check-close')}.getBoundingClientRect().height) >= 44`), '44 px target');
    assert.equal(await evalJs('document.documentElement.scrollWidth <= innerWidth'), true, 'no sideways overflow');

    await evalJs(`${button('manual-check-close')}.click()`);
    assert.equal(await until(`${dialogs} === 1`), true, 'one dialog');
    const text = await evalJs('document.querySelector("dialog[open]").textContent');
    assert.ok(text.includes('Open your Instagram account first') && text.includes('a second post can be created') && text.includes('uploads nothing'), text);
    assert.equal(await until(`document.activeElement === ${inDialog('cancel')}`), true, 'the focus starts on Not now');
    await evalJs(`${inDialog('cancel')}.click()`);
    assert.equal(await until(`${dialogs} === 0`), true);
    assert.deepEqual(await evalJs(SENT), [], 'Not now sends nothing');

    assert.equal(await until(`!${button('manual-check-close')}.hasAttribute('aria-busy')`), true);
    await evalJs(`${button('manual-check-close')}.click()`);
    assert.equal(await until(`${dialogs} === 1`), true);
    await evalJs(`${inDialog('confirm')}.click()`);
    assert.equal(await until(`Boolean(${button('publish')})`), true, 'Publish is offered again, for him to press');
    assert.deepEqual(await evalJs(SENT), [{ path: '/api/posts/p1/cancel', body: { notOnAccount: true } }], 'nothing else was sent');
    assert.deepEqual(errors, []);
  });
}

test('the old publishing view: with the approval gone there is no Retry, and "Not on my account" asks first', { skip }, async () => {
  const { evalJs, until, open } = await boot();
  await open({ ...OLD, query: '&view=old&gone=1' });
  assert.equal(await evalJs('document.querySelector("[data-retry=p1]")'), null);
  assert.equal(await evalJs('document.querySelector("[data-notmine=p1]").textContent.trim()'), 'Not on my account');
  await evalJs('(() => { window.__asked = []; window.confirm = (m) => { window.__asked.push(m); return false; }; document.querySelector("[data-notmine=p1]").click(); })()');
  await sleep(200);
  const asked = await evalJs('window.__asked');
  assert.equal(asked.length, 1);
  assert.match(asked[0], /Open your Instagram account first.*a second post can be created.*Nothing is uploaded/);
  assert.deepEqual(await evalJs(SENT), []);
  await evalJs('(() => { window.confirm = () => true; document.querySelector("[data-notmine=p1]").click(); })()');
  assert.equal(await until(`${SENT}.length === 1`), true);
  assert.deepEqual(await evalJs(SENT), [{ path: '/api/posts/p1/cancel', body: { notOnAccount: true } }]);
});

test('the old publishing view offers neither while a job checks the post, and only Retry while the approval holds', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ ...OLD, query: '&view=old&gone=1&checking=1' });
  assert.equal(await evalJs('document.querySelector("[data-notmine=p1]")'), null);
  await open(OLD);
  assert.equal(await evalJs('document.querySelector("[data-notmine=p1]")'), null);
  assert.ok(await evalJs('Boolean(document.querySelector("[data-retry=p1]"))'));
});
