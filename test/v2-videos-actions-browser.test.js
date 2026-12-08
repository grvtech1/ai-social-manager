// v2 Videos fix (9 Nov), group 2 browser test: the actions of a video page, outside (they were inside the old page, behind "More tools").
// 7 Dec: no tool hides behind a menu any more. The real route, primitives and stylesheet; the app server is a fetch stub that records every
// change (window.__sent) and moves the fixture's state like the server does. Checks at 390 and 1280: the tools panel (three labelled groups
// of visible buttons, 44 px on the phone, nothing off the side, Tab in the order they are seen), its place (directly under the status box and
// before the tabs; under the grid in review), a failed video with no voice (what is missing, the two ways out), one dialog per action with its
// server call, Undo for Regenerate and Change time, Reject's reason, Cancel and the Hinglish version leave for the right page, Export says
// where the files are, an old tool opens its own dialog, a live video offers no Reject and no Cancel, the phone shows AI clips and AI voice
// video as "only on the laptop", focus stays on the button he was on when the buttons are drawn again, and a click on a row beside the open
// video keeps the list.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-videos-actions-browser.test.js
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
const KEYS = { Tab: ['Tab', 'Tab', 9] };

const FIXTURE_HTML = '<!doctype html><html lang="en" data-look="reelpop" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="csrf-token" content="x"><link rel="stylesheet" href="/v2/css/fixture.css"></head><body><div class="app"><main id="view" data-kind="v2" tabindex="-1"></main></div><div id="announce-polite"></div><div id="alert-region"></div><div id="modal-root"></div><script type="module" src="/fixture.js"></script></body></html>';

// c1 review (with a render), c2 scheduled (in two days), c3 live, c4 ready (approved, with a render), c5 record (a script, no video yet),
// c6 failed: the render stopped because the video has no voice.
const FIXTURE_JS = `
const NOW = Date.now(); const HOUR = 3600000; const DAY = 86400000;
const iso = (ms) => new Date(ms).toISOString();
const items = []; const posts = [];
const add = (id, state, o = {}) => items.push({ id, title: 'Video ' + id, state, state_reason: o.reason ?? null, created_at: iso(NOW - (o.age ?? 1) * DAY), updated_at: iso(NOW - HOUR), current_version_id: 'v' + id, approved_version_id: o.approved ? 'v' + id : null, target_platforms_json: '["youtube","instagram"]', render: o.render ?? false });
add('c1', 'review_required', { render: true, age: 1 });
add('c2', 'scheduled', { render: true, approved: true, age: 2 });
posts.push({ id: 'p2', content_id: 'c2', platform: 'youtube', state: 'scheduled', version_id: 'vc2', scheduled_at: iso(NOW + 2 * DAY), updated_at: iso(NOW - HOUR) });
add('c3', 'published', { render: true, approved: true, age: 3 });
posts.push({ id: 'p3', content_id: 'c3', platform: 'youtube', state: 'published', version_id: 'vc3', published_at: iso(NOW - 5 * HOUR), updated_at: iso(NOW - 5 * HOUR) });
add('c4', 'approved', { render: true, approved: true, age: 4 });
add('c5', 'scripted', { age: 5 });
add('c6', 'failed', { age: 6, reason: 'Render failed: Uploaded narration is handled separately' });
const find = (id) => items.find((c) => c.id === id);
const answer = (data) => new Response(JSON.stringify({ ok: true, data }), { headers: { 'content-type': 'application/json' } });
window.fetch = async (url, opts = {}) => {
  const p = new URL(url, location.href).pathname;
  if (opts.method && opts.method !== 'GET') {
    const body = JSON.parse(opts.body ?? 'null');
    (window.__sent ??= []).push({ path: p, body });
    let m;
    if ((m = /^\\/api\\/content\\/([^/]+)\\/reject$/.exec(p))) { find(m[1]).state = 'rejected'; return answer({}); }
    if ((m = /^\\/api\\/content\\/([^/]+)\\/cancel$/.exec(p))) { find(m[1]).state = 'cancelled'; return answer({ alreadyOnPlatforms: [] }); }
    if (/\\/regenerate$/.test(p)) return answer({ id: 'job-1', status: 'queued' });
    if (p === '/api/jobs/job-1/cancel') return answer({ id: 'job-1', status: 'cancelled' });
    if (/\\/variant$/.test(p)) { add('c99', 'scripted', { age: 0 }); find('c99').language = 'hinglish'; return answer({ contentId: 'c99' }); }
    if (/\\/export$/.test(p)) return answer({ dir: 'C:\\\\Users\\\\me\\\\exports\\\\c4', videoUrl: '/files/exports/c4/video.mp4' });
    if ((m = /^\\/api\\/content\\/([^/]+)\\/reschedule$/.exec(p))) { const at = body.date + 'T' + body.time + ':00+05:30'; posts.filter((x) => x.content_id === m[1]).forEach((x) => { x.scheduled_at = new Date(at).toISOString(); }); return answer({ at: new Date(at).toISOString(), moved: 1 }); }
    return answer({});
  }
  if (p.endsWith('/presenter')) return answer({ presenter: { mode: 'none', assetId: null, focusY: 0.4 }, files: { photo: [], avatar: [], camera: [] }, defaults: { focusY: 0.4, photoAssetId: null, background: 'original' }, scenes: [], waitingFor: null, ownNarration: false, stockKey: false });
  if (p.endsWith('/cold-open')) return answer(null);
  if (p === '/api/overview') return answer({ alerts: [], worker: { running: true }, counts: {} });
  if (p === '/api/content') return answer(items.filter((c) => c.state !== 'cancelled'));
  if (p === '/api/posts') return answer(posts);
  if (p === '/api/accounts') return answer({});
  if (p.startsWith('/api/jobs')) return answer([]);
  const m = /^\\/api\\/content\\/([^/]+)$/.exec(p);
  if (!m) return answer({});
  const c = find(m[1]);
  return answer({ item: { ...c, language: c.language ?? 'en', targetPlatforms: ['youtube', 'instagram'], scheduled_at: posts.find((x) => x.content_id === c.id && x.state === 'scheduled')?.scheduled_at ?? null }, version: { id: c.current_version_id, version_no: 1, created_by: 'ai', package: { language: 'en', scenes: [{ id: 's1', role: 'hook', narration: 'First line here. Second line here.' }] } }, render: c.render ? { id: 'r' + c.id, duration_s: 40 } : null, qc: null, urls: {}, next: { action: 'none', text: 'Next.' }, qcOverridable: [], costs: 0, posts: posts.filter((x) => x.content_id === c.id) });
};
const query = new URLSearchParams(location.search);
location.hash = query.get('hash') || '#/videos/c1';
const { render } = await import('/v2/features/videos/videos.route.js');
const { parseHash } = await import('/v2/core/route-parse.js');
const { getAppData } = await import('/v2/core/store.js');
window.__refresh = () => getAppData().load({ force: true });
window.__setState = (id, state) => { find(id).state = state; return window.__refresh(); };
const { state: shell } = await import('/v2/core/dom.js');
shell.settings = { publishing: { timezone: 'Asia/Kolkata', postTimes: { youtube: '18:30' } } };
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
    const key = async (name) => {
      const [k, code, vk] = KEYS[name];
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
      await sleep(150);
    };
    const open = async ({ hash = '#/videos/c1', width = 1280, host = '127.0.0.1' } = {}) => {
      await send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 600 });
      await send('Page.navigate', { url: `http://${host}:${port}/fixture.html?n=${Math.random()}&hash=${encodeURIComponent(hash)}` });
      assert.equal(await until('window.__ready === true', 100), true, 'the fixture page drew');
      assert.equal(await until('Boolean(document.querySelector("#vdetail .vd-title"))'), true, 'the video page drew');
      await sleep(300);
    };
    const resize = (width) => send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 600 });
    return { evalJs, until, key, open, resize, errors, close: async () => { await browser.close().catch(() => {}); server.close(); } };
  })();
  return booting;
}
test.after(async () => { if (booting) await (await booting).close(); });

const TOOLS = '[...document.querySelectorAll("#vdetail .vd-acts .btn")].map((b) => b.textContent.trim())';
const GROUPS = '[...document.querySelectorAll("#vdetail .vd-acts [role=group]")].map((g) => [document.getElementById(g.getAttribute("aria-labelledby")).textContent, [...g.querySelectorAll(".btn")].map((b) => b.textContent.trim())])';
const SENT = '(window.__sent ?? [])';
const act = (id) => `document.querySelector('#vdetail [data-action="act-${id}"]')`;
const dialogs = 'document.querySelectorAll("dialog[open]").length';
const primary = 'document.querySelector("dialog[open] [data-dialog-role=primary]")';
const toastText = '[...document.querySelectorAll(".pp-toast")].map((t) => t.textContent.trim()).join(" | ")';
// where things are on the screen: top and bottom of one element by selector
const EDGE = (sel) => `(() => { const r = document.querySelector('${sel}').getBoundingClientRect(); return { top: Math.round(r.top + scrollY), bottom: Math.round(r.bottom + scrollY), left: Math.round(r.left), right: Math.round(r.right) }; })()`;
// headings and buttons of the panel, row by row and left to right: the order the eye (and the Tab key) takes (a heading leads the first row of its buttons;
// two things are on one row when their middles are within 10 px: a button is 32 px tall, a heading 16 px)
const IN_ORDER = '(() => { const r = [...document.querySelectorAll("#vdetail .vd-acts .vd-acts__h, #vdetail .vd-acts .btn")].map((e) => { const b = e.getBoundingClientRect(); return { cy: b.top + b.height / 2, left: b.left }; }); return r.length > 0 && r.every((b, i) => i === 0 || b.cy > r[i - 1].cy + 10 || (Math.abs(b.cy - r[i - 1].cy) <= 10 && b.left > r[i - 1].left)); })()';

const REVIEW_GROUPS = [
  ['Make it as', ['AI voice video', '3D reel…']],
  ['Make the video', ['Record yourself', 'Add narration or media…', 'AI clips (free)…', 'AI image…', 'Layout and media…', 'Teleprompter…']],
  ['Script', ['Regenerate…', 'Compare AI scripts…', 'Make a Hinglish version…']],
  ['This video', ['Write a note about this video…', 'Reject…', 'Covers, shot sheet, hook check', 'Cancel video…']],
];

for (const width of [390, 1280]) {
  test(`${width} px, a video in review: every tool is a visible button in four labelled groups; no menu; nothing off the side; the panel is under the status box (after the tabs on a phone)`, { skip }, async () => {
    const { evalJs, open, errors } = await boot();
    await open({ width });
    assert.deepEqual(await evalJs(GROUPS), REVIEW_GROUPS);
    assert.equal(await evalJs('document.querySelectorAll("#vdetail .pp-menu, #vdetail .pp-menu__btn, #vdetail [aria-haspopup]").length'), 0, 'no menu on the video page');
    assert.equal(await evalJs('document.querySelector("#vdetail a[href$=\\"/tools\\"]")'), null, 'no quiet "More tools" link');
    assert.equal(await evalJs('document.querySelector("#vdetail .vd-acts .btn-danger").textContent.trim()'), 'Cancel video…');
    assert.equal(await evalJs('[...document.querySelectorAll("#vdetail .vd-acts .btn")].at(-1).classList.contains("btn-danger")'), true, 'Cancel is the last button');
    const box = await evalJs('[...document.querySelectorAll("#vdetail .vd-acts .btn")].map((b) => { const r = b.getBoundingClientRect(); return { left: r.left, right: r.right, w: innerWidth }; }).filter((r) => r.left < 0 || r.right > r.w)');
    assert.deepEqual(box, [], 'every button is on the screen');
    assert.equal(await evalJs(IN_ORDER), true, 'the buttons are in the order they are seen');
    const tools = await evalJs(EDGE('#vdetail .vd-tools'));
    const tabs = await evalJs(EDGE('#vdetail .vd-tabs'));
    const status = await evalJs(EDGE('#vdetail .vd-status'));
    if (width < 600) {
      assert.ok(tools.top >= tabs.bottom - 1, `on a phone in review watching and approving come first: the panel follows the tabs (${tabs.bottom} to ${tools.top})`);
      assert.equal(await evalJs('Boolean(document.querySelector("#vdetail .vd-tabs").compareDocumentPosition(document.querySelector("#vdetail .vd-tools")) & Node.DOCUMENT_POSITION_FOLLOWING)'), true, 'and it follows them in the page too, so the keyboard walks what is seen');
    } else {
      assert.ok(tools.top >= status.bottom - 1 && tools.top - status.bottom < 64, `on the laptop the panel is in the same place as at every stage: directly under the status box (${status.bottom} to ${tools.top})`);
      assert.ok(tools.bottom <= tabs.top + 1, `and before the tabs (${tools.bottom} to ${tabs.top})`);
    }
    if (width < 600) {
      const small = await evalJs('[...document.querySelectorAll("#vdetail .vd-acts .btn")].map((b) => Math.round(b.getBoundingClientRect().height)).filter((h) => h < 44)');
      assert.deepEqual(small, [], 'every action is a 44 px target on the phone');
    }
    assert.equal(await evalJs('document.documentElement.scrollWidth <= innerWidth'), true, 'no sideways overflow');
    assert.deepEqual(errors, []);
  });

  test(`${width} px, a failed video with no voice: the status box says so first, the panel is directly under it and before the tabs`, { skip }, async () => {
    const { evalJs, open, errors } = await boot();
    await open({ hash: '#/videos/c6', width });
    assert.equal(await evalJs('document.querySelector("#vdetail .status-line").textContent'), 'This video has no voice yet.');
    assert.equal(await evalJs('document.querySelector("#vdetail .status-sub").textContent'), 'Make the AI voice, or record it yourself. Then make the video again.');
    assert.equal(await evalJs('document.getElementById("vd-primary").textContent.trim()'), 'Make the AI voice');
    assert.equal(await evalJs('document.getElementById("vd-secondary").textContent.trim()'), 'Record yourself');
    assert.doesNotMatch(await evalJs('document.getElementById("vdetail").textContent'), /Uploaded narration|Make it again/, 'the old words are gone');
    assert.deepEqual((await evalJs(GROUPS)).map((g) => g[0]), ['Make it as', 'Make the video', 'Script', 'This video']);
    assert.deepEqual(await evalJs(`${TOOLS}.filter((t) => /Record yourself|AI voice video/.test(t))`), [], 'the status box has those two buttons: the panel does not repeat them');
    assert.equal(await evalJs('document.querySelectorAll("#vdetail .vd-acts [data-action=\\"act-record\\"], #vdetail .vd-acts [data-action=\\"act-fullai\\"]").length'), 0, 'not in the panel');
    assert.equal(await evalJs('document.querySelectorAll("#vdetail [data-action=\\"act-fullai\\"], #vdetail [data-action=\\"record\\"]").length'), 2, 'each of the two is on the page once: in the status box');
    const status = await evalJs(EDGE('#vdetail .vd-status'));
    const tools = await evalJs(EDGE('#vdetail .vd-tools'));
    const tabs = await evalJs(EDGE('#vdetail .vd-tabs'));
    assert.ok(tools.top >= status.bottom - 1 && tools.top - status.bottom < 64, `the panel is directly under the status box (${status.bottom} to ${tools.top})`);
    assert.ok(tools.bottom <= tabs.top + 1, `and before the tabs (${tools.bottom} to ${tabs.top})`);
    if (width < 600) {
      const player = await evalJs(EDGE('#vdetail .vd-player'));
      assert.ok(tools.bottom <= player.top + 1, 'on the phone too: status, tools, then the picture and the tabs');
    } else {
      assert.ok(tools.bottom - tools.top <= 290, `the whole panel, with the "Make it as" row, is about 280 px tall at 1280 (it is ${tools.bottom - tools.top})`);
    }
    if (width < 600) {
      const small = await evalJs('[...document.querySelectorAll("#vdetail .vd-acts .btn, #vdetail .statusbox .btn")].map((b) => Math.round(b.getBoundingClientRect().height)).filter((h) => h < 44)');
      assert.deepEqual(small, [], '44 px targets');
    }
    assert.equal(await evalJs(IN_ORDER), true, 'the buttons are in the order they are seen');
    assert.equal(await evalJs('document.documentElement.scrollWidth <= innerWidth'), true, 'no sideways overflow');
    assert.deepEqual(errors, []);
  });
}

test('the panel follows the window: a video in review opened on a phone has it after the tabs, made wide it goes under the status box (focus kept)', { skip }, async () => {
  const { evalJs, until, open, resize } = await boot();
  await open({ width: 390 });
  const before = `Boolean(document.querySelector("#vdetail .vd-tabs").compareDocumentPosition(document.querySelector("#vdetail .vd-tools")) & Node.DOCUMENT_POSITION_FOLLOWING)`;
  assert.equal(await evalJs(before), true, 'narrow: after the tabs');
  await evalJs(`${act('regenerate')}.focus()`);
  await resize(1280);
  assert.equal(await until(`!(${before})`), true, 'wide: before the tabs again');
  const status = await evalJs(EDGE('#vdetail .vd-status'));
  const tools = await evalJs(EDGE('#vdetail .vd-tools'));
  assert.ok(tools.top >= status.bottom - 1 && tools.top - status.bottom < 64, `right under the status box (${status.bottom} to ${tools.top})`);
  assert.equal(await evalJs('document.activeElement.dataset.action'), 'act-regenerate', 'the button he was on keeps the focus');
});

test('a failed video with no voice: "Make the AI voice" opens the AI voice tab of the old page, "Record yourself" opens the recording page', { skip }, async () => {
  const { evalJs, until, open } = await boot();
  await open({ hash: '#/videos/c6' });
  await evalJs('document.getElementById("vd-primary").click()');
  assert.equal(await until('location.hash === "#/videos/c6/tools?tab=fullai"'), true);
  await open({ hash: '#/videos/c6' });
  await evalJs('document.getElementById("vd-secondary").click()');
  assert.equal(await until('location.hash === "#/record/c6"'), true);
  assert.deepEqual(await evalJs(SENT), [], 'nothing was sent: both only open a page');
});

test('the tools that were not in the video page before: Record yourself, AI voice video, Layout and media and Teleprompter each open what the old page opens', { skip }, async () => {
  const { evalJs, until, open } = await boot();
  await open({});
  await evalJs(`${act('record')}.click()`);
  assert.equal(await until('location.hash === "#/record/c1"'), true);
  await open({});
  await evalJs(`${act('fullai')}.click()`);
  assert.equal(await until('location.hash === "#/videos/c1/tools?tab=fullai"'), true);
  await open({});
  await evalJs(`${act('presenter')}.click()`);
  assert.equal(await until('Boolean(document.querySelector("#modal-root .modal"))'), true, 'Layout and media opens its own dialog');
  assert.equal(await evalJs('location.hash'), '#/videos/c1', 'still on the video page');
  await open({});
  await evalJs(`${act('prompter')}.click()`);
  assert.equal(await until('Boolean(document.querySelector(".prompter"))'), true, 'the teleprompter shows the script');
  assert.match(await evalJs('document.querySelector(".prompter").textContent'), /First line here/);
});

test('Tab walks the tools in the order they are seen, top to bottom, and ends on Cancel video', { skip }, async () => {
  const { evalJs, open, key } = await boot();
  await open({});
  const order = await evalJs('[...document.querySelectorAll("#vdetail .vd-acts .btn")].map((b) => b.dataset.action)');
  assert.equal(order.length, 15);
  assert.equal(await evalJs('[...document.querySelectorAll("#vdetail .vd-acts [tabindex]")].length'), 0, 'no tabindex: the page order is the Tab order');
  await evalJs(`${act('fullai')}.focus()`);
  const walked = [await evalJs('document.activeElement.dataset.action')];
  for (let i = 1; i < order.length; i += 1) { await key('Tab'); walked.push(await evalJs('document.activeElement.dataset.action')); }
  assert.deepEqual(walked, order);
  assert.equal(walked.at(-1), 'act-cancel');
});

test('focus stays on the button he was on when the tools are drawn again, and goes to a button of the panel when his button is gone', { skip }, async () => {
  const { evalJs, until, open } = await boot();
  await open({});
  await evalJs(`${act('regenerate')}.focus()`);
  await evalJs('window.__setState("c1", "rejected")');
  assert.equal(await until(`!${TOOLS}.includes("Reject…")`), true, 'a rejected video cannot be rejected again: the panel follows');
  assert.equal(await evalJs('document.activeElement.dataset.action'), 'act-regenerate', 'the button he was on is still the focused one');
  assert.equal(await evalJs('document.activeElement.isConnected && Boolean(document.activeElement.closest("#vdetail .vd-acts"))'), true);
  await open({});
  await evalJs(`${act('reject')}.focus()`);
  await evalJs('window.__setState("c1", "rejected")');
  assert.equal(await until(`!${TOOLS}.includes("Reject…")`), true);
  assert.equal(await evalJs('Boolean(document.activeElement.closest("#vdetail .vd-acts"))'), true, 'his button went away: focus moves to a button of the panel, not to the page');
});

test('Regenerate: one dialog, the three choices in plain words; a new script with instructions is sent; Undo cancels the queued job', { skip }, async () => {
  const { evalJs, until, open } = await boot();
  await open({});
  await evalJs('document.querySelector("[data-action=act-regenerate]").click()');
  assert.equal(await until(`${dialogs} === 1`), true, 'one dialog');
  assert.deepEqual(await evalJs('[...document.querySelectorAll("dialog[open] .vd-dlg__name")].map((e) => e.textContent)'), ['Check it again', 'Make the video again', 'Write a new script']);
  assert.equal(await evalJs('document.querySelector("dialog[open] [data-ask]").hidden'), true, 'the instructions are for a new script only');
  await evalJs('document.querySelector("dialog[open] input[value=script]").click()');
  assert.equal(await evalJs('document.querySelector("dialog[open] [data-ask]").hidden'), false);
  await evalJs('(() => { const t = document.getElementById("regen-ask"); t.value = "Make the hook a question"; t.dispatchEvent(new Event("input", { bubbles: true })); })()');
  await evalJs(`${primary}.click()`);
  assert.equal(await until(`${dialogs} === 0`), true, 'the dialog closed');
  assert.deepEqual(await evalJs(SENT), [{ path: '/api/content/c1/regenerate', body: { stage: 'script', instructions: 'Make the hook a question' } }]);
  assert.equal(await until(`${toastText}.includes("Writing a new script.")`), true);
  await evalJs('document.querySelector(".pp-toast__undo").click()');
  assert.equal(await until(`${SENT}.length === 2`), true);
  assert.deepEqual((await evalJs(SENT))[1], { path: '/api/jobs/job-1/cancel', body: null });
  assert.equal(await until(`${toastText}.includes("Stopped. Nothing was changed.")`), true);
});

test('Reject: it asks why (nothing is sent without a reason), says what happens, sends the reason, and the row follows the new state', { skip }, async () => {
  const { evalJs, until, open } = await boot();
  await open({});
  await evalJs('document.querySelector("[data-action=act-reject]").click()');
  assert.equal(await until(`${dialogs} === 1`), true);
  assert.equal(await evalJs('document.querySelector("dialog[open]").getAttribute("role")'), 'alertdialog', 'a destructive dialog');
  assert.match(await evalJs('document.querySelector("dialog[open] .vd-dlg__say").textContent'), /goes back to Record/);
  await evalJs(`${primary}.click()`);
  assert.equal(await until('document.querySelector("dialog[open] .vd-dlg__err").hidden === false'), true);
  assert.equal(await evalJs('document.querySelector("dialog[open] .vd-dlg__err").textContent'), 'Write a few words: why is it rejected?');
  assert.equal(await evalJs('document.activeElement.id'), 'reject-why', 'focus is on the field to fill');
  assert.match(await evalJs('document.activeElement.getAttribute("aria-describedby")'), /vd-dlg-err-\d+/, 'and the field is described by the message (no new live region)');
  assert.equal(await evalJs(`${SENT}.length`), 0, 'nothing was sent');
  await evalJs('document.getElementById("reject-why").value = "The hook is too slow"');
  await evalJs(`${primary}.click()`);
  assert.equal(await until(`${dialogs} === 0`), true);
  assert.deepEqual(await evalJs(SENT), [{ path: '/api/content/c1/reject', body: { reason: 'The hook is too slow' } }]);
  assert.equal(await until(`${toastText}.includes("Rejected. It is back in Record.")`), true);
  assert.equal(await until(`!${TOOLS}.includes("Reject…")`), true, 'a rejected video cannot be rejected again: the panel follows');
  assert.equal((await evalJs(TOOLS)).includes('Regenerate…'), true);
});

test('Cancel video: the confirm starts on "Keep it"; confirmed, it is sent and the page goes back to the list', { skip }, async () => {
  const { evalJs, until, open } = await boot();
  await open({ hash: '#/videos/c5' });
  await evalJs(`${act('cancel')}.click()`);
  assert.equal(await until(`${dialogs} === 1`), true);
  assert.equal(await evalJs('document.activeElement.textContent.trim()'), 'Keep it', 'a stray Enter never cancels the video');
  assert.match(await evalJs('document.querySelector("dialog[open]").textContent'), /cannot be undone here/);
  await evalJs('document.querySelector("dialog[open] [data-dialog-role=confirm]").click()');
  assert.equal(await until(`${SENT}.length === 1`), true);
  assert.deepEqual(await evalJs(SENT), [{ path: '/api/content/c5/cancel', body: null }]);
  assert.equal(await until('location.hash === "#/videos"'), true);
});

test('Hinglish version: one confirm, then the new video opens', { skip }, async () => {
  const { evalJs, until, open } = await boot();
  await open({ hash: '#/videos/c5' });
  await evalJs(`${act('variant')}.click()`);
  assert.equal(await until(`${dialogs} === 1`), true);
  await evalJs('document.querySelector("dialog[open] [data-dialog-role=confirm]").click()');
  assert.equal(await until('location.hash === "#/videos/c99"'), true);
  assert.deepEqual(await evalJs(SENT), [{ path: '/api/content/c5/variant', body: { language: 'hinglish' } }]);
});

test('Export (a ready video): the package is made and one dialog says where it is, with the video to download', { skip }, async () => {
  const { evalJs, until, open } = await boot();
  await open({ hash: '#/videos/c4' });
  assert.deepEqual(await evalJs(GROUPS), [['Script', ['Regenerate…', 'Make a Hinglish version…']], ['This video', ['Export for a manual upload', 'I posted it myself…', 'Write a note about this video…', 'Covers, shot sheet, hook check', 'Cancel video…']]], 'ready: no Reject (the server refuses it after approval), no media tools');
  await evalJs(`${act('export')}.click()`);
  assert.equal(await until(`${dialogs} === 1`), true);
  assert.equal(await evalJs('document.querySelector("dialog[open] .vd-dlg__path").textContent'), 'C:\\Users\\me\\exports\\c4');
  assert.equal(await evalJs('document.querySelector("dialog[open] a[download]").getAttribute("href")'), '/files/exports/c4/video.mp4');
  assert.deepEqual(await evalJs(SENT), [{ path: '/api/content/c4/export', body: null }]);
});

test('an old tool opens its own dialog directly (Write a note), not the whole old page', { skip }, async () => {
  const { evalJs, until, open } = await boot();
  await open({});
  await evalJs(`${act('feedback')}.click()`);
  assert.equal(await until('Boolean(document.querySelector("#modal-root .modal"))'), true);
  assert.equal(await evalJs('document.querySelector("#modal-root .modal").getAttribute("aria-label")'), 'Feedback: Video c1');
  assert.equal(await evalJs('location.hash'), '#/videos/c1', 'still on the video page');
});

test('a live video: no Regenerate, no Reject, no Cancel; the panel holds only what still applies', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ hash: '#/videos/c3' });
  assert.deepEqual(await evalJs(GROUPS), [['Script', ['Make a Hinglish version…']], ['This video', ['Export for a manual upload', 'Write a note about this video…', 'Covers, shot sheet, hook check']]]);
});

test('Change time: after the move, Undo moves the video back to the day and time it had', { skip }, async () => {
  const { evalJs, until, open } = await boot();
  await open({ hash: '#/videos/c2' });
  assert.equal((await evalJs(TOOLS)).includes('Change time'), false, 'scheduled: Change time is the status button, not a second one');
  const before = await evalJs('(() => { const at = new Date(Date.now() + 2 * 86400000); const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at).map((x) => [x.type, x.value])); return { date: p.year + "-" + p.month + "-" + p.day, time: p.hour + ":" + p.minute }; })()');
  await evalJs('document.getElementById("vd-primary").click()');
  assert.equal(await until(`${dialogs} === 1`), true);
  await evalJs('for (const [id, v] of [["resched-date", "2099-01-01"], ["resched-time", "10:00"]]) { const i = document.getElementById(id); i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); }');
  await evalJs('document.querySelector("dialog[open] [data-dialog-role=primary]").click()');
  assert.equal(await until(`${dialogs} === 0 && document.querySelector(".pp-toast__undo") !== null`), true, 'the move says so, with Undo');
  await evalJs('document.querySelector(".pp-toast__undo").click()');
  assert.equal(await until(`${SENT}.length === 2`), true);
  assert.deepEqual(await evalJs(SENT), [{ path: '/api/content/c2/reschedule', body: { date: '2099-01-01', time: '10:00' } }, { path: '/api/content/c2/reschedule', body: before }]);
  assert.equal(await until(`${toastText}.includes("Moved back")`), true);
});

test('the phone (any address but the laptop\'s own): AI clips and AI voice video say "only on the laptop" and why, and send nothing', { skip }, async () => {
  const { evalJs, until, open } = await boot();
  await open({ width: 390, host: 'localhost.' });
  assert.equal(await evalJs('location.hostname'), 'localhost.');
  const tools = await evalJs(TOOLS);
  for (const label of ['Regenerate…', 'Reject…', 'Record yourself']) assert.ok(tools.includes(label), `${label} is allowed from the phone`);
  assert.equal(await evalJs(`${act('aiclips')}.textContent`), 'AI clips: only on the laptop');
  assert.equal(await evalJs(`${act('fullai')}.textContent`), 'AI voice video: only on the laptop');
  await evalJs(`${act('aiclips')}.click()`);
  assert.equal(await until(`${dialogs} === 1`), true);
  assert.equal(await evalJs('document.querySelector("dialog[open] h2").textContent'), 'Only on the laptop');
  assert.match(await evalJs('document.querySelector("dialog[open]").textContent'), /send your shots to Kaggle/);
  await evalJs(`${primary}.click()`);
  assert.equal(await until(`${dialogs} === 0`), true);
  await evalJs(`${act('fullai')}.click()`);
  assert.equal(await until(`${dialogs} === 1`), true);
  assert.equal(await evalJs('document.querySelector("dialog[open] h2").textContent'), 'Only on the laptop');
  assert.match(await evalJs('document.querySelector("dialog[open]").textContent'), /AI voice video/);
  assert.equal(await evalJs('location.hash'), '#/videos/c1', 'it did not leave the page');
  assert.equal(await evalJs(`${SENT}.length`), 0);
});

test('the phone: "Make the AI voice" in the status box of a failed video says it is only on the laptop and does not leave the page', { skip }, async () => {
  const { evalJs, until, open } = await boot();
  await open({ hash: '#/videos/c6', width: 390, host: 'localhost.' });
  await evalJs('document.getElementById("vd-primary").click()');
  assert.equal(await until(`${dialogs} === 1`), true);
  assert.equal(await evalJs('document.querySelector("dialog[open] h2").textContent'), 'Only on the laptop');
  assert.equal(await evalJs('location.hash'), '#/videos/c6');
});

test('1280 px: a click on a row beside the open video moves the choice and the address without building the list again', { skip }, async () => {
  const { evalJs, until, open } = await boot();
  await open({ hash: '#/videos' });
  await evalJs('document.querySelectorAll("#vlist [data-jk]").forEach((r) => { r.dataset.mark = "1"; })');
  const before = await evalJs('history.length');
  await evalJs('document.querySelector(\'#vlist [data-jk="c4"]\').click()');
  assert.equal(await until('document.querySelector("#vlist [aria-current=\\"true\\"]")?.dataset.jk === "c4"'), true);
  assert.equal(await evalJs('location.hash'), '#/videos/c4');
  assert.equal(await evalJs('history.length'), before, 'no new history entry, as with J and K');
  assert.equal(await evalJs('[...document.querySelectorAll("#vlist [data-jk]")].every((r) => r.dataset.mark === "1")'), true, 'the same rows');
  assert.equal(await until('document.querySelector("#vdetail .vd-title")?.textContent === "Video c4"'), true, 'the video follows');
});
