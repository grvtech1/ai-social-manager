// What he sees in the player is what is made: his head and the caption on the Edit screen and in the finished video at the same second, the head measured as drawn pictures. Two made-up takes
// (room-fixture.js) are made into whole videos: one where he sits as he filmed himself, and one with his head high in the picture and a print over some of his words, for
// which he comes down with his own wall above him. Takes minutes, and only where its pictures are kept: ASM_SHOTS_DIR.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { applyEditorDraft, commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { createRecording, startRecordingEdit } from '../src/content/recording-start.js';
import { beforeTheLooks } from './caption-looks-fixture.js';
import { joinPlannedTakes } from '../src/content/takes-job.js';
import { getSettings, updateSettings } from '../src/core/settings.js';
import { newId, nowIso, sha256File } from '../src/core/util.js';
import { ffmpeg } from '../src/media/ffmpeg.js';
import { renderContent } from '../src/media/render.js';
import { layoutFrame, svgToPng } from '../src/media/slides.js';
import { skipUnlessFfmpeg } from './insert-trace-fixture.js';
import { evenLines } from '../public/v5/features/edit/cap.breaks.js';
import { captionLimits } from '../src/media/captions.js';
import { addFile } from './over-words-fixture.js';
import { GARDEN_TALK, gardenFiles, spokenTalk } from './over-words-media.js';
import { roomSvg, scanOf } from './room-fixture.js';
import { rectOf, skip as noBrowser, sleep, startKit } from './v5-ui3-browser-kit.mjs';

const SHOTS = process.env.ASM_SHOTS_DIR ?? '';
const skip = noBrowser || skipUnlessFfmpeg() || (process.platform !== 'win32' && 'needs the voice of Windows') || (!SHOTS && 'only where its pictures are kept (ASM_SHOTS_DIR)');
const [W, H] = [1080, 1920];
const NEAR = 4; // px of the finished video
const PEOPLE = [{ name: 'as-filmed', hair: 520, face: 768, print: false }, { name: 'print-over-a-high-head', hair: 330, face: 578, print: true }];
const PRINT = 2; // the sentence that has the print

async function recorded(db, talk, print, { name, hair, face, print: printed }) {
  const dir = path.join(paths.media, name);
  fs.mkdirSync(dir, { recursive: true });
  const seconds = Math.ceil(talk.seconds + 0.5);
  const [room, take] = [path.join(dir, 'room.png'), path.join(dir, 'recording.mp4')];
  fs.writeFileSync(room, svgToPng(roomSvg({ hair, face })));
  await ffmpeg(['-loop', '1', '-framerate', '30', '-t', String(seconds), '-i', room, '-i', talk.wav, '-vf', 'scale=out_color_matrix=bt709:out_range=tv,noise=alls=5:allf=t,format=yuv420p', '-af', 'apad',
    '-t', String(seconds), '-c:v', 'libx264', '-preset', 'veryfast', '-g', '15', '-colorspace', 'bt709', '-c:a', 'aac', take]);
  const { contentId } = createRecording(db, beforeTheLooks(getSettings(db)), { title: 'My garden on one page', language: 'hinglish' });
  const takeId = newId('ast');
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, 'recording.mp4', ?, 'user_upload', 'owned', '[]', 1, ?, ?, ?)",
    takeId, take, await sha256File(take), contentId, nowIso(), JSON.stringify({ takeLook: { seconds }, takeFace: scanOf({ hair, face, seconds }), transcript: { source: 'made up', method: 'asr', clock: 'file', words: talk.words } }));
  startRecordingEdit(db, contentId);
  const firsts = talk.words.flatMap((w, i) => (i === 0 || talk.words[i - 1].text.endsWith('.') ? [i] : []));
  let { rev } = getEditorDraft(db, contentId);
  if (printed) ({ rev } = commandEditorDraft(db, contentId, rev, { type: 'insert.set', takeId, fromWord: firsts[PRINT], toWord: firsts[PRINT + 1] - 1, look: 'file', file: { assetId: print, start: 0, place: 'print' } }));
  const applied = applyEditorDraft(db, getSettings(db), contentId, rev);
  await joinPlannedTakes({ db, settings: getSettings(db), contentId, editorVersionId: applied.version.id });
  db.run("UPDATE jobs SET status = 'succeeded' WHERE status IN ('queued', 'running', 'paused')");
  let cues = [];
  const { renderId } = await renderContent({ db, secrets: null, settings: getSettings(db), contentId, force: true, footageSeams: { onCues: (made) => { cues = made; } } });
  const row = db.get('SELECT video_path, timings_json FROM renders WHERE id = ?', renderId);
  const timings = JSON.parse(row.timings_json);
  return { name, hair, contentId, cues: cues.map(({ start, end, text }) => ({ start, end, lines: captionOnLines(text, getSettings(db)) })), video: row.video_path, inVideo: timings.moveWords, down: timings.presenter.pushedDownPx, moments: [[`start`, 2], ['print', firsts[PRINT] + 5], ['end', firsts.at(-1) + 5]] };
}

/** The words of a caption on the lines the finished video has them on (src/media/captions.js buildAss). */
const captionOnLines = (text, settings) => evenLines(text.split(' ').map((word) => ({ text: word })), captionLimits(settings, layoutFrame(settings))).map((line) => line.map((w) => w.text).join(' '));
/** The lines of the caption on the player: each one is drawn twice, its edge first. */
const LINES_ON_PLAYER = `[...document.querySelectorAll('#e-cap text:not([stroke-width])')].map((t) => t.textContent)`;

async function prepare(db) {
  updateSettings(db, { presenter: { jumpZoom: false } }); // the plain player shows no punch-in
  const talk = await spokenTalk(path.join(paths.media, 'talk'), GARDEN_TALK);
  const { packets } = await gardenFiles(path.join(paths.uploads, 'garden'));
  addFile(db, null, 'ast_packets', 'image', { onDisk: false, file: packets.file, sha: await sha256File(packets.file) });
  const people = [];
  for (const person of PEOPLE) people.push(await recorded(db, talk, 'ast_packets', person));
  return { people, said: talk.words };
}

/** The pixels of a picture at the height of the video. The player is a little taller than 9:16 and shows the middle, so both are laid on each other by their height and their middle. */
async function pixels(file) {
  const raw = `${file}.rgb`;
  await ffmpeg(['-i', file, '-vf', `scale=-2:${H},pad=${W}:${H}:(ow-iw)/2:0:gray`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', raw]);
  const px = fs.readFileSync(raw);
  fs.rmSync(raw);
  return px;
}
/** The rows of the red head: { top, bottom }. */
function headRows(px) {
  const red = (x, y) => { const i = (y * W + x) * 3; return px[i] > 150 && px[i + 1] < 90 && px[i + 2] < 90; };
  const rows = Array.from({ length: H }, (_, y) => y).filter((y) => { let n = 0; for (let x = 480; x < 600; x += 4) n += red(x, y); return n > 20; });
  return { top: rows[0], bottom: rows.at(-1) };
}
/** How bright the wall is at the left edge of the picture, over the rows `from` to `to`. */
function brightness(px, from, to) {
  let sum = 0;
  for (let y = from; y < to; y += 1) for (let x = 90; x < 130; x += 1) { const i = (y * W + x) * 3; sum += px[i] + px[i + 1] + px[i + 2]; }
  return sum / (to - from) / 40 / 3;
}

test('his head is where the finished video has it, with nothing above him and when he comes down for a print; the wall above him is the same', { skip, timeout: 1_500_000 }, async (t) => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const { page, seed } = await startKit(t, { prepare });
  await page.size(1440);
  const found = [];
  const pairs = [];
  for (const { name, contentId, cues, video, inVideo, down, moments } of seed.people) {
    await page.go(`#/edit/${contentId}`, `document.querySelector('.tx .w') !== null`);
    await page.wait(`(() => { const v = document.querySelector('#e-video'); return v && v.readyState >= 2; })()`);
    await page.wait(`!document.querySelector('#e-pmeta .len').textContent.includes('about')`, 30_000); // the join's own plan is the clock
    for (const [when, word] of moments) {
      const [his, made] = [seed.said[word], inVideo[word]];
      assert.equal(made.text, his.text, 'the same word');
      await page.evalJs(`document.querySelector('#e-video').currentTime = ${(his.start + his.end) / 2}`);
      await page.wait(`!document.querySelector('#e-video').seeking`, 30_000);
      await sleep(700);
      const box = await rectOf(page, '#e-cap');
      const scrolled = await page.evalJs('({ x: scrollX, y: scrollY })');
      const file = path.join(SHOTS, `${name}-${when}`);
      const shot = await page.send('Page.captureScreenshot', { format: 'png', clip: { x: box.x + scrolled.x, y: box.y + scrolled.y, width: box.w, height: box.h, scale: W / box.w } });
      fs.writeFileSync(`${file}-player.png`, Buffer.from(shot.data, 'base64'));
      await ffmpeg(['-ss', String((made.start + made.end) / 2), '-i', video, '-frames:v', '1', `${file}-video.png`]);
      const [player, finished] = [await pixels(`${file}-player.png`), await pixels(`${file}-video.png`)];
      const wall = down > 40 ? [player, finished].map((px) => brightness(px, 8, down - 8)) : [0, 0];
      const second = (made.start + made.end) / 2;
      found.push({ at: `${name}, ${when}`, captions: [await page.evalJs(LINES_ON_PLAYER), cues.find((c) => second >= c.start && second < c.end)?.lines], down, player: headRows(player), video: headRows(finished), wall });
      t.diagnostic(`${name}, ${when}: down ${down} px; head in the player ${JSON.stringify(headRows(player))}, in the video ${JSON.stringify(headRows(finished))}; wall above him ${wall.map((v) => v.toFixed(1)).join(' and ')}`);
      pairs.push(`${file}-player.png`, `${file}-video.png`);
    }
  }
  const small = pairs.map((_, i) => `[${i}:v]scale=270:480,pad=${i % 2 ? 294 : 274}:484:2:2:color=0xF7F2E6[p${i}]`).join(';');
  await ffmpeg([...pairs.flatMap((f) => ['-i', f]), '-filter_complex', `${small};${[0, 1].map((r) => `${[0, 1, 2, 3, 4, 5].map((c) => `[p${r * 6 + c}]`).join('')}hstack=6[r${r}]`).join(';')};[r0][r1]vstack=2`, '-frames:v', '1', path.join(SHOTS, 'player-and-video.png')]);
  assert.equal(seed.people[0].down, 0, 'the title gets smaller before he has to move');
  assert.ok(seed.people[1].down > 200, `${seed.people[1].down} px`);
  assert.ok(found.some(({ captions }) => captions[1]?.length === 2), 'one of the captions has two lines');
  for (const { at, captions, player, video, wall } of found) {
    assert.deepEqual(captions[0], captions[1], `${at}: the caption on the player and in the finished video`);
    for (const edge of ['top', 'bottom']) assert.ok(Math.abs(player[edge] - video[edge]) <= NEAR, `${at}: the ${edge} of his head at row ${player[edge]} and ${video[edge]}`);
    assert.ok(Math.abs(wall[0] - wall[1]) < 6, `${at}: the wall above him as bright, ${wall}`);
  }
});
