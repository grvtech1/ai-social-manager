// QC single tick on the NEW UI, in a real browser at 390 and 1280: a video whose checks fail on taste only shows the
// failing checks and ONE box; ticking it opens Approve (the manual check still needs its own tick), approving sends
// { accept } and then Publish opens the publish sheet; unticking blocks again; a re-render clears the tick and says why;
// a hard blocker names the check and offers no box. The real route, views and stylesheet; the server is a fetch stub.
// Set QC_SHOTS=<folder> to save a screenshot of each state.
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
const SHOTS = process.env.QC_SHOTS || '';

const FIXTURE_HTML = '<!doctype html><html lang="en" data-look="reelpop" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="csrf-token" content="x"><link rel="stylesheet" href="/v2/css/fixture.css"></head><body><div class="app"><main id="view" data-kind="v2" tabindex="-1"></main></div><div id="announce-polite"></div><div id="alert-region"></div><script type="module" src="/fixture.js"></script></body></html>';

// c1: review, two taste fails (one names a moment) + one manual check. c2: review, a hard fail + a taste fail. The stub answers
// GET /api/content/:id from the state below and applies POST approve the way the server does (accept only for this render).
const FIXTURE_JS = `
const NOW = Date.now();
const day = (n) => new Date(NOW - n * 86400000).toISOString();
const items = [
  { id: 'c1', title: 'Workflow vs agent', state: 'review_required', updated_at: day(1), current_version_id: 'v1', target_platforms_json: '["youtube","instagram"]' },
  { id: 'c2', title: 'Free Gemini changes', state: 'review_required', updated_at: day(2), current_version_id: 'v2', target_platforms_json: '["youtube","instagram"]' },
  { id: 'c3', title: 'AI agent war', state: 'review_required', updated_at: day(3), current_version_id: 'v3', target_platforms_json: '["youtube","instagram"]' },
];
const TASTE = { id: 'series.length', label: 'Length keeps the series promise', group: 'Craft', status: 'fail', detail: '32.2s for "AI in 30 Seconds" (≤ 30s).', fix: 'Tighten the script, speed up the voice, or rename the series.' };
const TASTE2 = { id: 'critic.loudness', label: 'Finished sound', group: 'Critic', status: 'fail', detail: '-17.1 LUFS (target -14), true peak -2.0 dBTP: a dropout at 12.40 s.', fix: 'Render again.' };
const HARD = { id: 'facts.pack', label: 'Only fact-pack facts', group: 'Accuracy', status: 'fail', detail: 's2: "550" is in no confirmed fact.', fix: 'Say it without that number, or cut the line.' };
const PRIV = { id: 'privacy.media', label: 'Screens show no private information', group: 'Privacy', status: 'fail', detail: 'Not yet privacy-checked: scene2-screen.mp4, scene3-screen.png.', fix: 'Open each one and look; then press "I checked it" next to it.' };
const SCREENS = { finding: 'pf1', groups: [
  { key: 'ast_a', name: 'scene2-screen.mp4', kind: 'screen recording', moments: [{ start: 4, end: 8 }], scan: '2 private details were found and blurred (email); 0 were kept as not private.', url: null },
  { key: 'ast_b', name: 'scene3-screen.png', kind: 'screenshot', moments: [{ start: 8.5, end: 12 }], scan: 'Not scanned by the app: look by eye.', url: null },
] };
const base = [{ id: 'p1', label: 'Encoding', group: 'Video', status: 'pass', detail: '' }, { id: 'presenter.review', label: 'People on screen look right', group: 'Privacy', status: 'manual', detail: 'Watch the whole video once.' }];
const state = { c1: { render: 'r1', fails: [TASTE, TASTE2], hard: [], approved: null }, c2: { render: 'r2', fails: [TASTE], hard: [HARD], approved: null }, c3: { render: 'r3', fails: [], hard: [PRIV], privacy: SCREENS, approved: null, screens: null } };
const finding = (c, render) => c.id + ':' + render + ':' + c.detail.length;
const detail = (id) => {
  const item = items.find((c) => c.id === id);
  const s = state[id];
  const checks = [...base, ...s.fails, ...s.hard];
  return { item: { ...item, language: 'en' }, version: { id: item.current_version_id, version_no: 3, package: { language: 'en', scenes: [] } },
    render: { id: s.render, duration_s: 32, timings: { scenes: [] } }, qc: { id: 'q' + s.render + (s.recheck ?? ''), render_id: s.render, result: 'fail', checks },
    urls: { video: '/media/none.mp4' }, next: { action: 'approve', text: 'Next.' }, qcOverridable: s.fails.map((c) => c.id), reviewRequired: false, costs: 0, posts: [],
    approvals: item.state === 'approved' ? [{ id: 'approval-' + id, version_id: item.current_version_id, render_id: s.render, decision: 'approved' }] : [],
    qcAccept: { renderId: s.render, versionId: item.current_version_id, acceptable: s.fails.map((c) => ({ id: c.id, finding: finding(c, s.render) })), hard: s.hard.map((c) => ({ id: c.id, why: c.id === 'privacy.media' ? 'Privacy: look at each flagged screen yourself and confirm nothing private is shown.' : 'Honesty: the video would state something that is not true or not backed.' })),
      accepted: s.approved, stale: null, privacy: s.privacy ?? null, screens: { checked: s.screens, stale: null } } };
};
const answer = (data, status = 200) => new Response(JSON.stringify(status === 200 ? { ok: true, data } : { ok: false, error: data }), { status, headers: { 'content-type': 'application/json' } });
window.fetch = async (url, opts = {}) => {
  const p = new URL(url, location.href).pathname;
  if (opts.method && opts.method !== 'GET') {
    const body = JSON.parse(opts.body ?? 'null');
    (window.__sent ??= []).push({ path: p, body });
    const m = /^\\/api\\/content\\/([^/]+)\\/approve$/.exec(p);
    if (m) {
      const s = state[m[1]]; const item = items.find((c) => c.id === m[1]);
      const screensOk = !s.privacy || (body.privacy && body.privacy.renderId === s.render && body.privacy.finding === s.privacy.finding && body.privacy.groups.length === s.privacy.groups.length);
      const tickOk = !s.fails.length || (body.accept && body.accept.renderId === s.render && body.accept.checks.length === s.fails.length);
      const ok = !s.hard.some((h) => h.id !== 'privacy.media') && screensOk && tickOk;
      if (!ok) return answer({ code: 'conflict', message: 'Quality checks have blocking failures' }, 409);
      item.state = 'approved'; item.updated_at = new Date().toISOString();
      s.approved = s.fails.length ? { at: new Date().toISOString(), checks: s.fails.map((c) => ({ id: c.id, label: c.label })) } : null;
      s.screens = s.privacy ? { at: new Date().toISOString() } : null;
    }
    return answer({ decision: 'approved' });
  }
  if (p === '/api/overview') return answer({ alerts: [], worker: { running: true }, counts: {} });
  if (p === '/api/content') return answer(items);
  if (p === '/api/posts') return answer([]);
  if (p.startsWith('/api/jobs')) return answer([]);
  if (p === '/api/accounts') return answer({ youtube: { status: 'connected' }, instagram: { status: 'connected' } });
  const m = /^\\/api\\/content\\/([^/]+)$/.exec(p);
  return m ? answer(detail(m[1])) : answer({});
};
const { getAppData } = await import('/v2/core/store.js');
window.__rerender = async (id) => { state[id].render = state[id].render + 'b'; const item = items.find((c) => c.id === id); item.updated_at = new Date().toISOString(); await getAppData().load({ force: true }); };
window.__recheck = async (id) => { state[id].recheck = 'b'; const item = items.find((c) => c.id === id); item.updated_at = new Date().toISOString(); await getAppData().load({ force: true }); };
const query = new URLSearchParams(location.search);
location.hash = query.get('hash') || '#/videos';
const { render } = await import('/v2/features/videos/videos.route.js');
const { parseHash } = await import('/v2/core/route-parse.js');
const { state: shell } = await import('/v2/core/dom.js');
shell.settings = { publishing: { timezone: 'Asia/Kolkata', postTimes: { youtube: '18:30' }, platforms: ['youtube', 'instagram'], mode: 'auto' } };
shell.tz = 'Asia/Kolkata';
const here = parseHash(location.hash);
window.__page = render(document.getElementById('view'), here.rest, here.params);
await getAppData().load();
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
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` })));
}

let booting = null;
function boot() {
  booting ??= (async () => {
    const { server, base } = await startFixtureServer();
    const browser = await launchBrowser({ width: 1280, height: 900 });
    const { cdp } = browser;
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const send = (m, p = {}) => cdp.send(m, p, sessionId);
    await send('Page.enable');
    await send('Runtime.enable');
    const evalJs = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text}: ${r.exceptionDetails.exception?.description ?? ''}`);
      return r.result.value;
    };
    const waitFor = async (expression, what) => {
      for (let i = 0; i < 60; i += 1) {
        if (await evalJs(expression).catch(() => false)) return;
        await sleep(150);
      }
      assert.fail(`timed out waiting for ${what}`);
    };
    const open = async ({ hash, width }) => {
      await send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 600 });
      await send('Page.navigate', { url: `${base}/fixture.html?n=${Math.random()}&hash=${encodeURIComponent(hash)}` });
      await waitFor('window.__ready === true', 'the fixture page');
      await waitFor('Boolean(document.querySelector("#vdetail .vd-title"))', 'the video page');
      await sleep(300);
    };
    const shot = async (name) => {
      if (!SHOTS) return;
      fs.mkdirSync(SHOTS, { recursive: true });
      const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
      fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
    };
    return { evalJs, open, waitFor, shot, close: async () => { await browser.close().catch(() => {}); server.close(); } };
  })();
  return booting;
}
test.after(async () => { if (booting) await (await booting).close(); });

const text = (sel) => `document.querySelector(${JSON.stringify(sel)})?.textContent ?? null`;
const primaryAction = 'document.getElementById("vd-primary")?.dataset.action';
const overflow = 'document.documentElement.scrollWidth - document.documentElement.clientWidth';

test('a second QC report for the same render clears a manual tick even if the report looks identical', { skip }, async () => {
  const { evalJs, open, waitFor } = await boot();
  await open({ hash: '#/videos/c1?tab=checks', width: 390 });
  const checked = 'document.querySelector("[data-manual]").checked';
  await evalJs('document.querySelector("[data-manual]").click()');
  assert.equal(await evalJs(checked), true);
  await evalJs('window.__recheck("c1")');
  await waitFor(`${checked} === false`, 'manual tick cleared after QC');
  assert.equal(await evalJs(primaryAction), 'open-checks');
  assert.equal(await evalJs('window.__sent?.length ?? 0'), 0);
});

for (const width of [390, 1280]) {
  test(`${width}: tick -> Approve -> Publish sheet reachable; untick blocks again; the body carries accept`, { skip }, async () => {
    const { evalJs, open, waitFor, shot } = await boot();
    await open({ hash: '#/videos/c1?tab=checks', width });
    assert.equal(await evalJs(text('#vdetail .status-line')), 'Needs a fix or your OK: 2 checks did not pass.');
    assert.equal(await evalJs('document.querySelectorAll("#vdetail [data-accept]").length'), 1, 'one box');
    assert.match(await evalJs(text('#vdetail .pp-tabs__panel[data-tab="checks"]')), /32\.2s for "AI in 30 Seconds" \(≤ 30s\)\./);
    assert.equal(await evalJs('document.querySelectorAll("#vdetail .warnlist [data-seek=\\"12.4\\"]").length'), 1, 'a chip for the moment named');
    assert.equal(await evalJs(primaryAction), 'open-checks');
    assert.equal(await evalJs(text('#vd-primary-why')), 'Tick "I watched this version" to approve');
    assert.equal(await evalJs(overflow), 0, 'no sideways scroll');
    await shot(`fixture-${width}-1-before`);

    await evalJs('(() => { const b = document.getElementById("qc-accept"); b.focus(); b.click(); })()');
    await waitFor(`document.querySelector("#vdetail .status-line")?.textContent === "Ready to approve: you accepted 2 checks."`, 'the ticked status');
    assert.equal(await evalJs('document.getElementById("qc-accept").checked'), true);
    assert.equal(await evalJs('document.activeElement?.id'), 'qc-accept', 'focus stays on the box after the redraw');
    assert.equal(await evalJs(text('#vd-primary-why')), 'Tick 1 check to approve', 'the manual check still needs its own tick');
    await waitFor(`/Checks accepted for this version\\./.test(document.getElementById("announce-polite").textContent)`, 'the polite announcement');

    await evalJs('(() => { const b = document.getElementById("qc-accept"); b.focus(); b.click(); })()');
    await waitFor(`document.querySelector("#vdetail .status-line")?.textContent === "Needs a fix or your OK: 2 checks did not pass."`, 'untick blocks again');
    assert.equal(await evalJs(text('#vd-primary-why')), 'Tick "I watched this version" to approve');

    await evalJs('(() => { const b = document.getElementById("qc-accept"); b.focus(); b.click(); })()');
    await waitFor('document.getElementById("qc-accept")?.checked === true', 'ticked again');
    await evalJs('document.querySelector("[data-manual]").click()');
    await waitFor(`${primaryAction} === 'approve'`, 'Approve enabled');
    await shot(`fixture-${width}-2-ticked`);
    await evalJs('document.getElementById("vd-primary").click()');
    await waitFor(`document.querySelector("#vdetail #vd-primary")?.getAttribute("data-action") === "publish"`, 'the Publish button after approving');
    const sent = await evalJs('window.__sent.find((s) => s.path === "/api/content/c1/approve").body');
    assert.deepEqual(sent.accept.checks.map((c) => c.id), ['series.length', 'critic.loudness']);
    assert.equal(sent.accept.renderId, 'r1');
    assert.equal(sent.overrides, undefined, 'no typed reasons');
    assert.deepEqual(sent.acknowledged, ['presenter.review']);
    assert.match(await evalJs(text('#vdetail .status-line')), /publish/i);
    await evalJs('document.querySelector(\'[data-tab="checks"][role="tab"], #vdetail [role="tab"]\')?.click()');
    await waitFor(`/Accepted by you on .*: 2 checks/.test(document.querySelector('#vdetail .pp-tabs__panel[data-tab="checks"]')?.textContent ?? '')`, '"Accepted by you on" in Checks');
    await shot(`fixture-${width}-3-approved`);
    await evalJs('document.getElementById("vd-primary").click()');
    await waitFor('Boolean(document.querySelector("dialog[open], [role=\\"dialog\\"][aria-modal=\\"true\\"]"))', 'the publish sheet');
    await shot(`fixture-${width}-4-publish-sheet`);
  });

  test(`${width}: a re-render after the tick clears it and says why`, { skip }, async () => {
    const { evalJs, open, waitFor, shot } = await boot();
    await open({ hash: '#/videos/c1?tab=checks', width });
    // c1 may be approved by the test above (the stub keeps state per page load: a fresh load starts clean)
    await evalJs('(() => { const b = document.getElementById("qc-accept"); b.focus(); b.click(); })()');
    await waitFor('document.getElementById("qc-accept")?.checked === true', 'ticked');
    await evalJs('document.querySelector("[data-manual]").click()');
    await evalJs('window.__rerender("c1")');
    await waitFor(`/This version changed after you ticked/.test(document.querySelector('#vdetail .pp-tabs__panel[data-tab="checks"]')?.textContent ?? '')`, 'the stale sentence');
    assert.equal(await evalJs('document.getElementById("qc-accept").checked'), false, 'the box is clear again');
    assert.equal(await evalJs('document.querySelector("[data-manual]").checked'), false, 'manual checks reset for the new render');
    assert.equal(await evalJs(text('#vd-primary-why')), 'Tick "I watched this version" to approve');
    await shot(`fixture-${width}-5-stale`);
  });

  test(`${width}: a hard blocker names the check and how to fix it, and there is no box`, { skip }, async () => {
    const { evalJs, open, shot } = await boot();
    await open({ hash: '#/videos/c2?tab=checks', width });
    assert.equal(await evalJs(text('#vdetail .status-line')), 'Needs a fix: Only fact-pack facts.');
    assert.match(await evalJs(text("#vdetail .status-sub")) ?? '', /Say it without that number/);
    assert.equal(await evalJs('document.querySelectorAll("#vdetail [data-accept], #vdetail [data-privacy]").length'), 0);
    assert.equal(await evalJs('document.getElementById("vd-primary").getAttribute("data-action")'), 'open-checks');
    const panel = await evalJs(text('#vdetail .pp-tabs__panel[data-tab="checks"]'));
    assert.match(panel, /1 check must be fixed first/);
    assert.match(panel, /No tick for this one\. Honesty/);
    assert.match(panel, /Fix the checks above first\. Then one tick can accept these\./);
    assert.equal(await evalJs(overflow), 0);
    await shot(`fixture-${width}-6-hard`);
  });

  test(`${width}: screens to look at: evidence and one box per screen; both ticked -> Approve -> the body carries privacy -> Publish`, { skip }, async () => {
    const { evalJs, open, waitFor, shot } = await boot();
    await open({ hash: '#/videos/c3?tab=checks', width });
    assert.equal(await evalJs(text('#vdetail .status-line')), 'Needs a fix: Screens show no private information.');
    assert.equal(await evalJs(text('#vdetail .status-sub')), 'Look at each flagged screen in Checks, then confirm nothing private is shown.');
    const panel = await evalJs(text('#vdetail .pp-tabs__panel[data-tab="checks"]'));
    assert.match(panel, /2 screens to look at/);
    assert.match(panel, /2 private details were found and blurred \(email\)/);
    assert.equal(await evalJs('document.querySelectorAll("#vdetail [data-privacy]").length'), 2, 'one box per screen');
    assert.equal(await evalJs('document.querySelectorAll("#vdetail [data-accept]").length'), 0, 'the tick is not the way past a screen');
    assert.equal(await evalJs('document.querySelectorAll("#vdetail .warnlist [data-seek=\\"4\\"]").length'), 1, 'a chip plays the flagged moment');
    assert.equal(await evalJs(overflow), 0);
    await shot(`fixture-${width}-7-screens`);
    await evalJs('(() => { const b = document.getElementById("qc-privacy-0"); b.focus(); b.click(); })()');
    await waitFor('document.getElementById("qc-privacy-0")?.checked === true', 'the first screen box');
    assert.equal(await evalJs('document.activeElement?.id'), 'qc-privacy-0', 'focus stays on the box');
    assert.equal(await evalJs(text('#vdetail .status-line')), 'Needs a fix: Screens show no private information.', 'one screen is not enough');
    await evalJs('(() => { const b = document.getElementById("qc-privacy-1"); b.focus(); b.click(); })()');
    await waitFor(`document.querySelector("#vdetail .status-line")?.textContent === "Watch once with sound."`, 'no blocker left');
    await waitFor(`/Screen confirmed/.test(document.getElementById("announce-polite").textContent)`, 'the polite announcement');
    await evalJs('document.querySelector("[data-manual]").click()');
    await waitFor(`${primaryAction} === 'approve'`, 'Approve enabled');
    await shot(`fixture-${width}-8-screens-confirmed`);
    await evalJs('document.getElementById("vd-primary").click()');
    await waitFor(`document.querySelector("#vdetail #vd-primary")?.getAttribute("data-action") === "publish"`, 'Publish after approving');
    const sent = await evalJs('window.__sent.find((s) => s.path === "/api/content/c3/approve").body');
    assert.deepEqual(sent.privacy, { renderId: 'r3', finding: 'pf1', groups: ['ast_a', 'ast_b'] });
    assert.equal(sent.accept, undefined);
    await evalJs('document.querySelector(\'#vdetail [role="tab"]\')?.click()');
    await waitFor(`/Screen checked by you on/.test(document.querySelector('#vdetail .pp-tabs__panel[data-tab="checks"]')?.textContent ?? '')`, '"Screen checked by you on" in Checks');
    await shot(`fixture-${width}-9-screens-approved`);
  });
}
