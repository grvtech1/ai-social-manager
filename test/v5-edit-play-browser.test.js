// Play on Edit plays the video as it will be, in a real browser on the real server: three made-up takes with pauses, "aaa" sounds, cuts, a faster part and a point that he
// moved (the recording of editor-plan-join.test.js). Measured: the time that passes, every tone (one a word) that is heard, the word that is marked, and the page that
// follows it. Pictures for the audit: ASM_SHOTS_DIR.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { locateFfmpeg } from '../src/media/ffmpeg.js';
import { getSettings, updateSettings } from '../src/core/settings.js';
import { SHOP, editShop, recordedVideo, soundsIn, takeFile } from './real-clock-helpers.js';
import { click, skip as noBrowser, sleep, startKit, textOf } from './v5-ui3-browser-kit.mjs';

const skip = noBrowser || (locateFfmpeg() ? false : 'no ffmpeg');
const ROOM = 'color=c=0xEFE6D0:s=540x960:r=30,drawbox=x=0:y=300:w=540:h=10:color=0x8A7A58:t=fill,drawbox=x=40:y=180:w=46:h=120:color=0xC0342B:t=fill,drawbox=x=96:y=205:w=34:h=95:color=0x1F2A5C:t=fill,drawbox=x=380:y=220:w=100:h=80:color=0x12688F:t=fill,drawbox=x=170:y=470:w=200:h=490:color=0x3A5B45:t=fill,drawbox=x=205:y=350:w=130:h=150:color=0xB98A62:t=fill';

async function prepare(db) {
  updateSettings(db, { presenter: { cameraLayout: 'face' }, aiEdit: { firstEdit: 'all' } });
  const files = [];
  for (const said of SHOP) files.push(await takeFile(said, { picture: ROOM }));
  const v = recordedVideo(SHOP, { files, db, settings: getSettings(db) });
  editShop(db, v.id, Object.keys(v.said));
  return { shop: v.id, takeIds: Object.keys(v.said) };
}

/** From here on: each tone he hears { from, to } (s since Play, on the sound's own clock), each word that is marked, each jump, and where the page stands. */
const LISTEN = `(() => {
  const v = document.querySelector('#e-video');
  const log = window.__heard = { tones: [], words: [], jumps: [], hidden: [], labels: [], started: 0, stopped: 0 };
  const sound = new AudioContext();
  const tap = sound.createScriptProcessor(256, 1, 1);
  sound.createMediaElementSource(v).connect(tap);
  tap.connect(sound.destination);
  let on = null;
  tap.onaudioprocess = (e) => {
    const inside = e.inputBuffer.getChannelData(0);
    e.outputBuffer.getChannelData(0).fill(0);
    if (!log.started) return;
    const now = e.playbackTime, loud = Math.sqrt(inside.reduce((n, x) => n + x * x, 0) / inside.length) > 0.05;
    if (loud) on = { from: on?.from ?? now, to: now + inside.length / sound.sampleRate };
    else if (on && now - on.to > 0.02) { log.tones.push(on); on = null; }
  };
  let left = 0;
  v.addEventListener('seeking', () => { left = performance.now(); });
  v.addEventListener('playing', () => { if (left && log.started) log.jumps.push(Math.round(performance.now() - left)); left = 0; });
  const look = () => {
    const word = document.querySelector('.tx .w.now');
    if (!v.paused && word && log.words.at(-1)?.w !== word.dataset.w) {
      const r = word.getBoundingClientRect();
      log.words.push({ w: word.dataset.w, cut: word.classList.contains('cut'), text: word.textContent });
      const there = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); // behind the player, or out of the window: something else
      if (!word.contains(there)) log.hidden.push(word.textContent);
      log.labels.push(document.querySelector('#e-vt').textContent);
    }
    if (!log.stopped) requestAnimationFrame(look);
  };
  v.addEventListener('play', () => { sound.resume(); log.started ||= performance.now(); requestAnimationFrame(look); });
  v.addEventListener('pause', () => { if (!log.stopped) log.stopped = performance.now(); });
})()`;
const READY = 'document.querySelector("#e-video")?.readyState >= 1 && /^0:00 \\/ \\d/.test(document.querySelector("#e-vt")?.textContent ?? "")';

test('Play plays the edit: its length, each of its words once and in order, the word marked, the text in sight', { skip, timeout: 400_000 }, async (t) => {
  const { page, seed } = await startKit(t, { prepare });
  const plan = () => page.evalJs(`fetch('/api/content/${seed.shop}/editor/plan').then((r) => r.json()).then((r) => r.data)`);
  /** The window as he sees it, not the whole page. */
  const shot = async (name) => {
    const dir = process.env.ASM_SHOTS_DIR;
    if (!dir) return;
    fs.mkdirSync(dir, { recursive: true });
    const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(dir, `${name}.png`), Buffer.from(data, 'base64'));
  };
  const open = async (width, height) => {
    await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await page.go(`#/edit/${seed.shop}`, 'document.querySelector(".tx .w") !== null');
    await page.wait(READY, 120_000);
    await sleep(800);
  };

  await open(1280, 580);
  const { seconds, takes, pieces } = await plan();
  const said = takes.flatMap(({ starts, ends }) => starts.flatMap((start, i) => (start === null ? [] : [{ start, end: ends[i] }]))).sort((a, b) => a.start - b.start);
  const sounds = soundsIn(pieces, Object.fromEntries(seed.takeIds.map((id, i) => [id, SHOP[i]]))); // a tone a word, and what the video keeps of an "aaa" beside a cut

  await t.test('the length on the page is the length of the plan', async () => {
    const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
    assert.equal(await textOf(page, '#e-vt'), `0:00 / ${clock(seconds)}`);
    assert.ok((await textOf(page, '#e-first')).includes(`now ${clock(seconds)}`), 'and on the slip of the first edit');
  });

  await t.test('played from the start to the end', async () => {
    await page.evalJs(LISTEN);
    await click(page, '#e-vplay');
    await sleep(6000);
    await shot('play-1280x580');
    await page.wait('window.__heard.stopped > 0', 60_000);
    await sleep(300);
    const log = await page.evalJs('window.__heard');
    const passed = (log.stopped - log.started) / 1000;
    const waits = log.jumps.reduce((a, b) => a + b, 0) / 1000;
    t.diagnostic(`MEASURED ${passed.toFixed(2)} s passed for ${seconds} s of video in ${pieces.length} parts; ${log.jumps.length} jumps of ${log.jumps.join(', ')} ms; ${log.tones.length} tones of ${sounds.length}, ${said.length} words`);
    assert.ok(passed > seconds - 0.5, 'nothing of the video is left out');
    assert.ok(passed < seconds + waits + 1, `${passed} s for ${seconds} s and ${waits} s of jumps: nothing that is cut is played`);
    // Every sound of the video: none is swallowed, none comes twice, none is cut short.
    assert.equal(log.tones.length, sounds.length);
    log.tones.forEach((tone, i) => assert.ok(Math.abs((tone.to - tone.from) - (sounds[i].to - sounds[i].from)) < 0.09, `sound ${i}: ${(tone.to - tone.from).toFixed(3)} s heard, ${(sounds[i].to - sounds[i].from).toFixed(3)} s in the video`));
    // The words are marked as they are spoken, and the text comes along.
    assert.equal(log.words.length, said.length, log.words.map((w) => w.text).join(' '));
    assert.equal(log.words.some((w) => w.cut), false);
    assert.deepEqual(log.hidden, []);
    assert.match(log.labels.at(-1), new RegExp(`^0:1\\d / 0:${Math.floor(seconds)}$`));
  });

  await t.test('he scrolls away while it plays: the page stays there', async () => {
    await open(1280, 420); // so low that the last sentences are not in it with its top
    await click(page, '#e-vplay');
    await sleep(8500); // the last sentences: the page has gone down to them
    const came = await page.evalJs('scrollY');
    await page.evalJs('window.scrollTo({ top: 0, behavior: "instant" })');
    const words = [];
    for (let n = 0; n < 12; n += 1) { words.push(await page.evalJs(`document.querySelector('.tx .w.now')?.dataset.w`)); await sleep(150); }
    t.diagnostic(`the page went to ${came} px by itself; ${new Set(words).size} words while he was at the top`);
    assert.ok(came > 0 && new Set(words).size >= 3, 'it goes on playing');
    assert.equal(await page.evalJs('scrollY'), 0);
  });

  await t.test('after a cut: its estimate at once, then the plan', async () => {
    await open(1280, 580);
    await page.evalJs(`window.__said = []; new MutationObserver(() => { const now = document.querySelector('#e-vt')?.textContent; if (now !== window.__said.at(-1)) window.__said.push(now); }).observe(document.querySelector('.edit-page'), { subtree: true, childList: true, characterData: true })`);
    await click(page, '.tx .ln [data-w="0"]');
    await page.wait(`document.querySelector('.tx [data-w="0"]').classList.contains('cut')`);
    await shot('cut-1280x580');
    await page.wait(READY, 30_000);
    const texts = await page.evalJs('window.__said');
    t.diagnostic(`the time beside Play after a cut: ${texts.join(' | ')}`);
    assert.match(texts[0], /about 0:1\d$/);
    assert.equal(texts.at(-1), `0:00 / 0:${Math.floor((await plan()).seconds)}`);
    await shot('cut-told-1280x580');
    await click(page, '#e-undo');
    await page.wait(`!document.querySelector('.tx [data-w="0"]').classList.contains('cut')`);
  });

  await t.test('on a phone: the text comes along under the player', async () => {
    await open(390, 844);
    await page.evalJs(LISTEN);
    await click(page, '#e-vplay');
    await sleep(7000);
    await shot('play-390');
    await page.wait('window.__heard.stopped > 0', 60_000);
    const log = await page.evalJs('window.__heard');
    assert.deepEqual(log.hidden, []);
    await page.guards(390);
    await click(page, '.tx .ln [data-w="0"]');
    await page.wait(`document.querySelector('.tx [data-w="0"]').classList.contains('cut')`);
    await sleep(1200);
    await shot('cut-390');
  });
});
