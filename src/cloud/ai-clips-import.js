// AI clips come home (src/cloud/ai-clips.js). Only the files the run asked for are fetched from the notebook, each
// to a name this PC chooses. Each clip is checked with FFmpeg and kept as an AI-generated clip of its point, in
// data/uploads like an uploaded one. Then all of them are attached to the video in one new version and one render.
// A clip never replaces one he chose meanwhile, never goes on the opening or a demo, and never makes a version of a
// video that was approved meanwhile (the clips are kept for him to attach). Filing twice (a cut-off import) reuses
// what the first one kept.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { newId, nowIso, parseJson, sha256File } from '../core/util.js';
import { probeMp4 } from '../media/ffmpeg.js';
import { stockCredit } from '../media/stock.js';
import { addVersion, currentVersion, getItem, getVersion } from '../content/store.js';
import { setBroll, withDisclosures } from '../content/presenter.js';
import { saveAndRender } from '../content/presenter-actions.js';
import { withJoinedClip } from '../content/editor-source.js';
import { usesAiClips } from '../content/line-facts.js';
import { restampApproval } from '../content/plan-approval.js';
import { AppError } from '../core/errors.js';
import { NOTEBOOK_SAYS, blockedReason } from './ai-clips-rules.js';
import { approvalWaits } from '../jobs/run-back.js';

// An 8-second 720p clip is about 5-15 MB: far more than that is not a clip of ours (and the laptop's disk is small).
const CLIP_MAX_BYTES = 60 * 1024 ** 2;
const RUN_MAX_BYTES = 400 * 1024 ** 2;
const RESULTS_MAX_BYTES = 1024 ** 2;
const CLIP_SIZE = Object.freeze({ min: 256, max: 4096 });
const CLIP_SECONDS = Object.freeze({ min: 1, max: 30 });
// What WanGP writes (H.264 picture, AAC sound): any other stream is not opened by this PC's decoders.
const VIDEO_CODECS = new Set(['h264']);
const AUDIO_CODECS = new Set(['aac']);
const LOCKED = new Set(['approved', 'scheduled', 'uploading', 'published']);
const KEEP_FOR_HIM = 'the clips are kept: attach them in Studio → Layout & media';

/**
 * The run's outputs: results.json and the clips it asked for (<sceneId>.mp4), nothing else (a name with a folder in
 * it, or one the run did not ask for, is never fetched), and no more than RUN_MAX_BYTES in all.
 * Returns { out, clips: Map(sceneId → file), results, tooBig: [sceneId] }.
 */
export async function collectOutputs({ kaggle, owner, slug, tasks, dir }) {
  const out = path.join(dir, 'out');
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const { files, log } = await kaggle.kernelOutput({ owner, slug });
  // The notebook is deleted afterwards: its log stays on this PC (data/aiclips/<run>/run.log).
  if (log) fs.writeFileSync(path.join(dir, 'run.log'), String(log).slice(-1_000_000));
  const wanted = new Map(tasks.map((t, i) => [`${t.sceneId}.mp4`, { sceneId: t.sceneId, file: path.join(out, `clip-${i}.mp4`) }]));
  const clips = new Map();
  const tooBig = [];
  let results = null;
  let total = 0;
  for (const f of files ?? []) {
    const name = String(f?.fileName ?? '');
    if (!f?.url) continue;
    if (name === 'results.json' && !results) {
      const file = path.join(out, 'results.json');
      await kaggle.download(f.url, file, RESULTS_MAX_BYTES);
      results = parseJson(fs.readFileSync(file, 'utf8'), null);
    } else if (wanted.has(name) && !clips.has(wanted.get(name).sceneId)) {
      const w = wanted.get(name);
      try {
        await kaggle.download(f.url, w.file, Math.max(0, Math.min(CLIP_MAX_BYTES, RUN_MAX_BYTES - total)));
      } catch (err) {
        // Anything but "too large" (a dropped connection, an expired link) is tried again by the next look.
        if (!/larger than/i.test(String(err?.message))) throw err;
        tooBig.push(w.sceneId);
        continue;
      }
      total += fs.statSync(w.file).size;
      clips.set(w.sceneId, w.file);
    }
  }
  return { out, clips, results, tooBig };
}

// The first box of an MP4 file (as for stock clips, src/media/stock.js).
const MP4_BOXES = new Set(['ftyp', 'moov', 'wide', 'mdat', 'free']);

function looksMp4(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const b = Buffer.alloc(12);
    return fs.readSync(fd, b, 0, 12, 0) === 12 && MP4_BOXES.has(b.toString('latin1', 4, 8));
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Why a downloaded clip cannot be used, or null: an MP4 by its first bytes and read as MP4 only (src/media/ffmpeg.js
 * probeMp4), of one H.264 picture and at most one AAC sound, a clip's size and length.
 */
async function unusable(file) {
  if (!looksMp4(file)) return 'it is not an MP4 file';
  let info;
  try {
    info = await probeMp4(file);
  } catch {
    return 'FFmpeg could not read it';
  }
  if (!/mp4/.test(String(info?.format?.format_name ?? ''))) return 'it is not an MP4 file';
  const streams = info.streams ?? [];
  const video = streams.filter((s) => s.codec_type === 'video');
  const audio = streams.filter((s) => s.codec_type === 'audio');
  if (video.length !== 1) return video.length ? 'it has more than one picture' : 'it has no picture';
  if (!VIDEO_CODECS.has(video[0].codec_name) || !/^yuv/.test(String(video[0].pix_fmt ?? ''))) return `its picture is ${video[0].codec_name ?? 'of an unknown kind'}, not H.264`;
  if (audio.length > 1 || audio.some((s) => !AUDIO_CODECS.has(s.codec_name)) || streams.length !== video.length + audio.length) return 'it holds streams other than one picture and one sound';
  const v = video[0];
  const w = Number(v.width);
  const h = Number(v.height);
  const seconds = Number(info.format?.duration ?? v.duration);
  if (!(w >= CLIP_SIZE.min && h >= CLIP_SIZE.min && w <= CLIP_SIZE.max && h <= CLIP_SIZE.max)) return `its frame is ${w}x${h}`;
  if (!(seconds >= CLIP_SECONDS.min && seconds <= CLIP_SECONDS.max)) return `it lasts ${Number.isFinite(seconds) ? seconds.toFixed(1) : 'an unknown time'} s`;
  return null;
}

/** What the notebook reported (a code), in the app's own words; its own text is never shown. */
const notebookSays = (code) => (typeof code === 'string' && Object.hasOwn(NOTEBOOK_SAYS, code) ? NOTEBOOK_SAYS[code] : null);

function moveFile(from, to) {
  try {
    fs.renameSync(from, to);
  } catch (err) {
    if (err.code !== 'EXDEV') throw err;
    fs.copyFileSync(from, to);
    fs.rmSync(from, { force: true });
  }
}

/** The clip as an AI-generated asset of this video (the one an earlier filing of the same run kept, if any). */
async function keepAsset({ db, run, engine, task, file }) {
  const earlier = db.all("SELECT id, meta_json FROM assets WHERE kind = 'ai_video' AND content_id = ?", run.content_id)
    .find((a) => {
      const meta = parseJson(a.meta_json, {});
      return meta?.runId === run.id && meta?.sceneId === task.sceneId;
    });
  if (earlier) {
    fs.rmSync(file, { force: true });
    return earlier.id;
  }
  const id = newId('ast');
  fs.mkdirSync(paths.uploads, { recursive: true });
  const dest = path.join(paths.uploads, `${id}.mp4`);
  moveFile(file, dest);
  const meta = { generator: engine.generator, engine: engine.key, model: engine.model, runId: run.id, sceneId: task.sceneId, shot: task.shot, prompt: task.prompt, resolution: task.resolution, seconds: task.seconds, seed: task.seed };
  db.run(
    `INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution, usage_rights, rights_note, platforms_allowed_json, voice_consent, illustrative, privacy_checked, content_id, created_at, meta_json)
     VALUES (?, 'ai_video', ?, ?, ?, 'generated', ?, ?, 'owned', ?, ?, 0, 1, 0, ?, ?, ?)`,
    id, dest, `ai-clip-${task.sceneId}.mp4`, await sha256File(dest), engine.license, `AI-generated: ${engine.label}`,
    'Made by this app on your Kaggle account from the shot you approved', JSON.stringify(['youtube', 'instagram']), run.content_id, nowIso(), JSON.stringify(meta),
  );
  return id;
}

/**
 * Each clip that came back, checked and kept. Returns { kept: [task + assetId], failed: ["s2: why"] } (a clip that
 * did not come back says what the notebook reported about it, or about the whole run).
 */
export async function keepClips({ db, run, engine, clips, results, tooBig = [] }) {
  const said = new Map((Array.isArray(results?.tasks) ? results.tasks : []).map((t) => [String(t?.sceneId), t?.error]));
  const kept = [];
  const failed = [];
  for (const task of run.tasks) {
    const file = clips.get(task.sceneId);
    if (tooBig.includes(task.sceneId)) {
      failed.push(`${task.sceneId}: the clip is far larger than a clip of this length (not downloaded)`);
      continue;
    }
    if (!file) {
      failed.push(`${task.sceneId}: ${notebookSays(said.get(task.sceneId)) ?? notebookSays(results?.error) ?? 'no clip came back'}`);
      continue;
    }
    const bad = await unusable(file);
    if (bad) {
      fs.rmSync(file, { force: true });
      failed.push(`${task.sceneId}: the clip cannot be used (${bad})`);
      continue;
    }
    kept.push({ ...task, assetId: await keepAsset({ db, run, engine, task, file }) });
  }
  return { kept, failed };
}

/** The point's clip is as it was when the clips were asked for (no clip, the card, or an earlier AI clip). */
function sameClip(was, now) {
  if (!was) return !now.broll || ['visual', 'ai'].includes(now.broll.kind);
  return JSON.stringify(was.broll ?? null) === JSON.stringify(now.broll ?? null) && (was.visual?.type === 'media') === (now.visual?.type === 'media');
}

function versionPackage(db, versionId) {
  try {
    return getVersion(db, versionId).package;
  } catch {
    return null; // gone or unreadable: each point is then judged by what it shows now
  }
}

/**
 * Attach the kept clips to their points in one new version (one render), on top of his latest script. Returns
 * { attached, skipped: ["s2: why"], note, versionNo }.
 */
export function attachClips({ db, settings, run, engine, kept: made, log = () => {} }) {
  // A preview (the Make screen) only keeps its clips: they go into the video with Next: Check, never here.
  const kept = made.filter((k) => k.preview !== true);
  if (!kept.length) return { attached: [], skipped: [], note: null };
  const item = getItem(db, run.content_id);
  if (LOCKED.has(item.state)) return { attached: [], skipped: [], note: `This video was ${item.state} meanwhile, so no new version was made (it would need a new review): ${KEEP_FOR_HIM}.` };
  const current = currentVersion(db, run.content_id);
  if (!current) return { attached: [], skipped: [], note: `This video has no script: ${KEEP_FOR_HIM}.` };
  const from = versionPackage(db, run.version_id);
  let next = current.package;
  const attached = [];
  const already = [];
  const skipped = [];
  for (const k of kept) {
    const index = next.scenes.findIndex((s) => s.id === k.sceneId);
    if (index < 0) {
      skipped.push(`${k.sceneId}: this point is no longer in the script`);
      continue;
    }
    const scene = next.scenes[index];
    // Attached by an earlier filing of this run (cut off before it finished).
    if (scene.broll?.kind === 'ai' && scene.broll.assetId === k.assetId) {
      already.push(k.sceneId);
      continue;
    }
    if (!sameClip(from?.scenes?.find((s) => s.id === k.sceneId), scene)) {
      skipped.push(`${k.sceneId}: you chose another clip meanwhile`);
      continue;
    }
    const blocked = blockedReason(scene, index);
    if (blocked) {
      skipped.push(`${k.sceneId}: ${blocked}`);
      continue;
    }
    next = setBroll(next, k.sceneId, { kind: 'ai', assetId: k.assetId, prompt: k.shot });
    attached.push(k.sceneId);
  }
  if (!attached.length) return { attached: already, skipped, note: already.length ? null : `No point took its clip: ${KEEP_FOR_HIM}.` };
  // Realistic AI video is labelled on screen (render) and on both platforms (these flags).
  next = withDisclosures(next, { stockFootage: stockCredit(db, next), syntheticVideo: usesAiClips(db, next) });
  const points = attached.map((id) => next.scenes.findIndex((s) => s.id === id) + 1);
  try {
    const note = `AI clip${points.length > 1 ? 's' : ''} for point${points.length > 1 ? 's' : ''} ${points.join(', ')} (${engine.label})`;
    const done = restampApproval(current.package, withJoinedClip(db, current, next));
    // His approval waits for a voice or another clips run that is still going: it makes the video when that one is back (approval-step.js), not this one.
    const saved = run.id && approvalWaits(db, current.package, run.id)
      ? { versionNo: addVersion(db, run.content_id, done, { createdBy: 'owner', note, actor: 'owner' }).version_no }
      : saveAndRender(db, settings, run.content_id, done, note);
    return { attached: [...already, ...attached], skipped, note: saved.waitingFor ? `The new version waits for ${saved.waitingFor} before it renders.` : null, versionNo: saved.versionNo };
  } catch (err) {
    // The app's own refusals (a post going out, the video locked) are said as they are; anything else only in the log.
    log(`AI clips: the new version could not be saved: ${err?.stack ?? err}`, null, 'warn');
    const why = err instanceof AppError ? String(err.message).slice(0, 200) : 'an unexpected error, see the job log';
    return { attached: already, skipped: [...skipped, ...attached.map((id) => `${id}: not attached`)], note: `No new version was made (${why}): ${KEEP_FOR_HIM}.` };
  }
}
