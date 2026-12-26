// The effects behind him on the Edit screen in a real browser on a throw-away server, with a made-up recording (the
// cartoon presenter of the app on a drawn wall) and made-up words: with the switch off no card; with it on the three
// cards, a word added by pressing, "You will see this in the video" while the app has no cut-out model, then the still
// with him once his outline is answered (a drawn matte of the cartoon: no model runs here); 1440 and 390 px.
// Screenshots only with ASM_SHOTS_DIR.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { locateFfmpeg, ffmpeg } from '../src/media/ffmpeg.js';
import { paths } from '../src/config.js';
import { getSettings, updateSettings } from '../src/core/settings.js';
import { openDatabase } from '../src/db/database.js';
import { createRecording, startRecordingEdit } from '../src/content/recording-start.js';
import { newId, nowIso } from '../src/core/util.js';
import { outlineOf } from '../src/media/fx-outline.js';
import { FILLED } from './editor-ai-pass-helpers.js';
import { click, count, intercept, okJson, skip as noBrowser, startKit, textOf } from './v5-ui3-browser-kit.mjs';

const skip = noBrowser || (locateFfmpeg() ? false : 'no ffmpeg');
const CARDS = `[...document.querySelectorAll('#e-fx [data-fx-lib]')].map((e) => e.dataset.fxLib)`;

/** The take: a drawn wall with a shelf and the app's own cartoon presenter. No person. */
async function drawnTake(seconds) {
  const file = path.join(paths.media, 'him-take.mp4');
  const wall = 'drawbox=x=0:y=300:w=540:h=10:color=0x8A7A58:t=fill,drawbox=x=40:y=180:w=46:h=120:color=0xC0342B:t=fill,drawbox=x=380:y=220:w=100:h=80:color=0x12688F:t=fill';
  await ffmpeg(['-f', 'lavfi', '-i', `color=c=0xEFE6D0:s=540x960:r=30:d=${seconds}`, '-i', path.resolve('public/v5/look/me.webp'),
    '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-filter_complex', `[0:v]${wall}[w];[1:v]scale=700:-2[me];[w][me]overlay=-80:H-h+14,format=yuv420p[v]`,
    '-map', '[v]', '-map', '2:a', '-t', String(seconds), '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '15', '-c:a', 'aac', file]);
  return file;
}

/** The cartoon's own transparency, where the take has it: what the cut-out model would give for this drawing. */
const drawnMatte = (out) => ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=c=black:s=540x960:r=15:d=0.2', '-i', path.resolve('public/v5/look/me.webp'),
  '-filter_complex', '[1:v]scale=700:-2,format=yuva420p,alphaextract[a];[0:v][a]overlay=-80:H-h+14,scale=256:448,format=gray', '-t', '0.2', '-c:v', 'ffv1', out]);

const prepare = async (db) => {
  const seconds = Math.ceil(FILLED.at(-1).end + 1);
  const file = await drawnTake(seconds);
  const { contentId } = createRecording(db, getSettings(db), { title: 'Seeds in the soil', language: 'hinglish' });
  const meta = { takeLook: { seconds }, transcript: { source: 'made up', method: 'asr', clock: 'file', words: FILLED.map((w) => ({ ...w })) } };
  const takeId = newId('ast');
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, 'recording.mp4', 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)",
    takeId, file, contentId, nowIso(), JSON.stringify(meta));
  startRecordingEdit(db, contentId);
  const cut = async ({ out }) => { await drawnMatte(out); return { r: {} }; };
  const outline = await outlineOf({ db, contentId, takeId, time: 1.5, cut, ready: () => true });
  return { contentId, outline };
};

const SAID = `(() => { const s = document.querySelector('.fx-say'); return s && !s.hidden && s.getClientRects().length ? s.innerText : ''; })()`;
const STILL_UP = `(() => { const c = document.querySelector('.fx-canvas'); const s = document.querySelector('.fx-say'); return Boolean(c && !c.hidden && c.dataset.drawn && s.hidden); })()`;
const INSIDE = `(() => { const s = document.querySelector('.fx-say').getBoundingClientRect(); const p = document.querySelector('#e-preview .phone').getBoundingClientRect(); return s.left >= p.left - 1 && s.right <= p.right + 1 && s.height < p.height / 3; })()`;

const setSwitch = (on) => {
  const db = openDatabase(paths.db);
  try { updateSettings(db, { production: { footageHim: on } }); } finally { db.close(); }
};

test('the effects behind him on the Edit screen', { skip, timeout: 420_000 }, async (t) => {
  const { page, seed, shot } = await startKit(t, { prepare });
  const { evalJs, wait } = page;
  const open = async (width) => {
    await page.size(width);
    await page.go(`#/edit/${seed.contentId}`, `document.querySelector('.tx .w') !== null`);
    await wait(`(() => { const v = document.querySelector('#e-video'); return v && v.readyState >= 1; })()`);
  };
  // two words of the second sentence, well after the opening title
  const chooseWords = async () => {
    const word = await evalJs(`Number([...document.querySelectorAll('.ln[data-line="1"] [data-w]')].filter((e) => !e.classList.contains('cut'))[1].dataset.w)`);
    await evalJs(`document.querySelector('.tx [data-w="${word}"]').focus()`);
    await page.key('ArrowRight', 'ArrowRight', 39, true);
    await wait(`document.querySelector('[data-sel="fx"]') !== null`);
    await click(page, '[data-sel="fx"]');
    await wait(`document.querySelector('#e-fx [data-fx-lib]') !== null`, 60_000);
  };

  await t.test('switch off: the library has no card for them', async () => {
    await open(1440);
    await chooseWords();
    const cards = await evalJs(CARDS);
    assert.ok(cards.includes('zoom'));
    assert.deepEqual(cards.filter((id) => ['wallword', 'wallpage', 'freeze'].includes(id)), []);
  });

  await t.test('switch on, 1440: a word on the wall; with no cut-out model it says the video will show it', async () => {
    setSwitch(true);
    await open(1440);
    await chooseWords();
    assert.deepEqual((await evalJs(CARDS)).filter((id) => ['wallword', 'wallpage', 'freeze'].includes(id)), ['wallword', 'wallpage', 'freeze']);
    await wait(`[...document.querySelectorAll('#e-fx img')].every((i) => i.complete && i.naturalWidth > 0)`);
    await evalJs(`document.querySelector('#e-fx [data-fx-lib="freeze"]').scrollIntoView({ block: 'center' })`);
    await shot('him-library-1440');
    await click(page, '#e-fx [data-fx-lib="wallword"]');
    await wait(`document.querySelector('.fxp [data-fx-text="word"]') !== null`, 60_000);
    assert.match(await textOf(page, '.fxp'), /Play it shows one still here/);
    assert.match(await textOf(page, '.fxp'), /Word on the wall/);
    await wait(`${SAID} === 'You will see this in the video'`, 60_000);
    assert.equal(await evalJs(INSIDE), true, 'the sentence stays inside the picture');
    const counted = await evalJs(`(() => { const o = document.querySelector('.fxp [data-fx-out="word"]').getBoundingClientRect(); const p = document.querySelector('.fxp').getBoundingClientRect(); return p.right - o.right; })()`);
    assert.ok(counted >= 8, `the letter count keeps off the panel's edge: ${counted}px`);
    await shot('him-later-1440');
  });

  for (const width of [1440, 390]) {
    await t.test(`${width}: "Play it" finds him in that picture, then the word stands behind him on one still`, async () => {
      await open(width);
      const net = await intercept(page, '*/api/fx-outline', () => 'hold');
      await click(page, '.tx .ln[data-line="1"] .fxtag');
      await wait(`${SAID} === 'Finding you in this picture'`, 60_000);
      assert.equal(net.held.length, 1, 'one picture is asked for');
      await shot(`him-finding-${width}`);
      await net.release(okJson(seed.outline));
      await wait(STILL_UP, 90_000);
      assert.equal(await evalJs(`document.querySelector('#e-video').paused`), true);
      await page.guards(width);
      await shot(`him-still-${width}`);
      await evalJs(`document.querySelector('#e-video').muted = true; document.querySelector('#e-video').play()`);
      await wait(`document.querySelector('#e-video').currentTime > 0`);
      assert.equal(await evalJs(SAID), '', 'no sentence over the playing video');
      await evalJs(`document.querySelector('#e-video').pause()`);
      await net.off();
    });
  }

  await t.test('switch off again: the added word stays listed, with why it is not in the video', async () => {
    setSwitch(false);
    await open(1440);
    await wait(`document.querySelector('.tx .ln .fxtag') !== null`);
    // by keyboard: a tag that wraps onto two lines has no middle a mouse could hit
    await evalJs(`document.querySelector('.tx .ln button.fxtag').focus()`);
    await page.key('Enter', 'Enter', 13);
    await wait(`document.querySelector('.fxp .fxp-note') !== null`, 60_000);
    assert.match(await textOf(page, '.fxp'), /switched off/);
    assert.equal(await count(page, '.fx-say:not([hidden])'), 0);
  });
});
