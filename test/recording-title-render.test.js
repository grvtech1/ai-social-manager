// The opening title in a real finished video of a made-up recording: it is there at first and gone once it is read, a stamp on his words after it is
// drawn, and no word pops up that nobody asked for. The same video from a script keeps its title for the whole first point, and its pop-up.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { freshDb, settingsFor } from './helpers.js';
import { ensureDataDirs, paths } from '../src/config.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { renderContent } from '../src/media/render.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { applyPresenter } from '../src/content/presenter.js';
import { nowIso, sha256File } from '../src/core/util.js';
import { frameReader } from '../src/media/footage-render-frames.js';
import { openingSeconds } from '../src/content/editor-plan.js';
import { roomSvg, scanOf } from './room-fixture.js';

const skip = !ffmpegVersion() && 'FFmpeg not installed';
const [EACH, TOTAL] = [2, 12]; // seconds of a sentence, and of the video
const POINTS = [['Paudhe ko paani kam do.', 'Mitti pehle haath se dekho.', 'Gamla halka ho tab do.', 'Patte peele hon to ruko.'], ['Aaj ki baat yahi hai doston.'], ['Phir milte hain kal.']];
const HEADLINE = 'Paudhe kyun sookhte hain';
const SAID = POINTS.flat();
const WORDS = SAID.flatMap((line, l) => {
  const words = line.replace('.', '').split(' ');
  const step = (EACH - 0.2) / words.length;
  return words.map((text, i) => ({ text, start: Number((l * EACH + 0.1 + i * step).toFixed(3)), end: Number((l * EACH + 0.1 + (i + 0.8) * step).toFixed(3)) }));
});
const HEAD = { hair: 800, face: 1100 };
const STAMPED = WORDS.findIndex((w) => w.text === 'halka'); // at 4 to 6 seconds: after the title, inside the first point

const addAsset = async (db, contentId, id, kind, file, meta) => db.run(
  "INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, privacy_checked, content_id, created_at, meta_json) VALUES (?, ?, ?, ?, ?, 'user_upload', 'owned', '[]', 1, 1, ?, ?, ?)",
  id, kind, file, path.basename(file), await sha256File(file), contentId, nowIso(), JSON.stringify(meta));

/** `opens`: the last point has a stock clip, which then opens the video. */
async function rendered(own, { opens = false } = {}) {
  ensureDataDirs();
  const db = freshDb(`title-${own ? 'own' : 'script'}`);
  const settings = settingsFor(db, { production: { motion: 'none', voice: { provider: 'upload' }, footageEffects: true, sfx: { enabled: false } }, hardware: { x264Preset: 'ultrafast' }, review: { humanOnly: true } });
  const item = createContentItem(db, { title: `Title ${own}`, series: 'ai-in-30', pillar: 'tutorial' });
  const [still, clip] = ['png', 'mp4'].map((ext) => path.join(paths.uploads, `title-${own}-${opens}.${ext}`));
  fs.writeFileSync(still, new Resvg(roomSvg(HEAD)).render().asPng());
  await ffmpeg(['-y', '-loop', '1', '-framerate', '30', '-t', String(TOTAL), '-i', still, '-f', 'lavfi', '-i', `sine=frequency=300:duration=${TOTAL}`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', clip]);
  const takeFace = scanOf({ ...HEAD, seconds: TOTAL });
  const ids = POINTS.flatMap((lines, p) => lines.map((_, k) => ({ id: `s${p + 1}:${k + 1}`, sceneId: `s${p + 1}` })));
  const lines = SAID.map((text, i) => ({ ...ids[i], text, start: i * EACH, end: (i + 1) * EACH }));
  const segments = SAID.map((_, i) => ({ takeId: 'ast_take_t', in: i * EACH, out: (i + 1) * EACH, wordsIn: i * EACH, wordsOut: (i + 1) * EACH, f0: i * EACH * 30, f1: (i + 1) * EACH * 30, frames: EACH * 30, lineId: ids[i].id }));
  const transcript = { source: 'test', method: 'asr', clock: 'file', words: WORDS };
  await addAsset(db, item.id, 'ast_take_t', 'take_video', clip, { takeFace, transcript });
  await addAsset(db, item.id, 'ast_joined_t', 'presenter_video', clip, { takeFace, transcript, joinedFrom: { engine: 'lines', tight: true, speed: 1, shifts: {}, segments, lines } });
  if (opens) await addAsset(db, item.id, 'ast_stock_t', 'stock_video', clip, {});
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = POINTS.map((said, i) => {
    const { beats: _b, delivery: _d, broll: _r, ...scene } = base.scenes[i];
    return { ...scene, id: `s${i + 1}`, narration: said.join(' '), claimIds: [], visual: { type: 'title', headline: i ? 'Bas itna' : HEADLINE }, ...(i === 1 ? { delivery: { cue: 'Aaj ki baat *yahi* hai doston.' } } : {}), ...(opens && i === 2 ? { broll: { kind: 'stock', assetId: 'ast_stock_t' } } : {}) };
  });
  const { start, end, text } = WORDS[STAMPED];
  const anchor = { sceneId: 's1', takeId: 'ast_take_t', firstWord: STAMPED, lastWord: STAMPED, from: start, to: end, heard: text, lead: 0, lag: 0 };
  const pkg = applyPresenter({ ...base, scenes, claims: [], ...(own ? { generation: { ...base.generation, method: 'manual', provider: 'recording' } } : {}) }, { mode: 'camera', assetId: 'ast_joined_t', layout: 'face', background: 'original', look: 'original', focusY: 0.56 });
  addVersion(db, item.id, { ...pkg, editSettings: { effects: [{ id: 'fx1', effect: 'stamp', v: 1, params: { word: 'KAM' }, by: 'owner', anchor }] } }, { createdBy: 'test' });
  const matte = { cut: async ({ out }) => { fs.writeFileSync(out, 'matte'); return { r: {} }; }, read: async () => ({ headTop: 0.42, neck: 0.7, faceY: 0.57, faceX: 0.5, head: { left: 0.34, right: 0.66, top: 0.42, bottom: 0.7 } }) };
  const drawn = [];
  const none = async ({ parts, dir }) => Promise.all(parts.map(async (part, i) => { // the stamp itself is not looked at here: plain pictures stand in
    drawn.push(part.id);
    const file = path.join(dir, `fx-${part.hook}-${i}-sw.mp4`);
    await ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=c=0x224466:s=1080x1920:r=30', '-frames:v', String(part.frames), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', file]);
    return { file };
  }));
  const { renderId } = await renderContent({ db, secrets: null, settings, contentId: item.id, footageSeams: { matte, draw: none } });
  const row = db.get('SELECT * FROM renders WHERE id = ?', renderId);
  return { file: row.video_path, timings: JSON.parse(row.timings_json), drawn, planned: openingSeconds(db, settings, pkg, { edit: { lines, words: WORDS, markers: [8, 10], seconds: TOTAL }, geometry: { segments, shifts: {} } }) };
}

/** The share of nearly white points in the rows over his head at `second`: the title's box is white, the wall is not. */
async function whiteAt(file, second, keepAs) {
  const reader = frameReader(file, { first: Math.round(second * 30), count: 1, width: 1080, height: 1920 });
  const frame = await reader.next();
  await reader.stop();
  if (process.env.TITLE_PICTURES) await ffmpeg(['-y', '-ss', String(second), '-i', file, '-frames:v', '1', path.join(process.env.TITLE_PICTURES, `${keepAs}-${second}s.png`)]);
  const size = frame.length / (1080 * 1920);
  let white = 0;
  for (let i = 0; i < 700 * 1080; i += 1) if (frame[i * size] > 245 && frame[i * size + 1] > 245 && frame[i * size + 2] > 245) white += 1;
  return white / (700 * 1080);
}

test('his recording: the title is gone once it is read, his stamp comes after it, and no other word pops up', { skip, timeout: 380_000 }, async () => {
  const { file, timings, drawn } = await rendered(true);
  assert.deepEqual(timings.hookTitle, { start: 0, end: 2.5 });
  assert.ok(await whiteAt(file, 1, 'recording') > 0.05, 'the title is there');
  assert.ok(await whiteAt(file, 3, 'recording') < 0.01, 'and gone');
  assert.deepEqual(drawn, ['fx1'], JSON.stringify(timings.footageNotes));
  assert.equal(timings.popups, 0);
});

test('his recording that opens with a clip: the title stands its full time after it, and the plan for Edit knows that time', { skip, timeout: 380_000 }, async () => {
  const { file, timings, planned } = await rendered(true, { opens: true });
  const { end } = timings.coldOpen;
  assert.ok(end >= 1);
  assert.equal(planned, end);
  assert.deepEqual(timings.hookTitle.start, end);
  assert.equal(Number((timings.hookTitle.end - end).toFixed(3)), 2.5);
  assert.ok(await whiteAt(file, end + 2.2, 'opens') > 0.05, 'later than 2.5 seconds it is still there');
  assert.ok(await whiteAt(file, end + 2.7, 'opens') < 0.01, 'and then gone');
});

test('the same from a script: the title for the whole first point, no stamp under it, and a word that the app picked', { skip, timeout: 380_000 }, async () => {
  const { file, timings, drawn } = await rendered(false);
  assert.equal(timings.hookTitle, undefined);
  assert.ok(await whiteAt(file, 1, 'script') > 0.05);
  assert.ok(await whiteAt(file, 7, 'script') > 0.05);
  assert.deepEqual(drawn, []);
  assert.match(timings.footageNotes[0].message, /opening title is on screen/i);
  assert.equal(timings.popups, 1);
});
