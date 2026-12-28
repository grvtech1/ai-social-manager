// The first edit's face (?ui=3) in a real browser with real sound and picture, on the made-up plant talk in three takes:
// what the slip asks, "Hear them" to its end, Stop, a place that is out, another telling, keyboard only, two widths.
// The asks about this video are answered at the browser's network layer by the route kit's stand-in server, which runs
// the real commands. Run: node --import ./test/env.mjs --test --test-concurrency=1 test/v5-edit-first-browser.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { ffmpeg, locateFfmpeg } from '../src/media/ffmpeg.js';
import { startKit, sleep, skip } from './v5-ui3-browser-kit.mjs';
import { ID, server as standIn } from './v5-edit-route-kit.js';
import { TAKES, editorTakes, firstPackage, secondsOf, takesAnswer } from './v5-edit-first-fixture.js';

const COLOUR = ['0x8a5a44', '0x4f6b4a', '0x44546b'];
const at = (name) => path.join(paths.data, 'uploads', name);
async function media() {
  fs.mkdirSync(at(''), { recursive: true });
  for (const [k, take] of TAKES.entries()) {
    const d = secondsOf(take);
    await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=c=${COLOUR[k]}:s=270x480:r=30:d=${d}`, '-f', 'lavfi', '-i', `sine=frequency=${220 + 110 * k}:sample_rate=48000:d=${d}`,
      '-vf', `drawbox=x='mod(t*90,230)':y=${90 + 120 * k}:w=40:h=40:color=white:t=fill`, '-c:v', 'libx264', '-preset', 'veryfast', '-bf', '0', '-g', '15', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-ac', '2', '-b:a', '64k', '-t', String(d), '-video_track_timescale', '30000', '-threads', '2', at(`${take.id}.mp4`)]);
    await ffmpeg(['-y', '-v', 'error', '-ss', '1', '-i', at(`${take.id}.mp4`), '-frames:v', '1', at(`${take.id}.jpg`)]);
  }
  fs.writeFileSync(at('list.txt'), TAKES.map((t) => `file '${t.id}.mp4'`).join('\n'));
  await ffmpeg(['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', at('list.txt'), '-c', 'copy', '-movflags', '+faststart', at('roll_e2e.mp4')]);
}

async function standingIn(page, over = {}) {
  const app = standIn({ editorTakes: editorTakes(TAKES), pkg: firstPackage(), ...over, reads: {
    [`/api/content/${ID}/takes`]: () => takesAnswer(TAKES),
    ...Object.fromEntries(TAKES.map((t, k) => [`/api/assets/${t.id}/waveform`, () => ({ peaks: Array.from({ length: 120 }, (_, n) => 0.2 + 0.6 * Math.abs(Math.sin(n / (3 + k)))) })])),
    [`/api/content/${ID}/editor/effects/suggest`]: () => ({ popups: [], dismissed: [] }),
    ...over.reads,
  } });
  const fulfil = (requestId, status, type, body) => page.send('Fetch.fulfillRequest', { requestId, responseCode: status, responseHeaders: [{ name: 'Content-Type', value: type }], body: body.toString('base64') })
    .catch((e) => { if (!/Invalid InterceptionId/.test(e.message)) throw e; }); // the page moved on before its answer: nobody waits for it
  page.on('Fetch.requestPaused', async ({ requestId, request }) => {
    const url = new URL(request.url);
    const frame = /^\/api\/takes\/(\w+)\/frame$/.exec(url.pathname);
    if (frame) return fulfil(requestId, 200, 'image/jpeg', fs.readFileSync(at(`${frame[1]}.jpg`)));
    const res = await app.fetch(url.pathname + url.search, { method: request.method, body: request.postData });
    return fulfil(requestId, res.status, 'application/json', Buffer.from(JSON.stringify(await res.json())));
  });
  await page.send('Fetch.enable', { patterns: [`*/api/content/${ID}`, `*/api/content/${ID}/*`, '*/api/takes/*', '*/api/jobs/j1', '*/api/assets/t?/waveform'].map((urlPattern) => ({ urlPattern })) });
  return app;
}
async function click(page, sel) {
  const p = await page.evalJs(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); if (r.bottom > innerHeight - 10 || r.top < 0 || !el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))) el.scrollIntoView({ block: 'center' }); const b = el.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
  assert.ok(p, `no ${sel}`);
  for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...p, button: 'left', clickCount: 1 });
  await sleep(350);
}
const KEYS = { k: ['KeyK', 75], Escape: ['Escape', 27], Enter: ['Enter', 13], Tab: ['Tab', 9] };
async function key(page, name) {
  const [code, windowsVirtualKeyCode] = KEYS[name];
  const text = name === 'Enter' ? { text: '\r' } : name === 'k' ? { text: 'k' } : {};
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code, windowsVirtualKeyCode, ...text });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode });
  await sleep(150);
}
async function shot(page, name) {
  const dir = process.env.ASM_SHOTS_DIR;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await sleep(350); // after a jump the page is painted in parts
  const image = await page.send('Page.captureScreenshot', { format: 'jpeg', quality: 82 });
  fs.writeFileSync(path.join(dir, `${name}.jpg`), Buffer.from(image.data, 'base64'));
}
const slip = (page) => page.evalJs('document.querySelector("#e-first").textContent.replace(/\\s+/g, " ").trim()');
const until = async (page, js, what, ms = 40_000) => { for (let n = 0; n < ms / 100; n += 1) { if (await page.evalJs(`Boolean(${js})`)) return; await sleep(100); } assert.fail(`${what}: ${await slip(page)}`); };
const slipSays = (page, text, ms) => until(page, `document.querySelector("#e-first").textContent.replace(/\\s+/g, " ").includes(${JSON.stringify(text)})`, text, ms);
const kept = (app) => app.truth().takePlan.lines.filter((l) => l.status === 'kept').length;
const READY = 'document.querySelector("#e-video")?.readyState >= 1 && document.querySelector("#e-first .fe-slip")';
const top = (page) => page.evalJs('window.scrollTo(0, 0)');
const sideways = (page) => page.evalJs('document.documentElement.scrollWidth - document.documentElement.clientWidth');

test('the first edit on Edit: asked, heard, cut, undone; places opened; keyboard; phone', { skip: skip || (!locateFfmpeg() && 'no ffmpeg'), timeout: 420_000 }, async (t) => {
  const { page } = await startKit(t); // the seed wants an empty data folder: the files come after
  await media();
  const extra = {}; // what only the read of the editor carries
  const app = await standingIn(page, { editorExtra: extra, reads: { '/api/jobs/j1': () => ({ job: { id: 'j1', status: 'succeeded' } }) } });
  const all = kept(app);
  await page.size(1440);
  await page.go(`#/edit/${ID}`, READY);
  await sleep(1200);

  await t.test('the slip asks two things with one black button in the first view', async () => {
    await shot(page, '1440-asks');
    assert.match(await slip(page), /^First edit/);
    const black = await page.evalJs('[...document.querySelectorAll(".btn.k")].filter((b) => { const r = b.getBoundingClientRect(); return r.height && r.top < innerHeight; }).map((b) => b.textContent.trim())');
    assert.equal(black.length, 1, JSON.stringify(black));
    await page.guards(1440);
  });

  await t.test('Stop cuts nothing', async () => {
    await click(page, '[data-first="hear:side"]');
    await slipSays(page, 'Hearing 2 of 7');
    await click(page, '[data-first="stop"]');
    await sleep(1500);
    assert.equal(app.writes.length, 0);
    assert.equal(await page.evalJs('document.querySelector("#e-video").paused'), true);
    assert.equal(await page.evalJs('document.querySelectorAll(".playing, .fe-bar").length'), 0);
  });

  await t.test('Hear them: two are kept, the rest leaves in one step, one Undo brings all back', async () => {
    await click(page, '[data-first="hear:again"]');
    await slipSays(page, 'Hearing 2 of 10');
    await sleep(700);
    assert.equal(await page.evalJs('document.querySelector("#e-video").playbackRate'), 1.5);
    await shot(page, '1440-hear');
    assert.notEqual(await page.evalJs('getComputedStyle(document.querySelector(".fe-bar .fe-key")).display'), 'none', 'with a keyboard the key is named');
    assert.match(await page.evalJs('document.querySelector(".fe-bar").textContent'), /Keep this one.*Like this one at \d:\d\d\?/);
    await click(page, '[data-first="keepit"]');
    await slipSays(page, 'Hearing 4 of 10');
    await sleep(900);
    await key(page, 'k');
    await slipSays(page, '2 kept');
    await shot(page, '1440-hear-kept');
    await slipSays(page, '8 lines out, you kept 2.', 60_000);
    assert.equal(app.writes.length, 1);
    assert.equal(kept(app), all - 8);
    assert.equal(await page.evalJs('(() => { const b = document.querySelector("[data-first=undo]").getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight; })()'), true, 'what happened is in view');
    await top(page);
    await shot(page, '1440-done');
    await click(page, '[data-first="undo"]');
    await slipSays(page, '10 lines say something again');
    assert.equal(kept(app), all);
  });

  await t.test('a place opens and one line comes back; another telling; an asked line', async () => {
    await click(page, '[data-first^="open:"]');
    await shot(page, '1440-open');
    await click(page, '[data-first^="back:"]');
    await sleep(500);
    assert.equal(kept(app), all + 1);
    await click(page, '[data-first^="tell:"]');
    await shot(page, '1440-tellings');
    await click(page, '[data-first^="told:"]');
    await until(page, 'document.querySelector("#e-video").paused === false', 'it plays');
    await until(page, 'document.querySelector("#e-video").paused', 'it ends');
    await click(page, '[data-first^="ask:"]');
    await shot(page, '1440-ask');
  });

  await t.test('all asked and answered: Next is the black button', async () => {
    await top(page);
    await click(page, '[data-first="cut:again"]');
    await click(page, '[data-first="cut:side"]');
    await slipSays(page, 'Only here: 28 September');
    await top(page);
    await shot(page, '1440-fact');
    await click(page, '[data-first="keep:fact"]');
    await sleep(500);
    await top(page);
    await shot(page, '1440-answered');
    assert.equal(await page.evalJs('document.querySelector("#e-next").classList.contains("k")'), true);
    await click(page, '#e-more');
    await click(page, '[data-first="all:ask"]');
    await shot(page, '1440-everything');
    assert.equal(await page.evalJs('document.activeElement.dataset.first'), 'all:keep-cancel');
    await click(page, '[data-first="all:yes"]');
    await slipSays(page, 'Every line is back in.');
  });

  for (const width of [390, 320]) {
    await t.test(`${width}: no sideways scroll, fingers fit, and it can be answered`, async () => {
      while (app.state.undo.length) { app.state.pkg = app.state.undo.at(-1); app.state.undo = app.state.undo.slice(0, -1); app.state.rev += 1; }
      await page.size(width);
      await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
      await page.go('#/videos', 'location.hash === "#/videos"');
      await page.go(`#/edit/${ID}`, READY);
      await sleep(900);
      assert.ok(await sideways(page) <= 0, 'sideways');
      const high = (height) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
      await high(700); // a phone that shows its browser bars
      await sleep(200);
      await shot(page, `${width}x700-top`);
      const at = await page.evalJs('Object.fromEntries([["way", ".etop .back"], ["name", ".etop .vt"], ["steps", ".etop .steps"], ["saved", ".etop .saved"], ["title", ".ehead h1"], ["next", "#e-next"], ["player", "#e-preview"], ["slip", ".fe-slip"], ["hear", "[data-first=\\"hear:again\\"]"], ["cut", "[data-first=\\"cut:again\\"]"]].map(([k, q]) => { const r = document.querySelector(q).getBoundingClientRect(); return [k, [Math.round(r.top), Math.round(r.bottom)]]; }))');
      t.diagnostic(`${width}: ${JSON.stringify(at)}`);
      await high(844);
      await sleep(200);
      if (width === 390) assert.ok(Math.max(at.hear[1], at.cut[1]) <= 700, `both buttons are whole in 390 x 700: ${JSON.stringify(at)}`);
      await shot(page, `${width}-top`);
      const first = await page.evalJs('(() => { const box = (q) => document.querySelector(q).getBoundingClientRect(); const row = [...document.querySelectorAll(".etools > .btn, .etools > details > summary, #e-next")].map((b) => b.getBoundingClientRect()); return { cut: Math.round(box("[data-first=\\"cut:again\\"]").bottom), captions: box("#e-fold").top > box("#e-doc").bottom - 1, over: row.some((a, i) => row.some((b, j) => i < j && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)), cutText: [...document.querySelectorAll(".ehead .row .btn")].filter((b) => b.scrollWidth > b.clientWidth + 1).length }; })()');
      assert.deepEqual({ ...first, cut: first.cut <= 844 || width < 390 ? true : first.cut }, { cut: true, captions: true, over: false, cutText: 0 });
      await page.evalJs('document.querySelector("#e-first").scrollIntoView({ block: "start" })');
      await sleep(300);
      await shot(page, `${width}-asks`);
      const small = await page.evalJs('[...document.querySelectorAll("#e-first button, .fe-cut")].filter((b) => b.getBoundingClientRect().height < 44).map((b) => b.dataset.first)');
      assert.deepEqual(small, []);
      await click(page, '[data-first="hear:again"]');
      await slipSays(page, 'Hearing 2 of 10');
      await sleep(600);
      await shot(page, `${width}-hear`);
      assert.ok(await sideways(page) <= 0, 'sideways while it plays');
      const seen = await page.evalJs('(() => { const a = document.querySelector("#e-first").getBoundingClientRect(); const b = document.querySelector(".fe-bar [data-first=keepit]").getBoundingClientRect(); return { stop: a.top >= -1 && a.top < innerHeight, keep: b.top >= a.bottom - 1 && b.bottom <= innerHeight }; })()');
      assert.deepEqual(seen, { stop: true, keep: true }, 'the slip and "Keep this one" are both in view');
      assert.equal(await page.evalJs('getComputedStyle(document.querySelector(".fe-bar .fe-key")).display'), 'none', 'no key is named where there is no keyboard');
      await click(page, '[data-first="stop"]');
      await click(page, '[data-first^="open:"]');
      await shot(page, `${width}-open`);
      if (width === 390) {
        await click(page, '[data-first="cut:again"]');
        await click(page, '[data-first="cut:side"]');
        await click(page, '[data-first="keep:fact"]');
        await sleep(400);
        await top(page);
        await shot(page, '390-answered');
        await page.evalJs('document.querySelector("#e-first").scrollIntoView({ block: "center" })');
        await shot(page, '390-answered-slip');
      }
      assert.ok(await sideways(page) <= 0, 'sideways with a place open');
      await page.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    });
  }

  await t.test('an old recording: a first edit is offered, made, and opens in its place', async () => {
    const first = app.state.pkg;
    app.state.pkg = { ...first, takePlan: { ...first.takePlan, by: 'lines', marks: undefined, cuts: undefined, tellings: undefined } };
    app.state.rev += 1;
    extra.firstEdit = { takes: 3, ai: 'google' };
    for (const width of [390, 1440]) {
      await page.size(width);
      await page.go('#/videos', 'location.hash === "#/videos"');
      await page.go(`#/edit/${ID}`, READY);
      await sleep(900);
      await page.evalJs('document.querySelector("#e-first").scrollIntoView({ block: "center" })');
      await shot(page, `${width}-offer`);
      assert.ok(await sideways(page) <= 0, 'sideways');
    }
    await click(page, '[data-first="make:rules"]');
    await slipSays(page, 'Making it from 3 takes');
    await shot(page, '1440-making');
    app.state.pkg = first;
    app.state.rev += 1;
    delete extra.firstEdit;
    await slipSays(page, '10 lines say something again', 15_000);
    assert.deepEqual(app.made, [{ ai: false, reader: 'google' }]);
    await until(page, 'document.querySelector("#e-video")?.readyState >= 1', 'the player is there');
    await click(page, '[data-first="hear:side"]');
    await slipSays(page, 'Hearing 2 of 7');
    await click(page, '[data-first="stop"]');
  });

  await t.test('with the keyboard only: hear, keep, stop, cut, undo', async () => {
    await page.size(1280);
    await page.evalJs('document.querySelector("[data-first=\\"hear:again\\"]").focus()');
    const writes = app.writes.length;
    await key(page, 'Enter');
    await slipSays(page, 'Hearing 1 of 10');
    assert.equal(await page.evalJs('document.activeElement.dataset.first'), 'pause');
    await key(page, 'k');
    await slipSays(page, '1 kept');
    await shot(page, '1280-hear');
    await key(page, 'Escape');
    assert.equal(await page.evalJs('document.activeElement.dataset.first'), 'hear:again', 'back where he was');
    assert.equal(app.writes.length, writes);
    await key(page, 'Tab');
    assert.equal(await page.evalJs('document.activeElement.dataset.first'), 'cut:again');
    await key(page, 'Enter');
    await slipSays(page, '10 lines out');
    assert.equal(await page.evalJs('document.activeElement.dataset.first'), 'undo');
    await key(page, 'Enter');
    await slipSays(page, '10 lines say something again');
  });
});
