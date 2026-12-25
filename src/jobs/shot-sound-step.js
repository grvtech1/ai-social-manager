// The sound step of a repair master (P07), run by renderMaster (src/jobs/engine-reels.js) after the picture has passed its checks:
//   shotSoundStep(job, snap, ctx, { picture, jobId }) -> null (not a repair shot: nothing happens) | frozen { template, seatFrame, soundState, sound: { stemSha256, receiptSha256 } }
// A repair is recognised by the shot itself (one beat whose scene file in the snapshot is the repair3d template as it ships), never by a request field or the words of the line.
// The pair is made in <scratch>/<reel id>/make/sound/<job id>/ beside the picture. Every failure of the sound keeps the picture: one warning "The shot is ready without sound." and
// state "silent" (both hashes null). A cancel is never turned into "silent": it stops the job and the pair is removed. A repair whose spec changed after it was queued is refused.
import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '../core/errors.js';
import { contactFrame } from '../reels/engine/lib/repair-seat.mjs';
import { isShotSpec, matchesShotTemplate } from '../reels/engine/lib/shot-profile.mjs';
import { rmQuiet, soundToolsFrom } from '../reels/shot-sound-producer.js';

export const SOUND_FOLDER = 'sound';
export const SILENT_LINE = 'The shot is ready without sound. You can make it again to try the sound once more.';
const FPS = 30;
const SILENT = Object.freeze({ stemSha256: null, receiptSha256: null });
const bad = (message) => new AppError('engine_bad_result', message, { status: 502, retryable: false, hint: 'Make the shot again.' });

/** True when the checked spec is one repair shot: its only beat plays a scene file that is the repair3d template (judged on the snapshot's own copy). */
export function isRepairShot(spec, snapDir) {
  try {
    if (!isShotSpec(spec)) return false;
    const file = spec.scenes?.[spec.beats[0].scene];
    return typeof file === 'string' && matchesShotTemplate(fs.readFileSync(path.join(snapDir, ...file.split('/')), 'utf8')) === 'repair3d';
  } catch {
    return false;
  }
}

/** The picture has the frames of the shot: a master of another length would put the contact sound on the wrong frame (refused). A probe that fails or does not count frames proves nothing and does not refuse. */
async function checkFrames(spec, picture, probeFile) {
  let counted = NaN;
  try {
    counted = Number((await probeFile(picture))?.streams?.find((s) => s?.codec_type === 'video')?.nb_frames);
  } catch { /* the picture was probed by the master check just before: a second failure says nothing */ }
  if (Number.isInteger(counted) && counted > 0 && counted !== Math.round(spec.duration * FPS)) throw bad('The picture of the repair shot does not have the frames it should have.');
}

const result = (state, seatFrame, sound) => Object.freeze({ template: 'repair3d', seatFrame, soundState: state, sound });
/** Where the pair of this job sits: beside the picture, in a folder named for the job (a retried or later run of the same line never shares it). */
export const soundDirOf = (job, jobId) => path.join(job.config.scratchDir, job.reelId, 'make', SOUND_FOLDER, jobId ?? 'no-job');

/** After a new master is in place: the pairs of earlier jobs of this reel go (their pictures are replaced, so they can no longer be saved). Only folders, only inside make/sound. */
export function pruneSounds(job, jobId) {
  const root = path.dirname(soundDirOf(job, jobId));
  let entries;
  try {
    const real = fs.realpathSync.native(root);
    const scratch = fs.realpathSync.native(job.config.scratchDir);
    const rel = path.relative(scratch, real);
    if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel) || !fs.lstatSync(root).isDirectory()) return; // a link or junction that leads away is not followed
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return; // no sound folder yet
  }
  for (const e of entries) {
    if (e.isDirectory() && !e.isSymbolicLink() && e.name !== (jobId ?? 'no-job')) rmQuiet(path.join(root, e.name));
  }
}

export async function shotSoundStep(job, snap, ctx, { picture, jobId }) {
  const { spec } = job.loaded;
  if (!isRepairShot(spec, snap.dir)) return null;
  const queued = job.p.specSha256;
  if (queued && queued !== job.loaded.specSha256) throw bad('The shot changed after it was queued, so the picture is not the one asked for.');
  await checkFrames(spec, picture, ctx.probeFile);
  ctx.signal?.throwIfAborted();
  const outDir = soundDirOf(job, jobId);
  const seat = contactFrame(spec.beats[0].params.seatT, FPS);
  const tools = ctx.soundTools !== undefined ? ctx.soundTools : soundToolsFrom(job.config.py);
  try {
    if (!tools) throw new Error('no sound engine');
    const made = await ctx.makeSound({ spec, tools, outDir, tmpDir: path.join(job.config.scratchDir, '_tmp'), signal: ctx.signal });
    ctx.signal?.throwIfAborted();
    return result(made.state, seat, { stemSha256: made.stemSha256, receiptSha256: made.receiptSha256 });
  } catch (err) {
    rmQuiet(outDir);
    if (ctx.signal?.aborted) throw err;
    ctx.log(SILENT_LINE, null, 'warn'); // one line, no path, no text of the engine
    return result('silent', seat, SILENT);
  }
}
