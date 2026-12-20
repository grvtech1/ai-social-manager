// R4-V2 P6-B2 browser test (written and syntax-checked by the builder; the merge captain runs it in the integration worktree).
// The real Inbox route and the real stylesheet draw a fixture of 44 comments (questions, praise, corrections, two Hinglish ones, one spam) and the
// plan's numbers are measured: 1 primary, no hard shadow, Enter sends 44 -> 43 with an Undo toast, U undoes, X drops, L moves a comment to the back,
// J / K move the selection and the address, the filter keeps the counts true, Hinglish comments carry lang="hi-Latn", every control has a name,
// reduced motion plays no animation. Phone (390): the page <= 2,500 px (v4 1,587; Community 13,045 today), 0 targets under 44 px, text >= 12 px,
// no sideways overflow. No app server, no network: the page gets its data and its server from the fixture (it records every call in window.__calls).
// Keys go through the browser's input pipeline (Input.dispatchKeyEvent). The screen-reader sentence is written 50 ms after the action (core/a11y.js),
// so it is polled for (every 50 ms, until a 5 s deadline: a loaded machine can stall for seconds).
// Run (PowerShell, integration worktree): node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-inbox-browser.test.js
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
const LIMIT = { pagePhone: 2500, minTarget: 44, minText: 12 };
const POLL_STEP_MS = 50;
const POLL_BUDGET_MS = 5000; // a deadline, not a count: a stalled machine eats tries but not time

const FIXTURE_HTML = '<!doctype html><html lang="en" data-look="reelpop" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/v2/css/fixture.css"></head><body><main id="view" data-kind="v2" tabindex="-1"></main><div id="announce-polite" class="u-sr-only"></div><div id="alert-region" class="u-sr-only"></div><script type="module" src="/fixture.js"></script></body></html>';

// 44 comments: 22 questions (2 of them Hinglish), 14 praise, 6 corrections, 1 spam, 1 other. Drafts for all but the spam.
// The send window is cut to 400 ms here (window.__undoMs; the logic test pins 8 s) so a test can see the server hear the reply.
const FIXTURE_JS = `
import { render } from '/v2/features/inbox/inbox.route.js';
window.__calls = [];
const rows = [];
const add = (category, text, extra = {}) => rows.push({ id: 'cmt_' + (rows.length + 1), platform: rows.length % 3 ? 'youtube' : 'instagram', post_id: 'post_1', remote_comment_id: 'r' + rows.length, author: 'Viewer number ' + (rows.length + 1), text, published_at: new Date(Date.now() - (rows.length + 1) * 600000).toISOString(), fetched_at: new Date().toISOString(), category, status: 'drafted', draft_reply: 'Thanks for watching. Here is the short answer to comment ' + (rows.length + 1) + '.', source: 'api', ...extra });
add('question', 'Bhai ye kaise kaam karta hai? Mujhe samajh nahi aaya');
add('question', 'Kya yeh free hai?');
for (let i = 0; i < 20; i += 1) add('question', 'How do I turn this on, step ' + (i + 1) + '? <b>not bold</b>');
for (let i = 0; i < 14; i += 1) add('praise', 'Great video number ' + (i + 1) + ', thank you');
for (let i = 0; i < 6; i += 1) add('correction', 'That is wrong, the price is different, point ' + (i + 1));
add('spam', 'Earn money at home, check my page https://example.com', { status: 'flagged', draft_reply: null });
add('other', 'First');
const posts = [{ id: 'post_1', content_id: 'vid_1', title: 'Muse AI India mein kaise use karein? 1 billion tokens free, plus a long second half that has to wrap on a phone', platform: 'youtube' }];
const server = {
  draft: async (id) => { window.__calls.push(['draft', id]); return { reply: 'A fresh draft' }; },
  approve: async (id, text) => { window.__calls.push(['approve', id, text]); },
  send: async (id) => { window.__calls.push(['send', id]); return { id: 'job_' + id, status: 'queued' }; },
  job: async () => ({ status: 'succeeded' }),
  setStatus: async (id, status) => { window.__calls.push(['status', id, status]); },
  fetchNow: async () => { window.__calls.push(['fetch']); },
};
const { makeQueue } = await import('/v2/ui/pp-triage.js');
const { toItems } = await import('/v2/features/inbox/inbox.model.js');
const page = document.createElement('div');
await render(page, [], {}, {
  load: async () => ({ rows, posts, items: toItems(rows, { posts, now: Date.now() }) }),
  server, settings: { community: { fetchComments: true } }, appData: { store: { get: () => ({ snapshot: null }) } },
  setTimer: (fn, ms) => setTimeout(fn, Math.min(ms, window.__undoMs ?? 400)),
});
document.getElementById('view').replaceChildren(page);
window.__ready = true;
`;

// "More tools" (#/inbox/tools): the REAL older community page (public/js/views/community.js, its own sheet) with 45 comments, drawn by the real bridge.
// fetch is replaced so the older page's api() gets the rows; the page has to paint its list after that request, so the fixture waits for it.
const TOOLS_JS = `
const rows = Array.from({ length: 45 }, (_, i) => ({ id: 'c' + (i + 1), platform: i % 2 ? 'youtube' : 'instagram', author: 'Viewer ' + (i + 1), text: 'Comment number ' + (i + 1) + ' about the video', category: i % 7 === 0 ? 'question' : 'other', status: 'new', source: 'api', fetched_at: '2026-11-06T10:00:00.000Z', published_at: '2026-11-06T09:00:00.000Z', draft_reply: null }));
window.fetch = async (url) => new Response(JSON.stringify({ ok: true, data: String(url).includes('/api/comments') ? rows : [] }), { headers: { 'content-type': 'application/json' } });
const { mountLegacy } = await import('/v2/features/bridges/inbox.bridge.js');
const host = document.createElement('div');
document.getElementById('view').replaceChildren(host);
await mountLegacy(host, { view: 'community' }).ready;
await new Promise((resolve) => setTimeout(resolve, 800));
window.__ready = true;
`;

function startFixtureServer() {
  const v2css = fs.readFileSync(path.join(PUBLIC, 'v2', 'css', 'v2.css'), 'utf8');
  // the captain adds the inbox.css import to v2.css; until then the fixture adds it so the page is the real thing
  const cssText = v2css.includes('features/inbox.css') ? v2css : `${v2css}\n@import url('./features/inbox.css') layer(features);`;
  const generated = { '/fixture.html': ['text/html', FIXTURE_HTML], '/fixture.js': ['text/javascript', FIXTURE_JS], '/tools.html': ['text/html', FIXTURE_HTML.replace('/fixture.js', '/tools.js')], '/tools.js': ['text/javascript', TOOLS_JS], '/v2/css/fixture.css': ['text/css', cssText] };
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

const KEYS = { Enter: [13, 'Enter', '\r'], Escape: [27, 'Escape'] };
let booting = null;
function boot() {
  booting ??= (async () => {
    const { server, base } = await startFixtureServer();
    const browser = await launchBrowser({ width: 1440, height: 900 });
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
    const open = async ({ width, reduce = false, page = 'fixture' }) => {
      await send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 600 });
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduce ? 'reduce' : 'no-preference' }] });
      await send('Page.navigate', { url: `${base}/${page}.html?n=${Math.random()}` });
      for (let i = 0; i < 100; i += 1) {
        if (await evalJs('window.__ready === true').catch(() => false)) break;
        await sleep(150);
      }
      assert.equal(await evalJs('window.__ready === true'), true, 'the fixture page drew');
      await sleep(300); // the card enters in 200 ms
    };
    // a real key press: letters carry their text, Enter carries \r (a button click needs it)
    const press = async (key) => {
      const [vk, code, text] = KEYS[key] ?? [key.toUpperCase().charCodeAt(0), `Key${key.toUpperCase()}`, key];
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk });
      await sleep(260); // the card leaves in 180 ms, the next one is drawn
    };
    const said = async (kind, pattern) => { // bounded wait for the sentence the page tried to say
      const id = kind === 'polite' ? 'announce-polite' : 'alert-region';
      const read = () => evalJs(`document.getElementById(${JSON.stringify(id)}).textContent`);
      const deadline = performance.now() + POLL_BUDGET_MS;
      let text = await read();
      while (!pattern.test(text) && performance.now() < deadline) {
        await sleep(POLL_STEP_MS);
        text = await read();
      }
      return text; // on a timeout this is what the region last held, so the assert message shows it
    };
    return { evalJs, open, press, said, close: async () => { await browser.close().catch(() => {}); server.close(); } };
  })();
  return booting;
}
test.after(async () => { if (booting) await (await booting).close(); });

// "On <video>": the label stays on ONE line (never "O / n"), the title follows it after a space (never "OnMuse"), and nothing overflows its link
const ON_LINK = `(() => {
  const link = document.querySelector(".inb-on");
  const label = link.querySelector(".inb-on-text").firstChild;
  const range = document.createRange();
  range.setStart(label, 0);
  range.setEnd(label, 2);
  const word = [...range.getClientRects()];
  const title = link.querySelector("strong").getClientRects();
  return JSON.stringify({ lines: word.length, gap: Math.round(title[0].left - word[0].right), titleLines: title.length, overflow: link.scrollWidth > link.clientWidth });
})()`;
const left = 'Number(/(\\d+) left/.exec(document.querySelector(".progress-label").textContent)[1])';
const currentId = 'document.querySelector("#view .pp-trow[aria-current=true]")?.dataset.pick';
const HARD_SHADOWS = `[...document.querySelectorAll('#view *')].filter((el) => !el.closest('.btn') && /(-?[\\d.]+)px (-?[\\d.]+)px 0px/.test(getComputedStyle(el).boxShadow) && !/ 0px 0px 0px/.test(getComputedStyle(el).boxShadow)).length`;

test('desktop 1440: one primary, no hard shadow, one h1, 44 waiting, the card first and the queue on the left', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  assert.equal(await evalJs('document.querySelectorAll("#view .btn-primary").length'), 1, 'one primary');
  assert.equal(await evalJs('document.querySelectorAll("#view h1").length'), 1);
  const on = JSON.parse(await evalJs(ON_LINK));
  assert.equal(on.lines, 1, 'the word "On" is on one line');
  assert.ok(on.gap >= 1 && on.gap <= 12, `a space (${on.gap} px) between "On" and the title`);
  assert.equal(on.overflow, false);
  assert.equal(await evalJs(HARD_SHADOWS), 0, 'no hard shadow: it belongs to Today\'s lead card');
  assert.equal(await evalJs(left), 44);
  assert.match(await evalJs('document.querySelector(".page-sub").textContent'), /^44 comments are waiting/);
  assert.equal(await evalJs('document.querySelectorAll("#view .pp-trow").length'), 9, '9 rows');
  assert.match(await evalJs('document.querySelector(".pp-tq-more").textContent'), /And 35 more in the queue/);
  assert.equal(await evalJs('document.querySelector(".pp-tfocus").compareDocumentPosition(document.querySelector(".pp-tqpane")) & Node.DOCUMENT_POSITION_FOLLOWING'), 4, 'the card is first in the document');
  assert.equal(await evalJs('document.querySelector(".pp-tqpane").getBoundingClientRect().left < document.querySelector(".pp-tfocus").getBoundingClientRect().left'), true, 'the queue is drawn on the left');
  assert.equal(await evalJs('[...document.querySelectorAll("#view a, #view button, #view input")].filter((el) => !(el.getAttribute("aria-label") || el.textContent.trim() || el.closest("label")?.textContent.trim())).length'), 0, 'no unnamed control');
});

test('Enter sends: 44 -> 43, an Undo toast, nothing reaches the server until the window ends; U undoes', { skip }, async () => {
  const { evalJs, open, press } = await boot();
  await open({ width: 1440 });
  await press('Enter');
  assert.equal(await evalJs(left), 43);
  assert.equal(await evalJs('document.querySelectorAll(".pp-toast .pp-toast__undo").length'), 1, 'an Undo button');
  assert.equal(await evalJs('window.__calls.length'), 0, 'not sent yet');
  await press('u');
  assert.equal(await evalJs(left), 44);
  assert.equal(await evalJs(currentId), 'cmt_1', 'the same comment is in focus again');
  await sleep(600);
  assert.equal(await evalJs('window.__calls.length'), 0, 'a cancelled send never goes out');
});

test('a send that is not undone reaches the server: approve, then send', { skip }, async () => {
  const { evalJs, open, press } = await boot();
  await open({ width: 1440 });
  await press('Enter');
  await sleep(700);
  assert.equal(await evalJs('JSON.stringify(window.__calls.map((c) => c[0]))'), '["approve","send"]');
  assert.equal(await evalJs('document.querySelectorAll(".pp-toast .pp-toast__undo").length'), 0, 'the Undo button is gone once it cannot undo');
});

test('X drops (44 -> 43, the server hears "ignored"), the Undo toast brings it back; L moves a comment to the back', { skip }, async () => {
  const { evalJs, open, press } = await boot();
  await open({ width: 1440 });
  await press('x');
  assert.equal(await evalJs(left), 43);
  assert.equal(await evalJs('JSON.stringify(window.__calls.at(-1))'), '["status","cmt_1","ignored"]');
  await evalJs('document.querySelector(".pp-toast__undo").click()');
  await sleep(200);
  assert.equal(await evalJs(left), 44);
  assert.equal(await evalJs('JSON.stringify(window.__calls.at(-1))'), '["status","cmt_1","drafted"]');
  await press('l');
  assert.equal(await evalJs(left), 44, 'later changes no number');
  assert.equal(await evalJs(currentId), 'cmt_2');
});

test('a sentence the page says is written on the page too: a blank reply shows a visible line, and Dismiss clears it', { skip }, async () => {
  const { evalJs, open, press } = await boot();
  await open({ width: 1440 });
  await press('e');
  await evalJs('(() => { const t = document.getElementById("draft-in"); t.value = ""; t.dispatchEvent(new Event("input", { bubbles: true })); document.querySelector("[data-action=keep]").click(); })()');
  await sleep(300);
  assert.equal(await evalJs('document.querySelector(".inb-notice")?.textContent'), 'Write a reply first.');
  assert.equal(await evalJs('document.querySelector(".inb-notice").dataset.tone'), 'error');
  assert.equal(await evalJs(left), 44, 'nothing left the queue');
  await evalJs('document.querySelector("[data-action=dismiss]").click()');
  assert.equal(await evalJs('document.querySelector(".inb-notice")'), null);
});

test('every send waiting out its Undo time has its own Undo button on the page, even after the next action replaced the toast', { skip }, async () => {
  const { evalJs, open, press } = await boot();
  await open({ width: 1440 });
  await evalJs('window.__undoMs = 3000'); // a longer window, so the second key press cannot race the send
  await press('Enter'); // cmt_1 is waiting
  await press('x'); // cmt_2 is dropped: its toast replaces the first one
  assert.equal(await evalJs('document.querySelectorAll("[data-action^=undo-send]").length'), 1);
  await evalJs('document.querySelector("[data-action=\'undo-send:cmt_1\']").click()');
  await sleep(150);
  assert.equal(await evalJs('document.querySelectorAll("[data-action^=undo-send]").length'), 0);
  assert.equal(await evalJs(left), 43, 'cmt_1 is back; cmt_2 stays dropped');
  await sleep(600);
  assert.equal(await evalJs('JSON.stringify(window.__calls.map((c) => c[0] + c[1]))'), '["statuscmt_2"]', 'only the drop reached the server');
});

test('J and K move the selection and the address; a click on a row picks it; the counts stay true', { skip }, async () => {
  const { evalJs, open, press } = await boot();
  await open({ width: 1440 });
  await press('j');
  assert.equal(await evalJs(currentId), 'cmt_2');
  assert.match(await evalJs('location.hash'), /id=cmt_2/);
  assert.equal(await evalJs('document.activeElement.dataset.pick'), 'cmt_2', 'focus follows the selection');
  await press('k');
  assert.equal(await evalJs(currentId), 'cmt_1');
  await evalJs('document.querySelector("[data-pick=cmt_5]").click()');
  assert.equal(await evalJs(currentId), 'cmt_5');
  assert.equal(await evalJs(left), 44);
});

test('the filter: the groups add up to All; Praise shows 14; the polite region says how many', { skip }, async () => {
  const { evalJs, open, said } = await boot();
  await open({ width: 1440 });
  const nums = JSON.parse(await evalJs('JSON.stringify([...document.querySelectorAll(".pp-cats label")].map((l) => [l.querySelector("input").value, Number(l.querySelector(".pp-cat-n").textContent)]))'));
  const all = nums.find(([v]) => v === 'all')[1];
  assert.equal(all, 44);
  assert.equal(nums.filter(([v]) => v !== 'all').reduce((s, [, n]) => s + n, 0), all, 'the groups add up to All');
  await evalJs('document.querySelector("input[name=cat][value=praise]").click()');
  assert.equal(await evalJs(left), 14);
  assert.match(await said('polite', /14 comments in this group/), /14 comments in this group\./);
  assert.match(await evalJs('location.hash'), /cat=praise/);
});

test('a Hinglish comment carries lang="hi-Latn"; an English one carries none; a comment is text, not markup', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  assert.equal(await evalJs('document.querySelector(".inb-text").lang'), 'hi-Latn', 'the first comment is Hinglish');
  assert.equal(await evalJs('document.querySelector("[data-pick=cmt_1] .pp-trow-t").getAttribute("lang")'), 'hi-Latn');
  assert.equal(await evalJs('document.querySelector("[data-pick=cmt_3] .pp-trow-t").hasAttribute("lang")'), false);
  assert.equal(await evalJs('document.querySelectorAll("#view b").length'), 0, 'the <b> in a comment was not turned into markup');
});

test('Edit opens a labelled reply box (Ctrl + Enter sends, Esc keeps the draft); the spam comment has Drop as its one primary', { skip }, async () => {
  const { evalJs, open, press } = await boot();
  await open({ width: 1440 });
  await press('e');
  assert.equal(await evalJs('document.activeElement.id'), 'draft-in');
  assert.equal(await evalJs('document.querySelector("label[for=draft-in]").textContent.trim()'), 'Your reply');
  await press('Escape');
  assert.equal(await evalJs('document.querySelector("#draft-in")'), null);
  await evalJs('document.querySelector("input[name=cat][value=flagged]").click()'); // the one spam comment
  assert.equal(await evalJs('document.querySelector("#view .btn-primary").dataset.action'), 'drop');
  assert.equal(await evalJs('document.querySelectorAll("#view .btn-primary").length'), 1);
});

test('reduced motion: nothing animates, and the keys still work', { skip }, async () => {
  const { evalJs, open, press } = await boot();
  await open({ width: 1440, reduce: true });
  await press('Enter');
  assert.equal(await evalJs('document.getAnimations().length'), 0);
  assert.equal(await evalJs(left), 43);
});

test('phone 390: the page <= 2,500 px, 0 targets under 44 px, text >= 12 px, no sideways overflow, the card comes before the queue', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 390 });
  const page = await evalJs('document.documentElement.scrollHeight');
  assert.ok(page <= LIMIT.pagePhone, `the page is ${page} px tall at 390 (limit ${LIMIT.pagePhone}, v4 1,587)`);
  assert.equal(await evalJs('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), true, 'no sideways overflow');
  const small = await evalJs(`JSON.stringify([...document.querySelectorAll("#view button, #view a, #view .seg label")].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.height < ${LIMIT.minTarget}; }).map((el) => (el.className || el.tagName) + ":" + Math.round(el.getBoundingClientRect().height)))`);
  assert.equal(small, '[]', `targets under ${LIMIT.minTarget} px: ${small}`);
  const tiny = await evalJs(`[...document.querySelectorAll("#view *")].filter((el) => el.children.length === 0 && el.textContent.trim() && parseFloat(getComputedStyle(el).fontSize) < ${LIMIT.minText}).map((el) => el.className).slice(0, 5).join(",")`);
  assert.equal(tiny, '', 'text under 12 px');
  assert.equal(await evalJs('document.querySelector(".pp-tfocus").getBoundingClientRect().top < document.querySelector(".pp-tqpane").getBoundingClientRect().top'), true, 'the card is above the queue');
  assert.equal(await evalJs('document.querySelectorAll("#view .btn-primary").length'), 1);
  const on = JSON.parse(await evalJs(ON_LINK));
  assert.equal(on.lines, 1, 'the word "On" is not split ("O" / "n") on a phone');
  assert.ok(on.titleLines >= 2, `the long title wraps (${on.titleLines} lines) and the label stays whole`);
  assert.ok(on.gap >= 1 && on.gap <= 12, `a space (${on.gap} px) between "On" and the title`);
  assert.equal(on.overflow, false);
});

test('the Inbox more-tools page on a phone: 44 px tabs and buttons, the first 8 comments then Show more, one reply area open at a time, <= 2,500 px; on a wide screen nothing is folded', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 390, page: 'tools' });
  const small = await evalJs('JSON.stringify([...document.querySelectorAll("#view [role=tab], #view .btn, #view summary")].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.height < 44; }).map((el) => (el.className || el.tagName) + ":" + Math.round(el.getBoundingClientRect().height)))');
  assert.equal(small, '[]', 'targets under 44 px: ' + small);
  const shown = 'document.querySelectorAll("#c-body > .card:not([data-pp-hidden])").length';
  assert.equal(await evalJs(shown), 8, 'the first 8 comments (10 made the page 2,733 px, over the 2,500 px budget)');
  const page = await evalJs('document.documentElement.scrollHeight');
  assert.ok(page <= 2500, 'the page is ' + page + ' px tall at 390 (limit 2,500; it was 17,604)');
  assert.equal(await evalJs('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), true, 'no sideways overflow');
  assert.equal(await evalJs('document.querySelector(".pp-bridge-more button").textContent'), 'Show 37 more');
  await evalJs('document.querySelectorAll("#c-body details.pp-bridge-reply summary")[0].click()');
  await evalJs('document.querySelectorAll("#c-body details.pp-bridge-reply summary")[1].click()');
  await sleep(200);
  assert.equal(await evalJs('document.querySelectorAll("#c-body details.pp-bridge-reply[open]").length'), 1, 'one reply area open at a time');
  assert.equal(await evalJs('document.querySelectorAll("#c-body details.pp-bridge-reply")[1].hasAttribute("open")'), true);
  await evalJs('document.querySelector(".pp-bridge-more button").click()');
  assert.equal(await evalJs(shown), 45, 'Show more reveals every comment');
  assert.equal(await evalJs('document.querySelector(".pp-bridge-more")'), null);
  await open({ width: 1440, page: 'tools' });
  assert.equal(await evalJs('document.querySelectorAll("#c-body details.pp-bridge-reply").length'), 0, 'a wide screen keeps the older page as it was');
  assert.equal(await evalJs(shown), 45);
});

test('the key chips and the keyboard lines are hidden on a touch screen (no hover)', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 390 });
  // the phone emulation is a touch screen; if this browser build still reports hover, the rule cannot apply and there is nothing to assert
  const touch = await evalJs('matchMedia("(hover: none)").matches || matchMedia("(pointer: coarse)").matches');
  if (!touch) return;
  assert.equal(await evalJs('[...document.querySelectorAll("#view .pp-kbd")].filter((el) => getComputedStyle(el).display !== "none").length'), 0);
});
