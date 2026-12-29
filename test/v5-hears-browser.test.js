// A file of his without words, in a real browser with the app's own server: Home and Check name it, and while it is heard again both say so and the finished
// video waits. First in the owner's window (1280 x 580), then 1440 x 900 and a phone. Every recording is made up and drawn here. Pictures only with ASM_SHOTS_DIR.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { currentVersion } from '../src/content/store.js';
import { newId, nowIso } from '../src/core/util.js';
import { openDatabase } from '../src/db/database.js';
import { enqueue } from '../src/jobs/queue.js';
import { locateFfmpeg } from '../src/media/ffmpeg.js';
import { skip as noBrowser, sleep, startKit, textOf } from './v5-ui3-browser-kit.mjs';
import { recorded } from './v5-making-browser-data.mjs';

process.env.ASM_NO_WORKER = '1'; // the server inherits it: nothing is heard here

const skip = noBrowser || (locateFfmpeg() ? false : 'no ffmpeg');
const SHOTS = process.env.ASM_SHOTS_DIR ?? '';
const [HIS, TALL, PHONE] = [[1280, 580], [1440, 900], [390, 844]];

async function prepare(db) {
  const id = await recorded(db, 'How I plan my whole week on one page');
  const file = newId('ast');
  db.run(`INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json)
    SELECT ?, kind, path, 'second-part.mp4', 'y', origin, usage_rights, platforms_allowed_json, voice_consent, content_id, ?, ? FROM assets WHERE content_id = ?`, file, nowIso(), JSON.stringify({ takeLook: { seconds: 40 }, notHeard: { why: 'late' } }), id);
  db.run("UPDATE content_items SET state = 'cancelled' WHERE id <> ?", id); // only this one is on Home
  return { id, file };
}

test('a file that is not in the edit, and the wait while it is heard again', { skip, timeout: 600_000 }, async (t) => {
  const { page, seed } = await startKit(t, { prepare });
  const { evalJs } = page;
  const db = openDatabase(paths.db);
  t.after(() => db.close());
  const sized = ([width, height]) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  const look = async (name) => {
    for (const size of [TALL, PHONE, HIS]) {
      await sized(size);
      await evalJs('scrollTo(0, 0)');
      await sleep(300);
      if (SHOTS) {
        fs.mkdirSync(SHOTS, { recursive: true });
        const image = await page.send('Page.captureScreenshot', { format: 'jpeg', quality: 88 });
        fs.writeFileSync(path.join(SHOTS, `${name}-${size.join('x')}.jpg`), Buffer.from(image.data, 'base64'));
      }
      await page.guards(size[0]);
    }
  };
  const missing = '1 of your 2 files has no words yet, so it is not in the edit.';

  await t.test('Home and Check name the file', async () => {
    await sized(HIS);
    await page.go('#/home', "document.querySelector('#now-h') !== null");
    assert.ok((await textOf(page, '.hnow')).includes(missing));
    await look('1-home-missing');
    await page.go(`#/review/${seed.id}`, "document.querySelector('.mv-sheet') !== null");
    assert.ok((await textOf(page, '.mv-sheet')).includes(`${missing} It is called second-part.mp4.`));
    assert.ok(await evalJs("document.querySelector('[data-mv-do=go]') !== null"));
    await look('2-check-missing');
  });

  await t.test('heard again: both say it with the minutes, and there is no button that makes the video', async () => {
    const job = enqueue(db, { type: 'takes.transcribe', payload: { contentId: seed.id, again: [seed.file] }, idempotencyKey: 'hears', maxAttempts: 1 });
    db.run("UPDATE jobs SET status = 'running', started_at = ?, lease_expires_at = ? WHERE id = ?", nowIso(), new Date(Date.now() + 3_600_000).toISOString(), job.id);
    db.run("INSERT INTO job_events (job_id, at, level, message, data_json) VALUES (?, ?, 'info', 'hears', ?)", job.id, nowIso(), JSON.stringify({ progress: { step: 'hear', where: 'here', file: 1, files: 1, sound: 100, ahead: 0, speed: 1.7 } }));
    const line = 'The app is listening to second-part.mp4 again. Your edit gets it when that is done, about 3 min.';
    await page.go('#/home', "document.querySelector('#now-h') !== null");
    await page.send('Page.reload', {});
    await page.wait("/listening/.test(document.querySelector('.hnow')?.innerText ?? '')");
    assert.ok((await textOf(page, '.hnow')).includes(line));
    await look('3-home-hears');
    await page.go(`#/review/${seed.id}`, "document.querySelector('.mv-sheet') !== null");
    assert.ok((await textOf(page, '.mv-sheet')).includes(line));
    assert.equal(await evalJs("document.querySelector('[data-mv-do=go]')"), null);
    await look('4-check-hears');
    await page.go(`#/edit/${seed.id}`, "/finding the words/.test(document.querySelector('.eband')?.innerText ?? '')");
    assert.match(await textOf(page, '.eband'), /finding the words in second-part\.mp4 now, about 3 min left/);
    await look('5-edit-hears');
  });

  await t.test('beside his own edit: Home says what runs, and not that nothing needs him', async () => {
    commandEditorDraft(db, seed.id, getEditorDraft(db, seed.id).rev, { type: 'music.set', volumeDb: -14 });
    db.run("UPDATE content_versions SET created_by = 'owner' WHERE id = ?", currentVersion(db, seed.id).id);
    await page.go('#/home', "document.querySelector('#now-h') !== null");
    await page.send('Page.reload', {});
    await page.wait("/Your own edit stays as it is/.test(document.querySelector('.hnow')?.innerText ?? '')");
    assert.match(await textOf(page, '#now-h'), /^Writing down what you say/);
    await look('6-home-hears-beside');
  });
});
