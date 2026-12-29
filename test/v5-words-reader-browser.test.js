// Where the sound goes and who reads the words, seen before each press that starts the hearing, in a real browser (?ui=3): "Write down its words"
// on Takes, "Add files" to a recording that is there, and "Hear it again" on Edit; and the line that says that Google's AI was not asked.
// Kaggle, Google, Telegram and a backup folder are all switched on with made-up keys: the most a page has to say. Nothing is sent: no worker runs.
// Run: node --import ./test/env.mjs --test --test-concurrency=1 test/v5-words-reader-browser.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { ffmpeg, locateFfmpeg } from '../src/media/ffmpeg.js';
import { openDatabase } from '../src/db/database.js';
import { createSecretStore } from '../src/core/secrets.js';
import { updateSettings } from '../src/core/settings.js';
import { createRecording } from '../src/content/recording-start.js';
import { keepReader } from '../src/content/words-reader.js';
import { settingsFor } from './helpers.js';
import { HERE, addFile, hearJob, offlineModel } from './heard-here-helpers.js';
import { take } from './first-edit-helpers.js';
import { TRUTH } from '../public/v5/strings/en.record.truth.js';
import { startKit, skip as noBrowser, click, sleep, textOf } from './v5-ui3-browser-kit.mjs';

const SIZES = { '1280x580': [1280, 580], '1440x900': [1440, 900], 390: [390, 844] };
const WORDS = take('t', ['Your plants die because of one small habit', 'Most people water them every single morning', 'A cheap clay pot works better than a pretty one']).words;
const LENGTH = Math.ceil(WORDS.at(-1).end + 1);
const { sound, words, change } = TRUTH.fresh;

async function prepare(db) {
  const settings = settingsFor(db, HERE);
  offlineModel();
  const film = path.join(paths.data, 'film.mp4');
  await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=c=0xB7A88F:s=540x960:r=30:d=${LENGTH}`, '-f', 'lavfi', '-i', `sine=frequency=180:sample_rate=48000:d=${LENGTH}`,
    '-vf', 'drawbox=x=0:y=720:w=540:h=240:color=0x8A6B49:t=fill,drawbox=x=184:y=540:w=172:h=184:color=0xA5553A:t=fill,drawbox=x=160:y=380:w=220:h=160:color=0x4F6B3A:t=fill',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', film], { timeoutMs: 120_000 });
  const v = { db, settings, contentId: createRecording(db, settings, { title: 'Water them once a week', language: 'en', firstEdit: 'all' }).contentId };
  const said = { 'week-1.mp4': WORDS, 'week-2.mp4': null };
  const [, quiet] = Object.keys(said).map((name) => {
    const id = addFile(v, name, { takeLook: { seconds: LENGTH } });
    fs.copyFileSync(film, path.join(paths.uploads, `${id}.mp4`));
    return id;
  });
  await hearJob(v, said, { measure: async () => ({ seconds: 0, stretches: [] }), hearAgain: async () => null });
  const keys = createSecretStore({ dir: paths.secrets, log: null });
  for (const name of ['kaggle_api_token', 'gemini_api_key']) await keys.set(name, 'made up for this test');
  updateSettings(db, { cloud: { enabled: true }, production: { timing: { method: 'whisper' } }, backup: { copyToDir: path.join(paths.data, 'copies') },
    notifications: { notifyOnReview: true, telegram: { enabled: true, chatId: '1' } } }, 'test');
  return { id: v.contentId, quiet };
}

test('what is said before his words are found', { skip: noBrowser || (!locateFfmpeg() && 'no ffmpeg'), timeout: 240_000 }, async (t) => {
  const { seed: { id, quiet }, page } = await startKit(t, { prepare });
  const flat = async (selector) => (await textOf(page, selector)).replace(/\s+/g, ' ').trim();
  /** The state at three sizes; nothing runs out sideways, and `press` stands in his window before he scrolls. */
  const look = async (name, press) => {
    for (const [size, [width, height]] of Object.entries(SIZES)) {
      await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
      await sleep(400);
      assert.equal(await page.evalJs('document.documentElement.scrollWidth > innerWidth'), false, `${name} ${size}`);
      if (press && size === '1280x580') assert.equal(await page.evalJs(`(() => { const r = document.querySelector(${JSON.stringify(press)}).getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()`), true, `${name}: ${press}`);
      if (!process.env.ASM_SHOTS_DIR) continue;
      fs.mkdirSync(process.env.ASM_SHOTS_DIR, { recursive: true });
      const image = await page.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(process.env.ASM_SHOTS_DIR, `${name}-${size}.png`), Buffer.from(image.data, 'base64'));
    }
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 580, deviceScaleFactor: 1, mobile: false });
  };
  const goes = `${sound.kaggle} ${words.google} ${change}`;

  await t.test('Takes: "Write down its words"', async () => {
    const strip = `[data-strip="${quiet}"]`;
    const press = `${strip} [data-act="hear"]`;
    await page.go(`#/takes/${id}`, `document.querySelector('${press}') !== null`);
    assert.equal(await textOf(page, press), 'Write down its words');
    assert.ok((await flat(strip)).includes(goes));
    await page.evalJs(`document.querySelector('${strip}').scrollIntoView({ block: 'center' })`);
    await look('a-takes-write-down');
  });

  await t.test('Takes: Add files', async () => {
    await page.evalJs('window.scrollTo(0, 0)');
    await click(page, '[data-act="add"]');
    await page.wait('document.querySelector("#add-sends") !== null && !document.querySelector("#add-sends").innerText.includes("could not check")');
    const said = await flat('#add-sends');
    for (const line of [words.google, TRUTH.review, TRUTH.copied]) assert.ok(said.includes(line), `${line} in ${said}`);
    await look('b-add-files', '[data-focus="choose"]');
  });

  await t.test('Edit: "Hear it again"', async () => {
    await page.go(`#/edit/${id}`, 'document.querySelector("[data-nowords]") !== null');
    assert.ok((await flat('.eband')).includes(goes));
    await look('c-edit-hear-again', '[data-nowords="again"]');
  });

  await t.test('Edit: Google\'s AI was not asked', async () => {
    const db = openDatabase(paths.db);
    try { keepReader(db, id, 'none'); } finally { db.close(); }
    await page.go('#/videos', 'document.querySelector("#view h1") !== null');
    await page.go(`#/edit/${id}`, 'document.querySelector("[data-nowords]") !== null');
    assert.match(await flat('.eband'), /This edit was made with simple rules\. .*To ask it, press "Write the words again" on each take in Your takes\./);
    await look('d-edit-not-asked');
  });
});
