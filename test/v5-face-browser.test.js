// A take in which nobody has measured his face, on the Edit screen: he stays where he filmed himself, the page says that the app looks for his face first,
// and a stamp or a print can be used as soon as it has. Made-up recording, a real browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { locateFfmpeg } from '../src/media/ffmpeg.js';
import { paths } from '../src/config.js';
import { getSettings } from '../src/core/settings.js';
import { openDatabase } from '../src/db/database.js';
import { newId, nowIso } from '../src/core/util.js';
import { commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { FACE_WHY } from '../src/content/his-face.js';
import { createRecording, startRecordingEdit } from '../src/content/recording-start.js';
import { wordsOf } from './editor-ai-pass-helpers.js';
import { addFile } from './over-words-fixture.js';
import { GARDEN_TALK, gardenFiles, presenterScan, presenterTake } from './over-words-media.js';
import { click, count, skip as noBrowser, sleep, startKit } from './v5-ui3-browser-kit.mjs';

const WORDS = wordsOf(GARDEN_TALK);
const SECONDS = Math.ceil(WORDS.at(-1).end + 1);
const SHOTS = process.env.ASM_SHOTS_DIR ?? '';
const skip = noBrowser || (!locateFfmpeg().ffmpeg && 'FFmpeg not installed');

async function prepare(db) {
  const take = await presenterTake(path.join(paths.media, 'garden-talk.mp4'), SECONDS);
  const { contentId } = createRecording(db, getSettings(db), { title: 'My garden on one page', language: 'hinglish' });
  const takeId = newId('ast');
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, 'recording.mp4', 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)",
    takeId, take, contentId, nowIso(), JSON.stringify({ takeLook: { seconds: SECONDS }, transcript: { source: 'made up', method: 'asr', clock: 'file', words: WORDS.map((w) => ({ ...w })) } }));
  startRecordingEdit(db, contentId);
  const { packets } = await gardenFiles(path.join(paths.uploads, 'garden'));
  addFile(db, null, 'ast_packets', 'image', { onDisk: false, file: packets.file, name: 'seed packets.png' });
  // a print from before the app said this
  const { rev } = getEditorDraft(db, contentId);
  commandEditorDraft(db, contentId, rev, { type: 'insert.set', takeId, fromWord: 6, toWord: 13, look: 'file', file: { assetId: 'ast_packets', start: 0, place: 'print' } });
  const at = nowIso();
  db.run("INSERT INTO jobs (id, type, payload_json, status, run_after, created_at, updated_at) VALUES ('job_face', 'takes.face', ?, 'paused', ?, ?, ?)", JSON.stringify({ contentId }), at, at, at);
  return { contentId, takeId };
}

test('a face that nobody has measured, on the Edit screen', { skip, timeout: 400_000 }, async (t) => {
  const { page, seed } = await startKit(t, { prepare });
  const { evalJs, wait } = page;
  const seen = async (name) => {
    if (!SHOTS) return;
    await sleep(400);
    fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  };
  const open = async (width) => {
    await page.size(width);
    await page.go(`#/edit/${seed.contentId}`, `document.querySelector('.tx .w') !== null`);
    await wait(`(() => { const v = document.querySelector('#e-video'); return v && v.readyState >= 1; })()`);
  };
  const panel = `document.querySelector('.ovp')?.textContent ?? ''`;
  const openFile = async () => {
    await click(page, '.tx .tag.lk-file');
    await wait(`document.querySelector('.ovp [data-ov-do="off"]') !== null && document.querySelector('.ov-canvas')?.hidden === false`, 30_000);
  };

  for (const width of [1280, 1440, 390]) {
    await t.test(`${width}: the panel says that the app looks for his face first; the print stands above him, and he has not moved`, async () => {
      await open(width);
      await openFile();
      await wait(`(${panel}).includes(${JSON.stringify(FACE_WHY.looking)}) && (${panel}).includes('Your video shows this one above you instead.')`);
      assert.equal(await evalJs(`parseFloat(getComputedStyle(document.querySelector('#e-preview .phone')).getPropertyValue('--his-down')) || 0`), 0);
      await page.guards(width);
      await seen(`looking-${width}`);
    });
  }

  await t.test('a stamp says the same where he chooses it, and cannot be pressed', async () => {
    await open(1440);
    const word = await evalJs(`Number([...document.querySelectorAll('.ln[data-line] [data-w]')].at(-6).dataset.w)`);
    await evalJs(`document.querySelector('.tx [data-w="${word}"]').focus()`);
    await page.key('ArrowRight', 'ArrowRight', 39, true);
    await click(page, '[data-sel="fx"]');
    await wait(`document.querySelector('.fxp [data-fx-lib="stamp"]') !== null`, 60_000);
    assert.equal(await evalJs(`document.querySelector('.fxp [data-fx-lib="stamp"]').getAttribute('aria-disabled')`), 'true');
    assert.ok((await evalJs(`document.querySelector('#fxr-stamp')?.textContent ?? document.querySelector('.fxp').textContent`)).includes(FACE_WHY.looking));
    await evalJs(`document.querySelector('.fxp [data-fx-lib="stamp"]').scrollIntoView({ block: 'center' })`);
    await seen('stamp-looking-1440');
  });

  await t.test('when the app has looked, the open page knows it by itself: the print stands beside his head', async () => {
    await open(1440);
    await openFile();
    await wait(`(${panel}).includes(${JSON.stringify(FACE_WHY.looking)})`);
    const db = openDatabase(paths.db);
    try {
      db.run("UPDATE assets SET meta_json = json_set(meta_json, '$.takeFace', json(?)) WHERE id = ?", JSON.stringify(presenterScan(SECONDS)), seed.takeId);
      db.run("UPDATE jobs SET status = 'succeeded' WHERE id = 'job_face'");
    } finally { db.close(); }
    await wait(`!(${panel}).includes('looking for your face') && !(${panel}).includes('above you instead')`, 30_000);
    assert.equal(await count(page, '.ovp [data-ov-place]'), 3);
    await seen('measured-1440');
  });

  await t.test('when it finds nobody, it says so once, with the way out', async () => {
    const db = openDatabase(paths.db);
    try {
      db.run("UPDATE assets SET meta_json = json_set(meta_json, '$.takeFace', json('{\"fps\":2,\"rows\":[]}')) WHERE id = ?", seed.takeId);
    } finally { db.close(); }
    await open(1280);
    await openFile();
    await wait(`(${panel}).split(${JSON.stringify(FACE_WHY.not_found)}).length === 2`);
    await seen('not-found-1280');
  });
});
