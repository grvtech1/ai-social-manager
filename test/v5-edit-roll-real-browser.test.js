// The Edit screen (?ui=3) on a video of three takes against the app's own routes: the server makes the light copies,
// joins them and applies the changes; nothing is answered by a stand-in. All takes and words are made up.
// Run from the worktree: node --import ./test/env.mjs --test --test-concurrency=1 test/v5-edit-roll-real-browser.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { ffmpeg, locateFfmpeg } from '../src/media/ffmpeg.js';
import { createRecording, startRecordingEdit } from '../src/content/recording-start.js';
import { settingsFor } from './helpers.js';
import { addTake } from './first-edit-db-helpers.js';
import { startKit, sleep, skip } from './v5-ui3-browser-kit.mjs';
import { createRoll } from '../public/v5/features/edit/roll.model.js';

const TAKES = [
  ['aaj dukaan ke ek kaam ki baat', 'dukaan ka invoice printer se nikalta hai'],
  ['grahak ko paisa wapas turant milta', 'agle hafte phir milenge dosto'],
  ['bill ki copy phone par bhi aati', 'yeh tareeka har roz kaam aata hai'],
];
const COLOURS = ['0x8a5a44', '0x4f6b4a', '0x44546b'];

/** Three takes of one video with real (made) files, in the throw-away data folder, before the server starts. */
async function prepare(db) {
  const { contentId } = createRecording(db, settingsFor(db, { aiEdit: { firstEdit: 'all' } }), { title: 'Dukaan in one minute', language: 'hinglish' });
  fs.mkdirSync(paths.uploads, { recursive: true });
  const ids = [];
  for (const [k, sentences] of TAKES.entries()) {
    const id = addTake(db, contentId, sentences);
    const words = JSON.parse(db.get('SELECT meta_json FROM assets WHERE id = ?', id).meta_json).transcript.words;
    const seconds = Math.round((words.at(-1).end + 0.6) * 10) / 10;
    await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=c=${COLOURS[k]}:s=720x1280:r=30:d=${seconds}`, '-f', 'lavfi', '-i', `sine=frequency=${220 + 110 * k}:sample_rate=48000:d=${seconds}`,
      '-vf', `drawbox=x='mod(t*240,600)':y=${200 + 300 * k}:w=120:h=120:color=white:t=fill`, '-c:v', 'libx264', '-preset', 'veryfast', '-g', '60', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-ac', '2', '-b:a', '96k', '-shortest', '-threads', '2', path.join(paths.uploads, `${id}.mp4`)]);
    ids.push(id);
  }
  startRecordingEdit(db, contentId);
  return { rollContent: contentId, rollTakes: ids };
}

const READY = 'document.querySelector("#e-video")?.readyState >= 1 && document.querySelectorAll("#e-doc [data-w]").length > 20';
const centre = (page, sel) => page.evalJs(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); el.scrollIntoView({ block: 'center' }); const b = el.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
async function click(page, sel, { shift = false } = {}) {
  const at = await centre(page, sel);
  const modifiers = shift ? 8 : 0;
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at, button: 'left', clickCount: 1, modifiers });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at, button: 'left', clickCount: 1, modifiers });
}
async function shot(page, name) {
  const dir = process.env.ASM_SHOTS_DIR;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  const image = await page.send('Page.captureScreenshot', { format: 'jpeg', quality: 80 });
  fs.writeFileSync(path.join(dir, `${name}.jpg`), Buffer.from(image.data, 'base64'));
}

/** Listens to the player from here on: every picture it shows, every stretch of silence, every pause, the clock. */
const LISTEN = `(() => {
  const v = document.querySelector('#e-video');
  const log = window.__heard = { seams: [], silences: [], pauses: 0, bars: [], done: false };
  const sound = new AudioContext();
  const tap = sound.createScriptProcessor(256, 1, 1);
  sound.createMediaElementSource(v).connect(tap);
  tap.connect(sound.destination);
  let quiet = 0, heard = false;
  tap.onaudioprocess = (e) => {
    const inside = e.inputBuffer.getChannelData(0);
    e.outputBuffer.getChannelData(0).set(inside);
    const loud = Math.sqrt(inside.reduce((n, x) => n + x * x, 0) / inside.length) > 0.01;
    if (loud) { if (heard && quiet) log.silences.push(Math.round(quiet * 1000)); heard = true; quiet = 0; }
    else if (heard && !v.paused) quiet += inside.length / sound.sampleRate;
  };
  let last = null;
  const picture = (now, info) => {
    const src = v.currentSrc;
    if (last && !v.paused) {
      const moved = info.mediaTime - last.time;
      if (src !== last.src || moved < -0.001 || moved > 0.12) log.seams.push(Math.round(now - last.now));
    }
    last = { now, time: info.mediaTime, src };
    v.requestVideoFrameCallback(picture);
  };
  v.requestVideoFrameCallback(picture);
  v.addEventListener('play', () => { sound.resume(); });
  sound.resume();
  v.addEventListener('pause', () => { if (!v.ended) log.pauses += 1; });
  const look = () => { log.bars.push(parseFloat(document.querySelector('#e-pg').getAttribute('width'))); if (!log.done) requestAnimationFrame(look); };
  requestAnimationFrame(look);
})()`;

test('three takes against the real routes: the preview is made, plays over the borders, takes cuts, and survives losing it', { skip: skip || (!locateFfmpeg() && 'no ffmpeg'), timeout: 400_000 }, async (t) => {
  const { page, seed } = await startKit(t, { prepare });
  const id = seed.rollContent;
  const data = (end) => page.evalJs(`fetch('/api/content/${id}${end}').then((r) => r.json()).then((r) => r.data)`);
  const posted = [];
  page.on('Network.requestWillBeSent', ({ request }) => { if (request.method === 'POST' && request.url.includes('/editor/')) posted.push({ path: new URL(request.url).pathname, body: JSON.parse(request.postData ?? '{}') }); });
  await page.send('Network.enable', {});
  await page.size(1440);
  const opened = Date.now();
  await page.go(`#/edit/${id}`, '!!document.querySelector(".rollwait, #e-video") && document.querySelectorAll("#e-doc [data-w]").length > 20');
  const first = await page.evalJs('document.querySelector(".rollwait")?.textContent ?? "no wait shown"');
  await shot(page, 'real-1440-making');
  await page.wait(READY, 120_000);
  const readyIn = Date.now() - opened;
  await sleep(1500);
  const editor = await data('/editor');
  const takes = await data('/takes');
  const model = createRoll({ pkg: editor.project.package, takes: editor.takes, roll: takes.roll, files: takes.takes });
  const word = (k, n) => model.toWords(seed.rollTakes[k], n, n)[0];
  const cuts = async () => ((await data('/editor')).project.package.takePlan.wordCuts ?? []).map((c) => [seed.rollTakes.indexOf(c.takeId), c.ranges.map((r) => [r.firstWord, r.lastWord])]);
  const saved = async (count) => { for (let n = 0; n < 150 && posted.length < count; n += 1) await sleep(100); await sleep(700); };
  const sourceNow = () => page.evalJs('document.querySelector("#e-video").currentSrc');

  await t.test('the server joins the takes and the player plays that file', async () => {
    t.diagnostic(`first look: ${first} | preview ready after ${readyIn} ms`);
    assert.equal(takes.roll.state, 'ready');
    assert.match(await sourceNow(), /take-proxies\/roll-/);
    assert.deepEqual(model.takeIds, seed.rollTakes, 'all three takes, in upload order');
    assert.equal(await page.evalJs('document.querySelectorAll("#e-doc [data-w]").length'), model.take.words.length);
    await page.guards(1440);
    await shot(page, 'real-1440-ready');
  });

  /** Plays from where the player stands until it stops by itself. */
  async function playToTheEnd({ press = true } = {}) {
    await page.evalJs(LISTEN);
    if (press) await click(page, '#e-vplay');
    await page.wait('document.querySelector("#e-video").paused && window.__heard.bars.at(-1) > 85', 90_000);
    await sleep(500);
    await page.evalJs('window.__heard.done = true');
    return page.evalJs('window.__heard');
  }
  const forward = (bars) => bars.slice(1).forEach((bar, i) => assert.ok(bar >= bars[i] - 0.01, `the clock went back: ${bars[i]} -> ${bar}`));

  await t.test('Play goes over the borders, measured on the pictures and the sound', async () => {
    const heard = await playToTheEnd();
    t.diagnostic(`MEASURED one file: picture seams (ms) ${heard.seams.join(', ') || 'none'}; silences (ms) ${heard.silences.join(', ') || 'none'}; pauses ${heard.pauses}`);
    forward(heard.bars);
    assert.ok(heard.pauses <= 1, 'it stops once, at the end');
  });

  await page.go(`#/edit/${id}`, READY);
  await sleep(1200);

  await t.test('a word cut in the second take is saved with its own number; over a border it is one step', async () => {
    await click(page, `#e-doc [data-w="${word(1, 2)}"]`);
    await saved(1);
    assert.deepEqual(posted.at(-1).body.command, { type: 'words.cut', takeId: seed.rollTakes[1], ranges: [{ firstWord: 2, lastWord: 2 }], cut: true });
    assert.deepEqual(await cuts(), [[1, [[2, 2]]]]);
    await click(page, '#e-head [data-travel="undo"]');
    await saved(2);
    assert.deepEqual(await cuts(), []);
    const lastOfFirst = model.toTake(model.pieces[1].first - 1).word;
    // the word before the last: a word that is out already is not sent again, and the step is to change both takes
    await click(page, `#e-doc [data-w="${word(0, lastOfFirst - 1)}"]`);
    await saved(3);
    await click(page, `#e-doc [data-w="${model.pieces[1].first + 1}"]`, { shift: true });
    await saved(4);
    assert.match(posted.at(-1).path, /\/editor\/commands$/);
    assert.equal((await cuts()).length, 2, 'both takes are cut');
    await shot(page, 'real-1440-cut-over-border');
    await click(page, '#e-head [data-travel="undo"]');
    await saved(5);
    assert.equal((await cuts()).length, 1, 'one Undo takes both of the second step back');
  });

  await page.go(`#/edit/${id}`, READY);
  await sleep(1200);

  await t.test('the preview stops playing in the middle: the takes\' own files go on from there, with nothing said', async () => {
    await click(page, '#e-vplay');
    await sleep(2500);
    const bar = () => page.evalJs('parseFloat(document.querySelector("#e-pg").getAttribute("width"))');
    const before = await bar();
    await page.evalJs('document.querySelector("#e-video").dispatchEvent(new Event("error"))');
    await page.wait('!/take-proxies\\/roll-/.test(document.querySelector("#e-video")?.currentSrc ?? "roll-") && document.querySelector("#e-video").readyState >= 2', 30_000);
    await sleep(600);
    assert.doesNotMatch(await page.evalJs('document.body.innerText'), /could not be made|Try again/);
    const after = await bar();
    t.diagnostic(`MEASURED mid-play failure: bar ${before.toFixed(1)} -> ${after.toFixed(1)} of 100, source ${(await sourceNow()).split('/').pop()}`);
    assert.ok(Math.abs(after - before) < 6, `the place was lost: ${before} -> ${after}`);
    assert.equal(await page.evalJs('document.querySelector("#e-video").paused'), false, 'it goes on playing by itself');
    const heard = await playToTheEnd({ press: false });
    t.diagnostic(`MEASURED own files: picture seams (ms) ${heard.seams.join(', ') || 'none'}; silences (ms) ${heard.silences.join(', ') || 'none'}; pauses ${heard.pauses}`);
    forward(heard.bars);
    await shot(page, 'real-1440-own-files');
  });
});
