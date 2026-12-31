// The caption on the player of the Edit screen and in the finished video, held against each other as drawn pictures (v5-cap-true.test.js does it word by word, against
// what the render writes). A made-up recording with his files over the words at their three places is made into a whole video; then the Edit screen is opened on it, and at
// the first, a middle and the last word under each file the two pictures are measured. Takes minutes, and only where its pictures are kept: ASM_SHOTS_DIR.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { applyEditorDraft, commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { createRecording, startRecordingEdit } from '../src/content/recording-start.js';
import { beforeTheLooks } from './caption-looks-fixture.js';
import { joinPlannedTakes } from '../src/content/takes-job.js';
import { getSettings } from '../src/core/settings.js';
import { newId, nowIso, sha256File } from '../src/core/util.js';
import { speechGate } from '../src/edit/cut.js';
import { levelsFromPcm } from '../src/edit/levels.js';
import { ffmpeg } from '../src/media/ffmpeg.js';
import { renderContent } from '../src/media/render.js';
import { skipUnlessFfmpeg } from './insert-trace-fixture.js';
import { addFile } from './over-words-fixture.js';
import { GARDEN_TALK, gardenFiles, presenterScan, presenterTake, spokenTalk } from './over-words-media.js';
import { rectOf, skip as noBrowser, sleep, startKit } from './v5-ui3-browser-kit.mjs';

const SHOTS = process.env.ASM_SHOTS_DIR ?? '';
const skip = noBrowser || skipUnlessFfmpeg() || (process.platform !== 'win32' && 'needs the voice of Windows') || (!SHOTS && 'only where its pictures are kept (ASM_SHOTS_DIR)');
/** [sentence, first word, last word, file, place, start]: whole sentences, and one that begins inside a caption. */
const OVER = [[1, 0, 9, 'sprouts', 'full', 0], [2, 0, 9, 'packets', 'print', 0], [3, 2, 9, 'sprouts', 'above', 4]];
const NEAR = 0.01; // of the picture's height
const WIDE = 0.02; // of its width: at the end of a line the edge of his shirt can count as a letter

/**
 * The voice of Windows tells when a word begins, not when it ends: the last word of a sentence ends where its sound does. The player takes the pauses from the words, the video
 * from the sound, and a pause longer than 0.8 s is made shorter in both.
 */
function heardEnds({ words, wav }) {
  const levels = levelsFromPcm(fs.readFileSync(wav).subarray(46)); // 10 ms each
  const gate = speechGate(levels);
  return words.map((w, i) => {
    if (!words[i + 1] || !w.text.endsWith('.')) return w;
    const from = Math.round(w.start * 100);
    return { ...w, end: (from + 1 + levels.subarray(from, Math.round(words[i + 1].start * 100) - 3).findLastIndex((level) => level >= gate)) / 100 };
  });
}

async function prepare(db) {
  const dir = path.join(paths.media, 'garden');
  const talk = await spokenTalk(dir, GARDEN_TALK);
  const said = heardEnds(talk);
  const seconds = Math.ceil(talk.seconds + 0.5);
  const take = await presenterTake(path.join(dir, 'recording.mp4'), seconds, { voice: talk.wav });
  const { contentId } = createRecording(db, beforeTheLooks(getSettings(db)), { title: 'My garden on one page', language: 'hinglish' });
  const takeId = newId('ast');
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, 'recording.mp4', ?, 'user_upload', 'owned', '[]', 1, ?, ?, ?)",
    takeId, take, await sha256File(take), contentId, nowIso(), JSON.stringify({ takeLook: { seconds }, takeFace: presenterScan(seconds), transcript: { source: 'made up', method: 'asr', clock: 'file', words: said } }));
  startRecordingEdit(db, contentId);
  const files = await gardenFiles(path.join(paths.uploads, 'garden'));
  for (const [key, kind] of [['sprouts', 'stock_video'], ['packets', 'image']]) addFile(db, null, `ast_${key}`, kind, { onDisk: false, file: files[key].file, seconds: files[key].seconds, sha: await sha256File(files[key].file) });
  const firsts = said.flatMap((w, i) => (i === 0 || said[i - 1].text.endsWith('.') ? [i] : []));
  const spans = OVER.map(([sentence, from, to, key, place, start]) => ({ from: firsts[sentence] + from, to: firsts[sentence] + to, place, file: { assetId: `ast_${key}`, start, place } }));
  let { rev } = getEditorDraft(db, contentId);
  for (const { from, to, file } of spans) ({ rev } = commandEditorDraft(db, contentId, rev, { type: 'insert.set', takeId, fromWord: from, toWord: to, look: 'file', file }));
  const applied = applyEditorDraft(db, getSettings(db), contentId, rev);
  await joinPlannedTakes({ db, settings: getSettings(db), contentId, editorVersionId: applied.version.id });
  db.run("UPDATE jobs SET status = 'succeeded' WHERE status IN ('queued', 'running', 'paused')");
  const { renderId } = await renderContent({ db, secrets: null, settings: getSettings(db), contentId, force: true });
  const row = db.get('SELECT video_path, timings_json FROM renders WHERE id = ?', renderId);
  return { contentId, spans, said, video: row.video_path, inVideo: JSON.parse(row.timings_json).moveWords };
}

/**
 * The lines of the caption in a picture, each { top, bottom, left, right } as a part of its height or width: rows where many letters (white, or the yellow of the word being
 * said) have their black edge right beside them. The words of a line stand close together: a single mark further off is his picture, not a letter. The player is a little
 * higher than 9:16 and shows the middle of the picture, so both are laid on each other by their height and their middle.
 */
async function captionIn(file) {
  const [W, H] = [1080, 1920];
  const raw = `${file}.rgb`;
  await ffmpeg(['-i', file, '-vf', `scale=-2:${H},pad=${W}:${H}:(ow-iw)/2:0:gray`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', raw]);
  const px = fs.readFileSync(raw);
  fs.rmSync(raw);
  const letter = (i) => px[i] > 215 && ((px[i + 1] > 215 && px[i + 2] > 215) || (Math.abs(px[i + 1] - 205) < 30 && Math.abs(px[i + 2] - 63) < 35));
  const black = (i) => px[i] < 24 && px[i + 1] < 24 && px[i + 2] < 24;
  const rows = Array.from({ length: H }, (_, y) => {
    let [last, marks, most] = [-99, [], []]; // where the row was black before; the marks that stand together, and the most of them
    for (let x = 0; x < W; x += 1) {
      const i = (y * W + x) * 3;
      if (black(i)) { last = x; continue; }
      if (!letter(i) || x - last > 6) continue;
      if (marks.length && x - marks.at(-1) > 60) marks = [];
      marks.push(x);
      if (marks.length > most.length) most = marks;
    }
    return most;
  });
  const lines = rows.reduce((all, marks, y) => {
    if (marks.length < 6) return all;
    const open = all.at(-1);
    return open && y - open.bottom <= 8 ? [...all.slice(0, -1), { top: open.top, bottom: y, left: Math.min(open.left, marks[0]), right: Math.max(open.right, marks.at(-1)) }] : [...all, { top: y, bottom: y, left: marks[0], right: marks.at(-1) }];
  }, []);
  return lines.filter((l) => l.bottom - l.top >= 20).map((l) => ({ top: l.top / H, bottom: l.bottom / H, left: l.left / W, right: l.right / W }));
}
const middleOf = (lines) => (lines[0].top + lines.at(-1).bottom) / 2;

test('the caption on the player stands where the finished video has it, at the start, in the middle and at the end of each of his files', { skip, timeout: 1_500_000 }, async (t) => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const { page, seed } = await startKit(t, { prepare });
  await page.size(1440);
  await page.go(`#/edit/${seed.contentId}`, `document.querySelector('.tx .w') !== null`);
  await page.wait(`(() => { const v = document.querySelector('#e-video'); return v && v.readyState >= 2; })()`);
  await page.wait(`(() => { const c = document.querySelector('.ov-canvas'); return Boolean(c); })()`, 30_000);
  const found = [];
  const pairs = [];
  for (const { from, to, place } of seed.spans) {
    const edge = place === 'above' ? 1 : 0; // while a file above him comes in and goes no caption is shown
    for (const [when, word] of [['start', from + edge], ['middle', Math.round((from + to) / 2)], ['end', to - edge]]) {
      const [his, made] = [seed.said[word], seed.inVideo[word]];
      assert.equal(made.text, his.text, 'the same word');
      await page.evalJs(`document.querySelector('#e-video').currentTime = ${(his.start + his.end) / 2}`);
      await page.wait(`(() => { const v = document.querySelector('#e-video'); const c = document.querySelector('.ov-canvas'); return !v.seeking && c && !c.hidden && document.querySelector('#e-cap text') !== null; })()`, 30_000);
      await sleep(700);
      const box = await rectOf(page, '#e-cap');
      const scrolled = await page.evalJs('({ x: scrollX, y: scrollY })');
      const name = path.join(SHOTS, `${place}-${when}`);
      const shot = await page.send('Page.captureScreenshot', { format: 'png', clip: { x: box.x + scrolled.x, y: box.y + scrolled.y, width: box.w, height: box.h, scale: 1080 / box.w } });
      fs.writeFileSync(`${name}-player.png`, Buffer.from(shot.data, 'base64'));
      await ffmpeg(['-ss', String((made.start + made.end) / 2), '-i', seed.video, '-frames:v', '1', `${name}-video.png`]);
      const [player, video] = [await captionIn(`${name}-player.png`), await captionIn(`${name}-video.png`)];
      found.push({ at: `${place}, ${when} ("${his.text}")`, player, video });
      t.diagnostic(`${place}, ${when}: the player ${JSON.stringify(player.map((l) => [l.top, l.bottom, l.left, l.right].map((v) => Math.round(v * 1000) / 10)))}, the video ${JSON.stringify(video.map((l) => [l.top, l.bottom, l.left, l.right].map((v) => Math.round(v * 1000) / 10)))} (% of the picture: top, bottom, left, right)`);
      pairs.push(`${name}-player.png`, `${name}-video.png`);
    }
  }
  // The same on the whole page: in the window he works in, in a large one and on a phone.
  const whole = [];
  for (const { from, to, place } of seed.spans) {
    const his = seed.said[Math.round((from + to) / 2)];
    await page.evalJs(`document.querySelector('#e-video').currentTime = ${(his.start + his.end) / 2}`);
    for (const [width, height] of [[1280, 580], [1440, 900], [390, 844]]) {
      await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await sleep(700);
      whole.push({ at: `${place} at ${width} x ${height}`, out: await page.evalJs(`(() => {
        const p = document.querySelector('.ov-canvas').getBoundingClientRect();
        return [...document.querySelectorAll('#e-cap text')].map((l) => l.getBoundingClientRect()).filter((r) => r.width === 0 || r.left < p.left || r.right > p.right || r.top < p.top || r.bottom > p.bottom).length;
      })()`) });
      const shot = await page.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(SHOTS, `page-${place}-${width}.png`), Buffer.from(shot.data, 'base64'));
    }
  }
  const small = pairs.map((_, i) => `[${i}:v]scale=270:480,pad=${i % 2 ? 294 : 274}:484:2:2:color=0xF7F2E6[p${i}]`).join(';');
  const rowsOf = [0, 1, 2].map((r) => `${[0, 1, 2, 3, 4, 5].map((c) => `[p${r * 6 + c}]`).join('')}hstack=6[r${r}]`).join(';');
  await ffmpeg([...pairs.flatMap((f) => ['-i', f]), '-filter_complex', `${small};${rowsOf};[r0][r1][r2]vstack=3`, '-frames:v', '1', path.join(SHOTS, 'player-and-video.png')]);
  for (const { at, out } of whole) assert.equal(out, 0, `${at}: the whole caption stands in the picture`);
  for (const { at, player, video } of found) {
    assert.ok(player.length && video.length, `${at}: a caption in both`);
    assert.equal(player.length, video.length, `${at}: as many lines`);
    assert.ok(Math.abs(middleOf(player) - middleOf(video)) <= NEAR, `${at}: as high (${middleOf(player).toFixed(3)} and ${middleOf(video).toFixed(3)} of the height)`);
    player.forEach((line, i) => assert.ok(Math.abs(line.left - video[i].left) <= WIDE && Math.abs(line.right - video[i].right) <= WIDE, `${at}: the same words, as wide`));
  }
});
