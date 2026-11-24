// R4-V2 P6.5 browser test for recording mode (written and syntax-checked by the builder; the merge captain runs it in the integration worktree).
// The real record route and the real stylesheet draw a 6-line Hinglish script and the plan's gates are measured:
// Space = next line, Left = previous line, Esc = back to the video page; exactly ONE primary button on every screen; the bars and the rail are
// hidden (the CSS on :root[data-route="record"]); the line is 44/56 type on a laptop; at 390 the page is <= 1,000 px tall (v4: 924), nothing
// scrolls sideways and every button is 44 px. No app server, no network. Run (PowerShell, integration worktree):
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-record-browser.test.js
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
const LIMIT = { pagePhone: 1000, target: 44, bigPx: 44, bigLine: 56 };

// The shell bars are in the fixture so the test proves the CSS hides them. The route is the real one; only the data is a fixture.
const FIXTURE_HTML = '<!doctype html><html lang="en" data-look="reelpop" data-theme="light" data-route="record"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/v2/css/fixture.css"></head><body><nav class="tabbar">Tabs</nav><header class="topbar">Top</header><nav class="bottomnav">Bottom</nav><main id="view" data-kind="v2" tabindex="-1"></main><div id="announce-polite"></div><div id="alert-region"></div><script type="module" src="/fixture.js"></script></body></html>';

const FIXTURE_JS = `
import { render } from '/v2/features/record/record.route.js';
const qs = new URLSearchParams(location.search);
const lines = ['Claude ko kya yaad hai, ye ek minute mein check karo.', 'Settings kholo, phir Memory par jao.', 'Wahan jo likha hai wo sab tumhare baare mein hai.', 'Kuch galat ho to ek click mein hata do.', 'Ye sab free hai, aur 30 second lagte hain.', 'Try karo aur batao kya mila.'];
const count = Number(qs.get('lines') || 0); // ?lines=40: a long script
const script = count ? Array.from({ length: count }, (_, i) => 'Line number ' + (i + 1) + ' of the script, said your own way.') : lines;
const long = qs.get('long') === '1'; // ?long=1: every line is about 8 lines of big type
const said = long ? script.map((l) => (l + ' ').repeat(6)) : script;
// ?cues=1: every scene carries a delivery cue (one stressed word, one long pause) and a style; ?marks=1: the narration itself has an old '//' pause mark
const cueOf = (l) => { const w = l.split(' '); return [w[0], '*' + w[1] + '*', w[2], '//', ...w.slice(3)].join(' '); };
const withPause = (l) => l.split(' ').flatMap((x, i) => (i === 2 ? [x, '//'] : [x])).join(' ');
const sceneOf = (narration) => (qs.get('cues') === '1' ? { narration, delivery: { cue: cueOf(narration), energy: 'high', pace: 'fast', tone: 'curious' } } : { narration: qs.get('marks') === '1' ? withPause(narration) : narration });
window.__went = [];
history.replaceState(null, '', '#/record/v1');
const page = document.createElement('div');
await render(page, ['v1'], {}, {
  load: async () => ({ item: { id: 'v1', title: 'Claude memory check', language: 'hinglish' }, version: { package: { scenes: said.map(sceneOf) } } }),
  wake: qs.get('wake') === 'off' ? async () => undefined : async () => ({ release: async () => {} }), go: (h) => { window.__went.push(h); },
});
document.getElementById('view').append(page);
window.__ready = true;
`;

function startFixtureServer() {
  const v2css = fs.readFileSync(path.join(PUBLIC, 'v2', 'css', 'v2.css'), 'utf8');
  // the captain adds the record.css import to v2.css; until then the fixture adds it so the page is the real thing
  const cssText = v2css.includes('features/record.css') ? v2css : `${v2css}\n@import url('./features/record.css') layer(features);`;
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
    const open = async ({ width = 1440, query = '' } = {}) => {
      await send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 600 });
      await send('Page.navigate', { url: `${base}/fixture.html?n=${Math.random()}${query ? `&${query}` : ''}` });
      for (let i = 0; i < 100; i += 1) {
        if (await evalJs('window.__ready === true').catch(() => false)) break;
        await sleep(150);
      }
      assert.equal(await evalJs('window.__ready === true'), true, 'the fixture page drew');
      await sleep(300);
    };
    // A real key press (not a synthetic event): Input.dispatchKeyEvent goes through the browser's own key handling, so Space on a focused button really clicks.
    const KEYS = { ' ': [32, 'Space'], ArrowLeft: [37, 'ArrowLeft'], Escape: [27, 'Escape'], Tab: [9, 'Tab'] };
    const press = async (key) => {
      const [code, name] = KEYS[key];
      const base = { key, code: name, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code };
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base, ...(key === ' ' ? { text: ' ' } : {}) });
      if (key === ' ') await send('Input.dispatchKeyEvent', { type: 'char', text: ' ', ...base });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
      await sleep(150);
    };
    return { evalJs, open, press, close: async () => { await browser.close().catch(() => {}); server.close(); } };
  })();
  return booting;
}
test.after(async () => { if (booting) await (await booting).close(); });

const LINE = 'document.querySelector(".pp-rec__line")?.textContent ?? ""';
const COUNT = 'document.querySelector(".pp-rec__count")?.textContent ?? ""';
const PRIMARY = 'document.querySelectorAll("#view .btn-primary").length';

test('desktop 1440: the first line is 44/56 type, the counter and the film (one frame per line) show, exactly one primary button, the bars are hidden', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440 });
  assert.match(await evalJs(LINE), /^Claude ko kya yaad hai/);
  assert.equal(await evalJs(COUNT), 'Line 1 of 6');
  assert.equal(await evalJs('document.querySelectorAll(".pp-rec__frame").length'), 6);
  assert.equal(await evalJs('document.querySelectorAll(".pp-rec__frame.is-now").length'), 1);
  assert.equal(await evalJs(PRIMARY), 1, 'one primary button');
  assert.match(await evalJs('document.querySelector("#view .btn-primary").textContent'), /Next line/);
  assert.equal(await evalJs('document.querySelectorAll("#view h1").length'), 1);
  assert.equal(await evalJs('getComputedStyle(document.querySelector(".pp-rec__line")).fontSize'), `${LIMIT.bigPx}px`);
  assert.equal(await evalJs('getComputedStyle(document.querySelector(".pp-rec__line")).lineHeight'), `${LIMIT.bigLine}px`);
  assert.equal(await evalJs('document.querySelector(".pp-rec__line").getAttribute("lang")'), 'hi-Latn', 'a Hinglish line is marked');
  for (const bar of ['.tabbar', '.topbar', '.bottomnav']) assert.equal(await evalJs(`getComputedStyle(document.querySelector("${bar}")).display`), 'none', `${bar} is hidden on the recording route`);
});

test('Space goes to the next line, Left goes back, Esc leaves to the video page', { skip }, async () => {
  const { evalJs, open, press } = await boot();
  await open({ width: 1440 });
  await press(' ');
  assert.equal(await evalJs(COUNT), 'Line 2 of 6');
  assert.match(await evalJs(LINE), /^Settings kholo/);
  await press(' ');
  assert.equal(await evalJs(COUNT), 'Line 3 of 6', 'the second Space works too, with the Next button focused after a repaint');
  await press('ArrowLeft');
  assert.equal(await evalJs(COUNT), 'Line 2 of 6');
  await press('Escape');
  assert.deepEqual(await evalJs('window.__went'), ['#/videos/v1']);
});

test('Space moves exactly ONE line even when the Next button has the focus (the key and the click are not both taken)', { skip }, async () => {
  const { evalJs, open, press } = await boot();
  await open({ width: 1440 });
  await evalJs('document.querySelector("[data-action=next]").focus()');
  await press(' ');
  assert.equal(await evalJs(COUNT), 'Line 2 of 6');
});

test('after the last line: "That was the last line", one primary "Add the takes" to the takes tab', { skip }, async () => {
  const { evalJs, open, press } = await boot();
  await open({ width: 1440 });
  for (let i = 0; i < 6; i += 1) await press(' ');
  assert.match(await evalJs('document.querySelector(".pp-rec__done").textContent'), /That was the last line/);
  assert.equal(await evalJs(PRIMARY), 1);
  assert.equal(await evalJs('document.querySelector("#view .btn-primary").getAttribute("href")'), '#/videos/v1?tab=takes');
  assert.equal(await evalJs('document.querySelectorAll(".pp-rec__frame.is-done").length'), 6, 'the film is complete');
  await press('ArrowLeft');
  assert.equal(await evalJs(COUNT), 'Line 6 of 6');
});

test('phone 390: the page is <= 1,000 px tall, no sideways overflow, every button is 44 px, the hint is not shown', { skip }, async () => {
  const { evalJs, open, press } = await boot();
  await open({ width: 390 });
  for (let step = 0; step < 7; step += 1) {
    const page = await evalJs('document.documentElement.scrollHeight');
    assert.ok(page <= LIMIT.pagePhone, `step ${step}: the page is ${page} px tall at 390 (limit ${LIMIT.pagePhone}, v4 924)`);
    assert.equal(await evalJs('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), true, `step ${step}: no sideways overflow`);
    assert.equal(await evalJs(`[...document.querySelectorAll("#view .btn")].filter((el) => el.getBoundingClientRect().height > 0 && el.getBoundingClientRect().height < ${LIMIT.target}).length`), 0, `step ${step}: every button is 44 px`);
    assert.equal(await evalJs(PRIMARY), 1, `step ${step}: one primary`);
    await press(' ');
  }
  assert.equal(await evalJs('getComputedStyle(document.querySelector(".pp-rec__hint")).display'), 'none');
});

const BAR_EDGE = '(() => { const r = document.querySelector(".pp-rec__bar").getBoundingClientRect(); return [Math.round(r.bottom), window.innerHeight, Math.round(r.height)]; })()';

test('phone 390 (wave 4): the bar is pinned to the bottom of the screen for a short line AND a very long one, Next line is 56 px, Leave is 44 px', { skip }, async () => {
  const { evalJs, open, press } = await boot();
  for (const query of ['', 'long=1']) {
    await open({ width: 390, query });
    for (let step = 0; step < 3; step += 1) {
      const [bottom, inner, height] = await evalJs(BAR_EDGE);
      assert.ok(Math.abs(bottom - inner) <= 1, `${query || 'short'} step ${step}: the bar ends at the bottom of the screen (${bottom} of ${inner})`);
      const next = await evalJs('(() => { const r = document.querySelector("[data-action=next]").getBoundingClientRect(); return [Math.round(r.height), Math.round(r.top)]; })()');
      assert.ok(next[0] >= 56, `Next line is ${next[0]} px high (56 wanted)`);
      assert.ok(next[1] > 844 / 2, `Next line is in the lower half (top ${next[1]})`);
      assert.ok(height >= 56, `the bar is ${height} px`);
      await press(' ');
    }
    const leave = await evalJs('Math.round(document.querySelector(".pp-rec__leave .btn").getBoundingClientRect().height)');
    assert.ok(leave >= 44, `Leave recording is ${leave} px high`);
    assert.equal(await evalJs('document.querySelector(".pp-rec__head").contains(document.querySelector(".pp-rec__leave"))'), true, 'Leave is in the header, away from the bar');
  }
});

test('phone 390 (wave 4): the long line scrolls above the bar and never goes under it; the safe-area padding is part of the bar', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 390, query: 'long=1' });
  const gap = await evalJs('(() => { const line = document.querySelector(".pp-rec__line").getBoundingClientRect(); const bar = document.querySelector(".pp-rec__bar").getBoundingClientRect(); document.querySelector(".pp-rec__line").scrollIntoView({ block: "end" }); const after = document.querySelector(".pp-rec__line").getBoundingClientRect(); return [Math.round(after.bottom), Math.round(bar.top), Math.round(line.height)]; })()');
  assert.ok(gap[2] > 200, `the line is tall (${gap[2]} px)`);
  assert.ok(gap[0] <= gap[1], `the end of the line (${gap[0]}) is above the bar (${gap[1]}) once scrolled`);
  assert.match(await evalJs('getComputedStyle(document.querySelector(".pp-rec__bar")).paddingBottom'), /^\d+(\.\d+)?px$/);
});

test('a 40 line script shows a counter and a thin progress bar, not 40 slivers; 24 lines still show frames at least 6 px wide', { skip }, async () => {
  const { evalJs, open, press } = await boot();
  await open({ width: 390, query: 'lines=40' });
  assert.equal(await evalJs('document.querySelectorAll(".pp-rec__frame").length'), 0);
  assert.equal(await evalJs('document.querySelectorAll("progress.pp-rec__progress").length'), 1);
  assert.equal(await evalJs(COUNT), 'Line 1 of 40');
  await press(' ');
  assert.equal(await evalJs('document.querySelector("progress.pp-rec__progress").value'), 1);
  await open({ width: 360, query: 'lines=24' });
  assert.equal(await evalJs('document.querySelectorAll(".pp-rec__frame").length'), 24);
  const narrowest = await evalJs('Math.min(...[...document.querySelectorAll(".pp-rec__frame")].map((f) => f.getBoundingClientRect().width))');
  assert.ok(narrowest >= 6, `the narrowest frame is ${narrowest} px at 360`);
  assert.equal(await evalJs('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), true);
});

test('the screen note: "Screen stays on" when the lock is held, "Screen may turn off" when the browser has no wake lock', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 390 });
  assert.equal(await evalJs('document.querySelector(".pp-rec__wake").textContent'), 'Screen stays on');
  await open({ width: 390, query: 'wake=off' });
  assert.equal(await evalJs('document.querySelector(".pp-rec__wake").textContent'), 'Screen may turn off');
});

test('the last step on a phone: the bar holds "Read the last line again" and the one primary "Add the takes", both 56 px high', { skip }, async () => {
  const { evalJs, open, press } = await boot();
  await open({ width: 390 });
  for (let i = 0; i < 6; i += 1) await press(' ');
  assert.equal(await evalJs('document.querySelector(".pp-rec__bar .btn-primary").getAttribute("href")'), '#/videos/v1?tab=takes');
  assert.equal(await evalJs(PRIMARY), 1);
  assert.equal(await evalJs('[...document.querySelectorAll(".pp-rec__bar .btn")].every((b) => b.getBoundingClientRect().height >= 56)'), true);
  const [bottom, inner] = await evalJs(BAR_EDGE);
  assert.ok(Math.abs(bottom - inner) <= 1, 'the bar is still at the bottom on the last step');
});

const SAYS = 'document.getElementById("announce-polite")?.textContent ?? ""';
const MARKS_OK = '({ stress: document.querySelectorAll(".pp-rec__line .pp-rec__stress").length, pause: [...document.querySelectorAll(".pp-rec__line .pp-rec__pause")].map((e) => e.textContent), cue: document.querySelector(".pp-rec__cue")?.textContent ?? "", legend: !!document.querySelector(".pp-rec__legend") && getComputedStyle(document.querySelector(".pp-rec__legend")).display !== "none" })';

test('delivery cues at 1440: one stressed word is bold AND underlined, the pause is the word "pause" in a box, the style is a sentence, the legend shows', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 1440, query: 'cues=1' });
  assert.deepEqual(await evalJs(MARKS_OK), { stress: 1, pause: ['long pause'], cue: 'Say it: high energy, fast, curious', legend: true });
  const stress = await evalJs('(() => { const c = getComputedStyle(document.querySelector(".pp-rec__stress")); return [c.textDecorationLine, c.fontWeight]; })()');
  assert.match(stress[0], /underline/, 'underlined: not colour alone');
  assert.equal(stress[1], '800');
  const box = await evalJs('(() => { const c = getComputedStyle(document.querySelector(".pp-rec__pause")); return [parseFloat(c.borderTopWidth) > 0, c.borderTopStyle]; })()');
  assert.deepEqual(box, [true, 'solid'], 'the pause has a visible box');
  assert.equal(await evalJs(PRIMARY), 1);
  assert.match(await evalJs(LINE), /^Claude ko kya long pause yaad hai/, 'the marks are in the line, in the order said');
});

test('delivery cues at 390: nothing scrolls sideways, the page stays <= 1,000 px, buttons are 44 px, the legend stays visible (the keys hint does not), a very long marked line scrolls above the pinned bar', { skip }, async () => {
  const { evalJs, open, press } = await boot();
  for (const query of ['cues=1', 'cues=1&long=1']) {
    await open({ width: 390, query });
    for (let step = 0; step < 3; step += 1) {
      assert.equal((await evalJs(MARKS_OK)).legend, true, `${query} step ${step}: the legend shows on a phone`);
      assert.equal(await evalJs('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), true, `${query} step ${step}: no sideways overflow`);
      assert.equal(await evalJs(`[...document.querySelectorAll("#view .btn")].filter((el) => el.getBoundingClientRect().height > 0 && el.getBoundingClientRect().height < ${LIMIT.target}).length`), 0, `${query} step ${step}: every button is 44 px`);
      if (!query.includes('long')) assert.ok(await evalJs('document.documentElement.scrollHeight') <= LIMIT.pagePhone, `${query} step ${step}: the page is short enough`);
      const [bottom, inner] = await evalJs(BAR_EDGE);
      assert.ok(Math.abs(bottom - inner) <= 1, `${query} step ${step}: the bar is still pinned to the bottom`);
      await press(' ');
    }
  }
  assert.equal(await evalJs('getComputedStyle(document.querySelector(".pp-rec__hint")).display'), 'none');
});

test('a script without delivery cues shows no cue strip, no marks and no legend', { skip }, async () => {
  const { evalJs, open } = await boot();
  await open({ width: 390 });
  assert.deepEqual(await evalJs(MARKS_OK), { stress: 0, pause: [], cue: '', legend: false });
});

test('old // pause marks in the narration are not shown, and the live region says the line (without them) on next and previous', { skip }, async () => {
  const { evalJs, open, press } = await boot();
  await open({ width: 390, query: 'marks=1' });
  assert.doesNotMatch(await evalJs(LINE), /\/\//);
  await press(' ');
  assert.equal(await evalJs(SAYS), 'Line 2 of 6. Settings kholo, phir Memory par jao.');
  await press(' ');
  assert.equal(await evalJs(SAYS), 'Line 3 of 6. Wahan jo likha hai wo sab tumhare baare mein hai.');
  await press('ArrowLeft');
  assert.equal(await evalJs(SAYS), 'Line 2 of 6. Settings kholo, phir Memory par jao.');
  assert.doesNotMatch(await evalJs(SAYS), /\/\//);
});
