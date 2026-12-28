// From his files to his first edit in a real browser (?ui=3): the steps he waits through and what the page says when nothing runs, speech nobody
// understood in the edit, a file without words, Your takes before there is an edit, and a backup without the videos. At his window (1280 x 580)
// and on a phone. The test server is the real one without a worker, on made-up recordings: a job stands in the database as a worker would leave it.
// Run: node --import ./test/env.mjs --test --test-concurrency=1 test/v5-edit-heard-browser.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { ffmpeg, locateFfmpeg } from '../src/media/ffmpeg.js';
import { openDatabase } from '../src/db/database.js';
import { addEvent, enqueue } from '../src/jobs/queue.js';
import { createRecording } from '../src/content/recording-start.js';
import { settingsFor } from './helpers.js';
import { HERE, addFile, hearJob, offlineModel } from './heard-here-helpers.js';
import { missed, take } from './first-edit-helpers.js';
import { createBackup } from '../src/ops/backup.js';
import { MIN_FREE_BYTES } from '../src/ops/prune.js';
import { startKit, skip as noBrowser, click, count, sleep, textOf } from './v5-ui3-browser-kit.mjs';

const SIZES = { window: { width: 1280, height: 580 }, phone: { width: 390, height: 844 } };
const SMALL = 'Your plants die because of one small habit';
const WATER = 'Most people water them every single morning';
const ROOTS = 'The roots cannot breathe when the soil stays wet';
const CLAY = 'A cheap clay pot works better than a pretty one';
const HOLED = take('t', [SMALL, missed(14), WATER, ROOTS, CLAY]).words;
const HOLES = HOLED.filter((w) => w.unheard).map((w) => ({ from: w.start, to: w.end }));
const WHOLE = take('t', [SMALL, WATER, ROOTS, CLAY]).words;
const POT = { 'pot.mp4': HOLED.filter((w) => !w.unheard) };
const LENGTH = Math.ceil(HOLED.at(-1).end + 1);

/** A made-up film: a wall, a ledge, a pot and a light that moves, with a soft tone. */
const film = (file) => ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=c=0xB7A88F:s=540x960:r=30:d=${LENGTH}`, '-f', 'lavfi', '-i', `sine=frequency=180:sample_rate=48000:d=${LENGTH}`,
  '-vf', "drawbox=x=0:y=720:w=540:h=240:color=0x8A6B49:t=fill,drawbox=x=184:y=540:w=172:h=184:color=0xA5553A:t=fill,drawbox=x=256:y=380:w=26:h=160:color=0x4F6B3A:t=fill,drawbox=x=160:y=360:w=110:h=56:color=0x5F7F45:t=fill,drawbox=x='mod(t*60,470)':y=80:w=64:h=64:color=0xF2D65C:t=fill",
  '-af', 'volume=0.05', '-c:v', 'libx264', '-preset', 'veryfast', '-g', '15', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-t', String(LENGTH), '-movflags', '+faststart', file]);

async function prepare(db) {
  const settings = settingsFor(db, HERE);
  offlineModel();
  const video = (title) => ({ db, settings, contentId: createRecording(db, settings, { title, language: 'en', firstEdit: 'all' }).contentId });
  const made = path.join(paths.data, 'film.mp4');
  await film(made);
  /** A video of his files, heard by a stand-in: { name: words, or null when nothing is understood }; `holes`: where the measure finds him speaking without words. */
  const heard = async (title, files, holes = []) => {
    const v = video(title);
    for (const name of Object.keys(files)) fs.copyFileSync(made, path.join(paths.uploads, `${addFile(v, name, { takeLook: { seconds: LENGTH } })}.mp4`));
    await hearJob(v, files, { measure: async () => ({ seconds: holes.reduce((sum, h) => sum + h.to - h.from, 0), stretches: holes }), hearAgain: async () => null });
    return v.contentId;
  };
  const wait = video('Save your balcony plants');
  const [big] = [60.4, 83, 69.6].map((seconds, i) => addFile(wait, `plants-${i + 1}.mp4`, { takeLook: { seconds } }));
  fs.writeFileSync(path.join(paths.uploads, `${big}.mp4`), '');
  fs.truncateSync(path.join(paths.uploads, `${big}.mp4`), 50e6);
  const first = video('Where the light is best');
  const light = addFile(first, 'light.mp4', { takeLook: { seconds: LENGTH }, transcript: { source: 'faster-whisper-cpu-int8', method: 'asr', clock: 'file', words: WHOLE } });
  fs.copyFileSync(made, path.join(paths.uploads, `${light}.mp4`));
  const ids = {
    wait: wait.contentId,
    first: first.contentId,
    window: await heard('The pot that saves your plants', POT, HOLES),
    phone: await heard('The pot that saves your plants, again', POT, HOLES),
    some: await heard('Water them once a week', { 'week-1.mp4': WHOLE, 'week-2.mp4': null }),
  };
  // Room for the database and the small files, not for the videos.
  const { note } = await createBackup(db, { statfs: () => ({ bavail: MIN_FREE_BYTES + 20e6, bsize: 1 }) });
  const backup = enqueue(db, { type: 'ops.backup' });
  db.run("UPDATE jobs SET status = 'succeeded', finished_at = updated_at, result_json = ? WHERE id = ?", JSON.stringify({ note }), backup.id);
  return { ...ids, note };
}

/** The job that finds this video's words, as a worker would have left it: `after` seconds until it starts, the `step` it is at, the `error` it ended with. */
function job(contentId, { status = 'queued', after = 0, step = null, error = null }) {
  const db = openDatabase(paths.db);
  try {
    db.run("DELETE FROM job_events WHERE job_id IN (SELECT id FROM jobs WHERE json_extract(payload_json, '$.contentId') = ?)", contentId);
    db.run("DELETE FROM jobs WHERE json_extract(payload_json, '$.contentId') = ?", contentId);
    const { id } = enqueue(db, { type: 'takes.transcribe', payload: { contentId, chain: true }, runAfter: new Date(Date.now() + after * 1000).toISOString() });
    db.run('UPDATE jobs SET status = ?, last_error = ? WHERE id = ?', status, error, id);
    if (step) addEvent(db, id, 'info', 'a step', { progress: step });
  } finally { db.close(); }
}

const AT = { step: 'hear', where: 'here', file: 2, files: 3, sound: 83, ahead: 69.6, speed: 1.7 };
const CLOSE = 'You can close this page. Home says when it is ready.';
/** [picture, the job, what the page says, the one button it has] */
const WAITS = [
  ['1-starts-later', { after: 110 }, 'Finding your words starts in about 2 minutes', '[data-start]'],
  ['2-finding', { status: 'running', step: AT }, 'Finding your words on this laptop: file 2 of 3, about 5 min left', null],
  ['3-longer', { status: 'running', step: { ...AT, sound: 0 } }, 'Finding your words on this laptop: file 2 of 3, a little longer than usual', null],
  ['4-kaggle', { status: 'running', step: { step: 'hear', where: 'kaggle', files: 3 } }, 'Finding your words on Kaggle', null],
  ['5-ask', { status: 'running', step: { step: 'ask' } }, 'The free AI is still reading your words. It can take 2 minutes, then your first edit is made', null],
  ['5-edit', { status: 'running', step: { step: 'edit' } }, 'Making your first edit', null],
  ['6-stopped', { status: 'failed', error: 'The disk is full' }, 'Finding your words did not finish: The disk is full.', '[data-find]'],
];

test('from his files to his first edit', { skip: noBrowser || (!locateFfmpeg() && 'no ffmpeg'), timeout: 420_000 }, async (t) => {
  const { seed, page } = await startKit(t, { prepare });
  const js = page.evalJs;
  const flat = async (selector) => (await textOf(page, selector)).replace(/\s+/g, ' ').trim();
  const blackOnes = () => js('[...document.querySelectorAll(".btn.k")].filter((b) => { const r = b.getBoundingClientRect(); return r.height && r.top < innerHeight && r.bottom > 0; }).map((b) => b.textContent.trim())');
  const small = (where) => js(`[...document.querySelectorAll(${JSON.stringify(where)})].filter((b) => { const r = b.getBoundingClientRect(); return r.height && r.height < 44; }).map((b) => b.outerHTML.slice(0, 120))`);
  const shot = async (name) => {
    const dir = process.env.ASM_SHOTS_DIR;
    if (!dir) return;
    fs.mkdirSync(dir, { recursive: true });
    await sleep(400); // after a jump the page is painted in parts
    const image = await page.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(dir, `${name}.png`), Buffer.from(image.data, 'base64'));
  };

  for (const [size, { width, height }] of Object.entries(SIZES)) {
    const phone = width < 600;
    const see = async (name, buttons, black = 1) => {
      await shot(`${size}-${name}`);
      assert.ok((await blackOnes()).length <= black, `${name}: ${JSON.stringify(await blackOnes())}`);
      if (phone) assert.deepEqual(await small(buttons), [], `${name}: a finger needs 44 px`);
      await page.guards(width);
    };
    await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: phone });

    await t.test(`${size}: each step of the wait, and what the page says when it stopped`, async () => {
      for (const [name, now, says, button] of WAITS) {
        job(seed.wait, now);
        await page.go(`#/edit/${seed.wait}`, 'document.querySelector("#e-state .es-steps")');
        const text = await flat('#e-state');
        assert.ok(text.includes('Saved 3 files, 3:33 long') && text.includes(says), `${name}: ${text}`);
        assert.equal(text.includes(CLOSE), now.status !== 'failed', name);
        for (const one of ['[data-start]', '[data-find]', '[data-make]']) assert.equal(await count(page, `#e-state ${one}`), one === button ? 1 : 0, `${name} ${one}`);
        await see(`wait-${name}`, '#e-state .btn');
      }
    });

    await t.test(`${size}: his words are there and no edit is: Edit makes it, and Your takes sends him there`, async () => {
      job(seed.first, { status: 'succeeded' });
      await page.go(`#/takes/${seed.first}`, 'document.body.innerText.includes("Your first edit comes first.")');
      assert.doesNotMatch(await flat('#view'), /Choose the takes|Put them into the video|sentences/i);
      await see('takes-first', '#view .btn');
      await page.go(`#/edit/${seed.first}`, 'document.querySelector("#e-state [data-make]")');
      assert.match(await flat('#e-state'), /Your words are found Your first edit is not made yet\./);
      await see('first-1-not-made', '#e-state .btn');
      await click(page, '#e-state [data-make]');
      await page.wait('document.querySelector("#e-state").textContent.includes("Your first edit starts when the app is free")');
      assert.equal(await count(page, '#e-state [data-make]'), 0);
      await see('first-2-asked', '#e-state .btn');
    });

    await t.test(`${size}: speech nobody understood is a line he can hear, keep and type`, async () => {
      const miss = (js) => `(() => { const e = document.querySelector('.tx .ln.miss'); return Boolean(e && (${js})); })()`;
      const bring = (selector) => js(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'center' })`);
      await page.go(`#/edit/${seed[size]}`, 'document.querySelector("#e-first .fe-slip") && document.querySelector("#e-video")?.readyState >= 1');
      assert.match(await flat('#e-first'), /1 part was not understood\. It is not in your video yet\./);
      await see('edit-1-asked', '#e-first button');
      await bring('.tx .ln.miss');
      assert.match(await flat('.tx .ln.miss'), /14 s here were not understood\. not in your video yet Listen Keep Cut/);
      await see('edit-2-line', '.tx .ln.miss .btn');
      await click(page, '.tx .ln.miss [data-first^="keep1:"]');
      await page.wait(miss('!e.classList.contains("dropped") && e.querySelector("[data-capline]")'));
      assert.match(await flat('.tx .ln.miss'), /Listen Cut Type what you said$/);
      await see('edit-3-kept', '.tx .ln.miss .btn');
      const reach = await js(`(() => { const slip = document.querySelector('.tx .ln.miss [data-capline]'); slip.scrollIntoView({ block: 'center' }); const r = slip.getBoundingClientRect(); return [-21, 0, 21].map((y) => document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2 + y)?.closest('[data-capline]') === slip); })()`);
      if (phone) assert.deepEqual(reach, [true, true, true], 'a finger that comes near it presses it');
      await click(page, '.tx .ln.miss [data-capline]');
      await page.wait('document.activeElement?.id === "e-cap-text"');
      await page.send('Input.insertText', { text: 'I tested this on twelve plants' });
      await see('edit-4-typing', '#e-cap-save', 2); // its Save, as for every sentence, beside Next
      await click(page, '#e-cap-save');
      await page.wait(miss('e.textContent.includes("I tested this on twelve plants")'));
      await bring('.tx .ln.miss');
      await see('edit-5-typed', '.tx .ln.miss .btn');
      await click(page, '.tx .ln.miss [data-first^="cut1:"]');
      await page.wait(`!${miss('!e.classList.contains("dropped")')}`);
      await sleep(400);
      await see('edit-6-out', '.tx .ln.miss .btn');
    });

    await t.test(`${size}: a file without words is named, with the reason and two ways on`, async () => {
      await page.go(`#/edit/${seed.some}`, 'document.querySelector("[data-nowords]") && document.querySelector("#e-first")');
      assert.match(await flat('.eband'), /1 of 2 files has no words, so it is not in your edit: week-2\.mp4\. .+ Hear it again Leave it out/);
      await see('nowords', '[data-nowords]');
    });

    await t.test(`${size}: a backup saved without the videos says so, and how he keeps them too`, async () => {
      await page.go('#/settings/operations?field=backups', 'document.querySelector("#ops-card-backups")?.innerText.includes("Saved without your videos")');
      await js('document.querySelector("#ops-card-backups").scrollIntoView({ block: "start" })');
      assert.match(seed.note, /^Saved without your videos: [0-9.]+ GB free, [0-9.]+ GB needed[.]$/);
      assert.ok((await flat('#ops-card-backups')).includes(`${seed.note} Make room on this laptop, then press Save one now to keep them too.`));
      await see('backup', '#ops-card-backups .btn');
    });
  }
});
