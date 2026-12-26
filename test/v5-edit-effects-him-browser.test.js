// The effects behind him on the Edit screen in a real browser on a throw-away server, with a made-up recording (the
// cartoon presenter of the app on a drawn wall) and made-up words: with the switch off no card; with it on the three
// cards, a word added by pressing, one still with the sentence over it, the plain video while it plays; 1440 and 390 px.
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
import { FILLED } from './editor-ai-pass-helpers.js';
import { click, count, skip as noBrowser, startKit, textOf } from './v5-ui3-browser-kit.mjs';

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

const prepare = async (db) => {
  const seconds = Math.ceil(FILLED.at(-1).end + 1);
  const file = await drawnTake(seconds);
  const { contentId } = createRecording(db, getSettings(db), { title: 'Seeds in the soil', language: 'hinglish' });
  const meta = { takeLook: { seconds }, transcript: { source: 'made up', method: 'asr', clock: 'file', words: FILLED.map((w) => ({ ...w })) } };
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, 'recording.mp4', 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)",
    newId('ast'), file, contentId, nowIso(), JSON.stringify(meta));
  startRecordingEdit(db, contentId);
  return { contentId };
};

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

  for (const width of [1440, 390]) {
    await t.test(`switch on, ${width}: a word on the wall, one still with the sentence, the plain video while it plays`, async () => {
      setSwitch(true);
      await open(width);
      if (width === 1440) await chooseWords();
      else await click(page, '.tx .ln[data-line="1"] .fxtag');
      if (width === 1440) {
        const cards = await evalJs(CARDS);
        assert.deepEqual(cards.filter((id) => ['wallword', 'wallpage', 'freeze'].includes(id)), ['wallword', 'wallpage', 'freeze']);
        await wait(`[...document.querySelectorAll('#e-fx img')].every((i) => i.complete && i.naturalWidth > 0)`);
        await evalJs(`document.querySelector('#e-fx [data-fx-lib="freeze"]').scrollIntoView({ block: 'center' })`);
        await shot(`him-library-${width}`);
        await click(page, '#e-fx [data-fx-lib="wallword"]');
      }
      await wait(`document.querySelector('.fxp [data-fx-text="word"]') !== null`, 60_000);
      assert.match(await textOf(page, '.fxp'), /Play it shows one still here/);
      await click(page, '.fxp [data-fx-do="play"]');
      await wait(`(() => { const c = document.querySelector('.fx-canvas'); const l = document.querySelector('.fx-rough'); return Boolean(c && !c.hidden && l && !l.hidden && l.getClientRects().length); })()`, 90_000);
      assert.equal(await textOf(page, '.fx-rough'), 'Edges get cleaner in the video');
      assert.equal(await evalJs(`document.querySelector('#e-video').paused`), true);
      const fits = await evalJs(`(() => { const l = document.querySelector('.fx-rough').getBoundingClientRect(); const p = document.querySelector('#e-preview .phone').getBoundingClientRect(); return l.left >= p.left - 1 && l.right <= p.right + 1 && l.height < p.height / 3; })()`);
      assert.equal(fits, true, 'the sentence stays inside the picture');
      await page.guards(width);
      await shot(`him-still-${width}`);
      await evalJs(`document.querySelector('#e-video').muted = true; document.querySelector('#e-video').play()`);
      await wait(`document.querySelector('#e-video').currentTime > 0 && document.querySelector('.fx-canvas').hidden`);
      assert.equal(await evalJs(`document.querySelector('.fx-rough').getClientRects().length`), 0, 'no sentence over the plain video');
      await evalJs(`document.querySelector('#e-video').pause()`);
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
    assert.equal(await count(page, '.fx-rough:not([hidden])'), 0);
  });
});
