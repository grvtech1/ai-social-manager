// A clip from one of his own reels (Stage) or a drawing he made himself (Paper), saved to one line (P08 C5): what POST /api/content/:id/shots/:lineId/pick does.
// The same contract as a finished 3D shot (aipop.shot/1, shot-manifest.js): one `ai_video` row whose meta_json.shot is the manifest, the same reader, the same
// Apply. Nothing is made by an engine: no Stage service, no Paper run (the Paper maker's start is never reached from here), no job.
//   pickShot(ctx, contentId, lineId, { kind, versionId, file, timeline?, from? }, { capMs?, probe?, signal? }) -> { assetId, state: 'saved', next: 'Run checks again' }
//     `signal` stops the encode when the call is dropped; `probe` is a seam for tests (the probe of the master the app made).
//   checkPickLine(ctx, contentId, lineId, { kind, versionId })   the cheap checks of a pick (the line, its look and its length): the route runs them BEFORE it reads the upload
//   takePickSlot() -> release   one pick at a time in this process: a second one is 409 pick_busy until the first is done
//     kind 'clip'    a clip of his Stage reels for a 3D line: route stage-range. `timeline` = the bytes of the timeline file that came with it (409 timeline_missing),
//                    `from` = the second of the reel the clip starts at (default 0), as HE states it: the app cannot see it in the clip. Its identity is the clip's hash + the
//                    timeline's timing hash + the frames [f0, f1), f1 = f0 + the frames of the saved copy (the engine's rule: it must not pass the last frame of the reel)
//     kind 'drawing' a finished Paper picture (route riso-still: a picture, made a looped clip, "Finished image. Not editable.") or a Paper video (riso-segment) for a Paper line
//     `file` = the bytes he sent, already on disk (the route stages them); the master the app makes of them is 1080x1920, 30 fps, silent and as long as the line.
//   Steps: the line and the version the screen showed -> the file is looked at (what it is, tall, long enough) -> the same pick made before is the answer -> the master is made
//   into <uploads>/<id>.mp4.part, hashed, renamed -> the manifest, judged by the reader -> shot-promote.js commit (one transaction: statements and one stamp compare).
//   The same file picked again with another start or lane replaces the manifest of the row it has (same asset, same file): a pick is his word, and he may correct it.
// Nothing here adds a version, takes an approval back or queues a job. 409 look_not_pick, line_length_unknown, pick_long_line, plus the refusals of reuse-media.js and stage-timeline.js.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { AppError } from '../core/errors.js';
import { newId } from '../core/util.js';
import { probeMp4 } from '../media/ffmpeg.js';
import { lineTiming, shotSeconds, tooLongFor3d } from './line-seconds.js';
import { voiceOf } from './make-voice.js';
import { scriptVersion } from './mix-service.js';
import { dropFile, inspectSource, makeMaster, wrongType } from './reuse-media.js';
import { looksView } from './service.js';
import { HASH_CAP_MS, hashFile, sizeOf } from './shot-master.js';
import { SHOT_SCHEMA, opKeyOf, probeFacts, shotDigest } from './shot-manifest.js';
import { assertPromotionOn, assertReadable, commit, lineOf, removeStaged, streamOf } from './shot-promote.js';
import { stageTiming } from './stage-timeline.js';
import { savedShots } from './three-d-rows.js';

export const STILL_DISCLOSURE = 'Finished image. Not editable.'; // what a picture of his own drawing says on its line (the page keeps the same words: a test compares)
const NEXT = 'Run checks again';
const SOURCE_HASH_CAP_MS = 30_000; // the file he sent is hashed once (a clip can be big); the master the app makes has the cap of every saved shot
const refuse = (code, message, hint) => new AppError(code, message, { status: 409, hint });

const LANES = Object.freeze({
  clip: Object.freeze({ look: '3d', sentence: ['Only a 3D shot can use a clip from your reels.', 'Pick the 3D look for this shot first.'], note: 'A clip from one of your own reels' }),
  drawing: Object.freeze({ look: 'riso', sentence: ['Only a Paper drawing shot can use your own drawing.', 'Pick the Paper drawing look for this shot first.'], note: 'A finished Paper drawing clip you chose' }),
});

/** { route, source, stage?, rights note } of what he chose: the route follows what the file is, the identity is what ties the copy to its source. */
function identityOf(kind, source, sourceSha256, { stage = null } = {}) {
  const route = kind === 'clip' ? 'stage-range' : source.picture ? 'riso-still' : 'riso-segment';
  const note = route === 'riso-still' ? STILL_DISCLOSURE : LANES[kind].note;
  return { route, note, disclosure: route === 'riso-still' ? STILL_DISCLOSURE : null, origin: { source: { kind: source.picture ? 'picture' : 'video', sha256: sourceSha256 }, ...(stage ? { stage } : {}) } };
}

const timelineMismatch = () => new AppError('timeline_mismatch', 'This timeline does not fit this clip.', { status: 409, hint: 'Choose the clip and its own timeline file.' });

/** The first frame of the clip on the reel (the second he typed: what he states, not what the app can see) and the clock of his timeline. */
function stageStart(timeline, from) {
  const clock = stageTiming(timeline);
  return { clock, f0: Math.round(from * clock.fps) };
}

/** The range [f0, f0 + frames) of the reel that the clip covers: it may not pass the last frame of the timeline (the engine's rule is b <= dur), else a refusal. */
function stageRange({ clock, f0 }, frames) {
  if (f0 + frames > clock.frames) throw timelineMismatch();
  return { timelineSha256: clock.sha256, range: { f0, f1: f0 + frames } };
}

/** The line, the look it has and the length the board shows for it: refused when the lane does not fit the line, or the length is not known or too long. */
export function checkPickLine(ctx, contentId, lineId, { kind, versionId }) {
  const version = scriptVersion(ctx.db, contentId);
  const line = lineOf(version, versionId, lineId);
  const view = looksView(ctx, contentId, { canWrite: true });
  const index = view.lines.findIndex((l) => l.lineId === lineId);
  if (view.lines[index]?.look !== LANES[kind].look) throw refuse('look_not_pick', ...LANES[kind].sentence);
  const timing = lineTiming(view, voiceOf(ctx.db, ctx.dataDir, contentId, version.package), index);
  const seconds = shotSeconds(timing.seconds);
  if (seconds === null) throw refuse('line_length_unknown', 'The length of this line is not known yet.', 'Make the voice for this video first.');
  if (tooLongFor3d(timing.seconds)) throw refuse('pick_long_line', 'This line is too long to use a clip or a drawing (more than 15 seconds).', 'Split it into two lines in the script.');
  return { line, seconds };
}

/** The same pick made before (same words, length and file; its copy still there): that asset is the answer and nothing is made again. */
function savedBefore(db, contentId, lineId, { line, seconds, route, origin }) {
  const same = (shot) => shot.line?.lineId === lineId && shot.line.textHash === line.textHash && shot.line.secondsWanted === seconds && shot.origin?.route === route
    && shot.origin.source?.sha256 === origin.source.sha256 && shot.origin.stage?.timelineSha256 === origin.stage?.timelineSha256 && shot.origin.stage?.range?.f0 === origin.stage?.range?.f0;
  return savedShots(db, contentId).find(({ row, shot }) => same(shot) && sizeOf(row.path) === shot.master.bytes) ?? null;
}

/** A picture master made before 27 Dec holds BT.601 numbers and does not say so: picked again, it is made anew. */
async function fromOldColours(route, file, probe) {
  if (route !== 'riso-still') return false;
  const info = await probe(file).catch(() => null);
  return !info?.streams?.some((s) => s.codec_type === 'video' && s.color_space === 'bt709');
}

/** The facts of the master the app made. A probe that fails is said in the same plain words as any file the app cannot use: never the words of the tool, never a path. */
async function factsOfMaster(probe, file, kind) {
  try {
    return probeFacts(await probe(file));
  } catch {
    throw wrongType(kind);
  }
}

function manifestOf({ ids, line, seconds, copy, facts, stream, found }) {
  const { contentId, versionId, lineId } = ids;
  const rights = { origin: 'generated', license: 'CC0-1.0', usageRights: 'owned', illustrative: true, ...(found.disclosure ? { disclosure: found.disclosure } : {}) };
  return {
    schema: SHOT_SCHEMA,
    opKey: opKeyOf({ contentId, versionId, lineId, textHash: line.textHash, masterSha256: copy.sha256 }),
    payloadDigest: shotDigest({ ...ids, route: found.route, origin: found.origin, masterSha256: copy.sha256 }),
    line: { contentId, versionId, lineId, textHash: line.textHash, occurrence: line.occurrence, secondsWanted: seconds },
    master: { sha256: copy.sha256, bytes: copy.bytes, frames: stream.frames, fps: 30, durationS: facts.durationS, width: facts.width, height: facts.height, vcodec: stream.vcodec, firstPts: 0, hasAudio: facts.hasAudio },
    origin: { route: found.route, mode: 'master', ...found.origin },
    events: [],
    sound: { stemSha256: null, receiptSha256: null },
    rights,
  };
}

let picking = false;
/** One pick at a time in this process (a clip is uploaded, read and encoded): a second one is told to wait. Call the returned function when the pick is done. */
export function takePickSlot() {
  if (picking) throw refuse('pick_busy', 'Another clip or drawing is being saved.', 'Wait a moment, then try again.');
  picking = true;
  let held = true;
  return () => {
    if (held) picking = held = false;
  };
}

export async function pickShot(ctx, contentId, lineId, { kind, versionId, file, timeline = null, from = 0 }, { capMs = HASH_CAP_MS, probe = probeMp4, make = makeMaster, signal } = {}) {
  assertPromotionOn(ctx.settings);
  const { line, seconds } = checkPickLine(ctx, contentId, lineId, { kind, versionId });
  const source = await inspectSource(file, { kind, seconds, log: ctx.log });
  const id = newId('ast');
  const names = { id, part: path.join(paths.uploads, `${id}.mp4.part`), final: path.join(paths.uploads, `${id}.mp4`) };
  try {
    if (kind === 'clip' && !timeline) throw refuse('timeline_missing', 'The timeline file is missing.', 'Choose the clip and its timeline file together.');
    const start = kind === 'clip' ? stageStart(timeline, from) : null;
    const early = start ? stageRange(start, Math.min(Math.round(seconds * 30), Math.round(source.durationS * 30))) : null; // refused before anything is made
    const sourceSha256 = (await hashFile(source.path, { capMs: SOURCE_HASH_CAP_MS })).sha256;
    const found = identityOf(kind, source, sourceSha256, { stage: early });
    const before = savedBefore(ctx.db, contentId, lineId, { line, seconds, route: found.route, origin: found.origin });
    if (before && !(await fromOldColours(found.route, before.row.path, probe))) return Object.freeze({ assetId: before.row.id, state: 'saved', next: NEXT });
    fs.mkdirSync(paths.uploads, { recursive: true });
    await make(source, names.part, { seconds, signal, kind });
    const copy = await hashFile(names.part, { capMs });
    const facts = await factsOfMaster(probe, names.part, kind);
    fs.renameSync(names.part, names.final);
    const stream = await streamOf(names.final, facts.durationS);
    const stage = start ? stageRange(start, stream.frames) : null; // the frames the saved copy really holds
    const ids = { contentId, versionId, lineId };
    const manifest = manifestOf({ ids, line, seconds, copy, facts, stream, found: { ...found, origin: { ...found.origin, ...(stage ? { stage } : {}) } } });
    assertReadable(manifest, { contentId, textHash: line.textHash, spec: { seconds }, copy, master: facts });
    const done = commit(ctx, { ids, line, manifest, names, copy, rights: { credit: 'Chosen by you', note: found.note }, replace: true });
    if (done.existing) removeStaged(ctx, names);
    return Object.freeze({ assetId: done.assetId, state: 'saved', next: NEXT });
  } catch (err) {
    // After the commit the row stands and its file stays; before it, nothing of this call stays.
    if (!ctx.db.get('SELECT id FROM assets WHERE id = ? OR path = ?', id, names.final)) removeStaged(ctx, names);
    throw err;
  } finally {
    dropFile(ctx.log, source.path); // the copy he sent is not kept: the master is made from it
  }
}
