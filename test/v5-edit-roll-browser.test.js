// The Edit screen (?ui=3) on a video of three takes, in a real browser with a real joined video file. All made up.
// The pages and the files come from the app's own server; what the screen asks about this video is answered at the
// browser's network layer by the route kit's stand-in server (the real command function, one Undo per request), with
// `roll` on GET .../takes and POST .../editor/commands as agreed with the server half.
// Run from the worktree: node --import ./test/env.mjs --test --test-concurrency=1 test/v5-edit-roll-browser.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { paths } from '../src/config.js';
import { ffmpeg, locateFfmpeg } from '../src/media/ffmpeg.js';
import { startKit, sleep, skip } from './v5-ui3-browser-kit.mjs';
import { ID, server as standIn } from './v5-edit-route-kit.js';
import { baseProject } from './edit-diff-helpers.js';
import { LINES, TAKES } from './v5-edit-roll-fixture.js';
import { createRoll } from '../public/v5/features/edit/roll.model.js';

const SECONDS = { ta: 8, tb: 6, tc: 4 };
const COLOUR = { ta: '0x8a5a44', tb: '0x4f6b4a', tc: '0x44546b' };
const EDITOR_TAKES = TAKES.map((t) => ({ id: t.id, name: `${t.id}.mp4`, seconds: SECONDS[t.id], clock: 'file', words: t.words }));
const run = (args) => spawnSync('ffprobe', ['-v', 'error', ...args], { encoding: 'utf8', maxBuffer: 1 << 24 }).stdout.trim();

/** Three small copies in one shape, joined without a new encode; `from` is read from the joined file, as the server does. */
async function media() {
  const dir = path.join(paths.data, 'uploads');
  fs.mkdirSync(dir, { recursive: true });
  const at = (name) => path.join(dir, name);
  for (const [k, id] of Object.keys(SECONDS).entries()) {
    await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=c=${COLOUR[id]}:s=270x480:r=30:d=${SECONDS[id]}`, '-f', 'lavfi', '-i', `sine=frequency=${220 + 110 * k}:sample_rate=48000:d=${SECONDS[id]}`,
      '-vf', `drawbox=x='mod(t*90,230)':y=${90 + 120 * k}:w=40:h=40:color=white:t=fill`, '-c:v', 'libx264', '-preset', 'veryfast', '-bf', '0', '-g', '15', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-ac', '2', '-b:a', '64k', '-shortest', '-video_track_timescale', '30000', '-threads', '2', at(`${id}.mp4`)]);
    await ffmpeg(['-y', '-v', 'error', '-ss', '1', '-i', at(`${id}.mp4`), '-frames:v', '1', at(`${id}.jpg`)]);
  }
  fs.writeFileSync(at('list.txt'), Object.keys(SECONDS).map((id) => `file '${id}.mp4'`).join('\n'));
  const started = Date.now();
  await ffmpeg(['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', at('list.txt'), '-c', 'copy', '-movflags', '+faststart', at('roll_e2e.mp4')]);
  const joinedIn = Date.now() - started;
  const pictures = (file) => run(['-select_streams', 'v:0', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', at(file)]).split(/\r?\n/).map(Number).sort((a, b) => a - b);
  const all = pictures('roll_e2e.mp4');
  let before = 0;
  const takes = Object.entries(SECONDS).map(([id, seconds]) => { const from = all[before]; before += pictures(`${id}.mp4`).length; return { id, from, seconds }; });
  assert.equal(all.length, before, 'every picture is in the joined file');
  return { takes, joinedIn, still: (id) => fs.readFileSync(at(`${id}.jpg`)) };
}

/** Answers every ask about this video from the stand-in; `state()` is what the preview is at. */
async function standingIn(page, { takes, still }, state) {
  const pkg = baseProject().package;
  const project = { ...pkg, takePlan: { ...pkg.takePlan, engine: 'lines', lines: LINES.map((l) => ({ ...l, sceneId: pkg.scenes[0].id })), pieces: [], leftOut: [], lineChoices: [] } };
  const roll = () => (state() === 'ready' ? { state: 'ready', url: '/files/uploads/roll_e2e.mp4', key: 'k1', takes } : { state: state(), takes: takes.map(({ id }) => ({ id })) });
  const app = standIn({ editorTakes: EDITOR_TAKES, pkg: project, reads: {
    [`/api/content/${ID}/takes`]: () => ({ takes: EDITOR_TAKES.map((t) => ({ id: t.id, url: `/files/uploads/${t.id}.mp4`, seconds: t.seconds })), pauses: { face: 1 }, speed: 1, roll: roll() }),
    ...Object.fromEntries(TAKES.map((t, k) => [`/api/assets/${t.id}/waveform`, () => ({ peaks: Array.from({ length: 120 }, (_, n) => 0.2 + 0.6 * Math.abs(Math.sin(n / (3 + k)))) })])),
    [`/api/content/${ID}/editor/effects/suggest`]: () => ({ popups: [], dismissed: [] }),
  } });
  const fulfil = (requestId, status, type, body) => page.send('Fetch.fulfillRequest', { requestId, responseCode: status, responseHeaders: [{ name: 'Content-Type', value: type }], body: body.toString('base64') });
  const asked = [];
  page.on('Fetch.requestPaused', async ({ requestId, request }) => {
    const url = new URL(request.url);
    asked.push(url.pathname + url.search);
    const frame = /^\/api\/takes\/(\w+)\/frame$/.exec(url.pathname);
    if (frame) return fulfil(requestId, 200, 'image/jpeg', still(frame[1]));
    const res = await app.fetch(url.pathname + url.search, { method: request.method, body: request.postData });
    return fulfil(requestId, res.status, 'application/json', Buffer.from(JSON.stringify(await res.json())));
  });
  await page.send('Fetch.enable', { patterns: [`*/api/content/${ID}`, `*/api/content/${ID}/*`, '*/api/takes/*', '*/api/assets/t?/waveform'].map((urlPattern) => ({ urlPattern })) });
  return { ...app, asked };
}

const SCREEN = createRoll({ pkg: { takePlan: { lines: LINES } }, takes: EDITOR_TAKES, roll: { state: 'ready', url: '/files/uploads/roll_e2e.mp4', takes: Object.entries(SECONDS).map(([id, seconds]) => ({ id, from: 0, seconds })) } });
const word = (takeId, n) => SCREEN.toWords(takeId, n, n)[0];
const centre = (page, sel) => page.evalJs(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); el.scrollIntoView({ block: 'center' }); const b = el.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
async function click(page, sel, { shift = false } = {}) {
  const at = await centre(page, sel);
  const modifiers = shift ? 8 : 0;
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at, button: 'left', clickCount: 1, modifiers });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at, button: 'left', clickCount: 1, modifiers });
}
/** A picture of the screen as it is in view, only when ASM_SHOTS_DIR is set. */
async function shot(page, name) {
  const dir = process.env.ASM_SHOTS_DIR;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  const image = await page.send('Page.captureScreenshot', { format: 'jpeg', quality: 80 });
  fs.writeFileSync(path.join(dir, `${name}.jpg`), Buffer.from(image.data, 'base64'));
}
const saved = async (app, count) => { for (let n = 0; n < 100 && app.writes.length < count; n += 1) await sleep(100); await sleep(300); };
const cuts = (app) => (app.truth().takePlan.wordCuts ?? []).map((c) => [c.takeId, c.ranges.map((r) => [r.firstWord, r.lastWord])]);
const READY = 'document.querySelector("#e-video")?.readyState >= 1 && document.querySelectorAll("#e-doc [data-w]").length > 20';

test('a video of three takes: order, play over the borders, cuts in real takes, one Undo, preview states', { skip: skip || (!locateFfmpeg() && 'no ffmpeg'), timeout: 240_000 }, async (t) => {
  const { page } = await startKit(t); // the seed wants an empty data folder: the files come after
  const made = await media();
  let state = 'ready';
  const app = await standingIn(page, made, () => state);
  await page.size(1440);
  await page.go(`#/edit/${ID}`, READY);
  await sleep(1200);

  await t.test('the words stand in the order of the video and the player plays the joined file', async () => {
    const text = await page.evalJs('document.querySelector("#e-doc").textContent.replace(/\\s+/g, " ")');
    assert.ok(text.indexOf('Open') < text.indexOf('Last') && text.indexOf('Last') < text.indexOf('green'));
    assert.match(await page.evalJs('document.querySelector("#e-video").currentSrc'), /roll_e2e\.mp4$/);
    assert.ok(app.asked.some((p) => p.startsWith('/api/takes/tb/frame')) && !app.asked.some((p) => p.includes('/roll/')), 'real takes only');
    await page.guards(1440);
    await shot(page, 'roll-1440-ready');
  });

  await t.test('Play goes over every border without stopping and the screen clock never jumps back', async () => {
    await page.evalJs(`(() => {
      const v = document.querySelector('#e-video');
      const log = window.__roll = { bars: [], pauses: 0, waits: [] };
      v.addEventListener('pause', () => { log.pauses += 1; });
      let from = 0;
      v.addEventListener('seeking', () => { from = performance.now(); });
      v.addEventListener('seeked', () => { if (from && !v.paused) v.requestVideoFrameCallback(() => { log.waits.push(performance.now() - from); from = 0; }); });
      const look = () => { log.bars.push([parseFloat(document.querySelector('#e-pg').getAttribute('width')), v.currentTime, parseFloat(document.querySelector('#e-ph').getAttribute('x1'))]); if (log.pauses === 0) requestAnimationFrame(look); };
      v.addEventListener('play', () => requestAnimationFrame(look), { once: true });
    })()`);
    await click(page, '#e-vplay');
    await page.wait('window.__roll.pauses > 0', 45_000);
    const log = await page.evalJs('window.__roll');
    assert.equal(log.pauses, 1);
    log.bars.slice(1).forEach(([bar], i) => assert.ok(bar >= log.bars[i][0] - 0.01, `the clock went back: ${log.bars[i][0]} -> ${bar}`));
    const length = SCREEN.take.seconds;
    const end = SCREEN.take.words[word('tc', 2)].end; // "watching." is the last word that is in the video
    assert.ok(log.bars.at(-1)[0] >= 98, `it reached ${log.bars.at(-1)[0]} of 100 of the video`);
    assert.ok(Math.abs(log.bars.at(-1)[2] - (end / length) * 100) < 1.5, `the playhead of the recording stands at ${log.bars.at(-1)[2]} of 100`);
    // the telling of the first take that stands third plays from the first take's place in the file
    const tip = [SCREEN.take.words[word('ta', 10)].start, SCREEN.take.words[word('ta', 12)].end].map((s) => (s / length) * 100);
    const during = log.bars.filter(([, , head]) => head > tip[0] + 1 && head < tip[1] - 1);
    assert.ok(during.length > 5 && during.every(([, time]) => time < made.takes[1].from), 'the third sentence plays from the first take');
    t.diagnostic(`border waits while playing (ms): ${log.waits.map(Math.round).join(', ')}`);
  });

  await t.test('20 borders: a seek in the joined file to the first new picture', async () => {
    const places = [made.takes[1].from + 0.35, 4.3, made.takes[2].from + 0.35, made.takes[1].from + 2.1, 0.35];
    const waits = await page.evalJs(`(async () => {
      const v = document.createElement('video'); v.muted = true; v.src = '/files/uploads/roll_e2e.mp4'; v.style = 'position:fixed;left:0;top:0;width:54px';
      document.body.append(v); await v.play();
      const out = [];
      for (let n = 0; n < 20; n += 1) {
        await new Promise((done) => setTimeout(done, 350));
        const from = performance.now();
        v.currentTime = ${JSON.stringify(places)}[n % ${places.length}];
        await new Promise((done) => v.addEventListener('seeked', () => v.requestVideoFrameCallback(() => done()), { once: true }));
        out.push(performance.now() - from);
      }
      v.remove();
      return out;
    })()`);
    const sorted = [...waits].sort((a, b) => a - b);
    const heap = (await page.send('Runtime.getHeapUsage')).usedSize / 1e6;
    t.diagnostic(`MEASURED join ${made.joinedIn} ms; border p50 ${Math.round(sorted[9])} ms, p95 ${Math.round(sorted[18])} ms; page heap ${heap.toFixed(1)} MB`);
  });

  await page.go(`#/edit/${ID}`, READY);
  await sleep(800);

  await t.test('a word cut in the second take arrives with that take\'s own number, and one Undo brings it back', async () => {
    const before = app.writes.length;
    await click(page, `#e-doc [data-w="${word('tb', 2)}"]`);
    await saved(app, before + 1);
    assert.deepEqual(app.writes.at(-1).body.command, { type: 'words.cut', takeId: 'tb', ranges: [{ firstWord: 2, lastWord: 2 }], cut: true });
    await click(page, '#e-head [data-travel="undo"]');
    await saved(app, before + 2);
    assert.deepEqual(cuts(app), []);
  });

  await t.test('Shift+click over a border sends two commands in one request, and one Undo takes both back', async () => {
    const before = app.writes.length;
    await click(page, `#e-doc [data-w="${word('ta', 12)}"]`);
    await saved(app, before + 1);
    await click(page, `#e-doc [data-w="${word('tb', 5)}"]`, { shift: true });
    await saved(app, before + 2);
    assert.equal(app.writes.at(-1).path, `/api/content/${ID}/editor/commands`);
    assert.deepEqual(app.writes.at(-1).body.commands.map((c) => c.takeId), ['ta', 'tb']);
    assert.deepEqual(cuts(app), [['ta', [[12, 12]]], ['tb', [[4, 5]]]]);
    await shot(page, 'roll-1440-cut-over-border');
    await click(page, '#e-head [data-travel="undo"]');
    await saved(app, before + 3);
    assert.deepEqual(cuts(app), [['ta', [[12, 12]]]]);
    await page.guards(1440);
  });

  await t.test('on a phone, while the preview is made, and when none could be', async () => {
    await page.size(390);
    await page.go(`#/edit/${ID}`, READY);
    await sleep(800);
    await page.guards(390);
    await shot(page, 'roll-390-ready');
    state = 'making';
    await page.go(`#/edit/${ID}`, '!!document.querySelector(".rollwait")');
    assert.match(await page.evalJs('document.querySelector(".rollwait").textContent'), /Making the preview of your 3 takes/);
    await page.guards(390);
    await shot(page, 'roll-390-making');
    await page.size(1440);
    await sleep(400);
    await shot(page, 'roll-1440-making');
    state = 'ready';
    await page.wait(READY, 12_000); // it looks again by itself
    // No preview could be made: the takes' own files play, and nothing is said about it.
    state = 'failed';
    await page.go(`#/edit/${ID}`, READY);
    assert.match(await page.evalJs('document.querySelector("#e-video").currentSrc'), /uploads\/t[abc]\.mp4$/);
    assert.doesNotMatch(await page.evalJs('document.body.innerText'), /could not be made|Try again/);
    await page.guards(1440);
    await shot(page, 'roll-1440-own-files');
    await page.size(390);
    await sleep(400);
    await page.guards(390);
    await shot(page, 'roll-390-own-files');
  });
});
