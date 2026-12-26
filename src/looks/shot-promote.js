// Saving a finished full-size 3D shot (a master) to its line (P06 C1): what POST /api/content/:id/shots/:lineId/promote does.
//   promoteShot(ctx, contentId, lineId, { versionId, jobId }, { capMs }?) -> { assetId, state: 'saved', next: 'Run checks again' }
//     ctx = { db, settings, dataDir, secrets, log } (the routes' own; `reelsRoot` only in tests). `jobId` = the succeeded master job of THIS line.
//   assertPromotionOn(settings): the switch engineReels.shotPromotion (default off); 409 promotion_off otherwise.
//   payloadDigestOf({ contentId, lineId, versionId, jobId, masterSha256 }) -> sha256 hex of the canonical JSON of those five values.
//   lineOf, streamOf, assertReadable, commit (its `rights` default is a 3D shot's) and removeStaged are the writer's own steps, also used by shot-reuse.js (a clip or a drawing he chose).
// Steps (the file work is done outside the database transaction; inside it there are database statements and ONE statSync):
//   1 the job: a succeeded master job whose spec folder is exactly this video's line, for the words the line has now, on the version the screen showed;
//     the sha256 and the length of its spec are the ones the job recorded when it was queued (a job without them is not ready)
//   2 the master in the engine's scratch folder: its size and sha256 (chunked, capped), its probe facts
//   3 a copy to <uploads>/<id>.mp4.part, its sha256 (the stamp is read before it), renamed to <id>.mp4
//   4 the manifest `aipop.shot/1` built from those facts and judged by the reader (readShot) before anything is written
//   5 ONE transaction: the script is still the one saved against, the same opKey is not saved already (same payload: that asset is the answer, and
//     this copy is removed; but when that asset's file is gone or has another size, the asset takes this copy: its path is updated, one stat of each file;
//     another payload: 409 promotion_conflict), the file still has its stamp (else file_changed, rolled back), one `ai_video` row of this video
// A failure before the commit removes the staged files; a failure after it keeps them (the row stands, promoting again gives the same asset).
// Nothing here adds a version, takes an approval back or queues a job.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { AppError, notFound } from '../core/errors.js';
import { newId, nowIso, parseJson } from '../core/util.js';
import { probe } from '../media/ffmpeg.js';
import { MASTER_PARTS } from '../jobs/engine-reels.js';
import { masterResultOk } from '../web/engine-reels-support.js';
import { reelsProjectsRoot } from '../web/reels-paths.js';
import { scriptVersion } from './mix-service.js';
import { GONE } from './shot-rows.js';
import { HASH_CAP_MS, hashFile, sameStamp, sizeOf, verifyMaster } from './shot-master.js';
import { SHOT_SCHEMA, opKeyOf, readShot, shotDigest } from './shot-manifest.js';
import { lineHash } from './text-hash.js';
import { removeSound, soundNamesOf, stageSound } from './shot-sound-files.js';
import { scratchDirOf } from './three-d-preview.js';
import { TEMPLATES, choiceNow, specNameOf, threeDJobs } from './three-d-jobs.js';

const NEXT = 'Run checks again';
const fold = (s) => (process.platform === 'win32' ? String(s).toLowerCase() : String(s));
const refuse = (code, message, hint) => new AppError(code, message, { status: 409, hint });

const notReady = (why = 'This shot is not ready to save.') => refuse('shot_not_ready', why, 'Make the full-size shot first, then save it.');
const obsolete = () => refuse('shot_obsolete', 'The script changed, so this shot cannot be saved.', 'Open Make again.');
const fileChanged = () => refuse('file_changed', 'The file changed.', 'Try again.');
const soundChanged = () => refuse('sound_changed', 'The sound file changed.', 'Try again.');
/** The same words are saved already with another job: when this one carries sound, say that the old save keeps its picture and its (missing) sound. */
const conflict = (manifest) => (manifest.sound.stemSha256
  ? refuse('promotion_conflict', 'This picture is already saved. Start a new version to change its sound.', 'Make a new version of the script, then make this shot again.')
  : refuse('promotion_conflict', 'A different shot was saved for these words already.', 'Make this shot again, then save it.'));

export function assertPromotionOn(settings) {
  if (settings?.engineReels?.shotPromotion !== true) throw refuse('promotion_off', 'Saving 3D shots is switched off.', 'Turn it on in Settings, Reel engine.');
}

export const payloadDigestOf = ({ contentId, lineId, versionId, jobId, masterSha256 }) => shotDigest({ contentId, lineId, versionId, jobId, masterSha256 });

let kitCommit = null;
/** The commit of the 3D kit the engine copy came from (VENDOR.md, "Source commit: aipop-3d-kit <hash>"), or 'unknown'. */
function kitCommitOf() {
  if (kitCommit === null) {
    try {
      const text = fs.readFileSync(path.join(import.meta.dirname, '..', 'reels', 'engine', 'VENDOR.md'), 'utf8');
      kitCommit = /^Source commit:\s*aipop-3d-kit\s+([0-9a-f]{7,40})\s*$/im.exec(text)?.[1] ?? 'unknown';
    } catch {
      kitCommit = 'unknown';
    }
  }
  return kitCommit;
}

/** The line of the script the screen showed, with its words' hash and which time (1, 2, ...) these words are said in the video. */
export function lineOf(version, versionId, lineId) {
  if (version.id !== versionId) throw obsolete();
  const scenes = version.package.scenes;
  const scene = scenes.find((s) => s.id === lineId);
  if (!scene) throw notFound('Shot');
  const textHash = lineHash(scene.narration);
  const occurrence = scenes.filter((s) => lineHash(s.narration) === textHash).indexOf(scene) + 1;
  return { textHash, occurrence };
}

/**
 * The master job of this line: succeeded, in master mode, for the words of the line and the choice (Word, Repair, or a gauge or comparison and its object) it has now; its facts are { row, result, template, objectKey, spec: { sha256, seconds } }.
 * The spec's hash and length are the ones the job recorded when it was queued (the spec file is rewritten by the next start of the line, so it is not read
 * again); a master queued without them is not ready.
 */
function masterJobOf(ctx, contentId, lineId, textHash, jobId) {
  const jobs = threeDJobs(ctx.db, contentId, { root: ctx.reelsRoot ?? reelsProjectsRoot() });
  const item = jobs.find((j) => j.row.id === jobId);
  const { action, key } = choiceNow(jobs, { lineId, textHash }) ?? { action: 'word', key: null };
  const result = item ? parseJson(item.row.result_json, null) : null;
  const ours = item && item.mode === 'master' && fold(item.lineId) === fold(lineId) && item.specName === specNameOf(textHash, action, key) && item.row.status === 'succeeded';
  if (!ours || !masterResultOk(result)) throw notReady();
  const { specSha256, specSeconds } = parseJson(item.row.payload_json, {});
  if (!/^[0-9a-f]{64}$/.test(specSha256 ?? '') || !(Number.isFinite(specSeconds) && specSeconds > 0)) throw notReady();
  return { row: item.row, result, template: TEMPLATES[action], objectKey: key, spec: { sha256: specSha256, seconds: specSeconds } };
}

/** The master in the engine's scratch folder with its facts (size, hash, probe); the job's own size and hash must match what is found. */
async function masterOf(ctx, job, capMs) {
  const scratch = scratchDirOf(ctx.settings);
  if (!scratch) throw notReady();
  const file = path.join(scratch, job.result.reelId, ...MASTER_PARTS);
  const facts = await verifyMaster(file, { root: scratch, capMs });
  if (facts.where !== 'ok') throw refuse('shot_gone', GONE.message, GONE.fix);
  if (facts.bytes !== job.result.bytes || (job.result.sha256 && facts.sha256 !== job.result.sha256)) throw notReady('This shot is not the picture the engine made.');
  return { file, facts };
}

/** The picture stream's codec and frame count, from one more probe of the master (verifyMaster keeps only the facts the reader takes). */
export async function streamOf(file, durationS) {
  let video = null;
  try {
    video = (await probe(file)).streams?.find((s) => s?.codec_type === 'video');
  } catch {
    video = null;
  }
  const counted = Number(video?.nb_frames);
  return { vcodec: typeof video?.codec_name === 'string' ? video.codec_name : 'unknown', frames: Number.isInteger(counted) && counted > 0 ? counted : Math.round(durationS * 30) };
}

/** A copy in the uploads folder, hashed, then renamed to its final name; returns { id, part, final, copy }. A failure here leaves nothing for the caller to clean (it cleans both names). */
async function stageCopy(source, expectSha, capMs, names) {
  fs.mkdirSync(paths.uploads, { recursive: true });
  await fs.promises.copyFile(source, names.part, fs.constants.COPYFILE_EXCL);
  const copy = await hashFile(names.part, { capMs });
  if (copy.sha256 !== expectSha) throw fileChanged(); // the master changed while it was copied
  fs.renameSync(names.part, names.final);
  return copy;
}

function manifestOf({ ids, line, job, spec, master, copy, stream, staged = null }) {
  const { contentId, versionId, lineId, jobId } = ids;
  const opKey = opKeyOf({ contentId, versionId, lineId, textHash: line.textHash, masterSha256: copy.sha256 });
  return {
    schema: SHOT_SCHEMA,
    opKey,
    payloadDigest: payloadDigestOf({ ...ids, masterSha256: copy.sha256 }),
    line: { contentId, versionId, lineId, textHash: line.textHash, occurrence: line.occurrence, secondsWanted: spec.seconds },
    master: { sha256: copy.sha256, bytes: copy.bytes, frames: stream.frames, fps: 30, durationS: master.durationS, width: master.width, height: master.height, vcodec: stream.vcodec, firstPts: 0, hasAudio: master.hasAudio },
    origin: { route: '3d-kit', mode: 'master', specSha256: spec.sha256, kitCommit: kitCommitOf(), ...(/^[0-9a-f]{12}$/.test(job.result.kit) ? { kit: job.result.kit } : {}), template: job.template, ...(job.objectKey ? { objectKey: job.objectKey } : {}), reelId: job.result.reelId, sourceJobId: jobId },
    events: staged ? staged.events.map((e) => ({ ...e })) : [],
    sound: staged ? { ...staged.sound } : { stemSha256: null, receiptSha256: null },
    rights: { origin: 'generated', license: 'CC0-1.0', usageRights: 'owned', illustrative: true },
  };
}

/** The reader of the manifest must accept what is about to be saved (a proxy, a picture with sound or of another length is not a master). */
export function assertReadable(manifest, { contentId, textHash, spec, copy, master }) {
  const file = { where: 'ok', bytes: copy.bytes, sha256: copy.sha256, width: master.width, height: master.height, hasAudio: master.hasAudio, durationS: master.durationS };
  const seen = readShot(manifest, { contentId, textHash, secondsWanted: spec.seconds, jobMode: 'master', file });
  if (seen.verdict !== 'verified') throw notReady('This shot is not a full-size silent picture of this line.');
}

/** The credit and the note of the asset row: a 3D shot is made by the app (a clip or a drawing he chose says its own, shot-reuse.js). */
const MADE_HERE = Object.freeze({ credit: 'Made by this app', note: 'A full-size 3D shot you approved' });

/**
 * The one transaction. Only database statements and one stamp compare: no file is read, hashed, copied or removed here.
 * `replace` (a pick of his, shot-reuse.js): the same master saved again with another identity (the start he corrected, the lane) takes the place of the manifest of the row
 * it already has: same asset, same file. A shot made by the app (`replace` off, or an existing row of the route 3d-kit: never rewritten as a pick) keeps its conflict:
 * a different payload for the same words is 409 promotion_conflict.
 */
export function commit(ctx, { ids, line, manifest, names, copy, rights = MADE_HERE, replace = false, staged = null }) {
  const { db } = ctx;
  return db.tx(() => {
    lineOf(scriptVersion(db, ids.contentId), ids.versionId, ids.lineId); // the script is still the one this was made for
    const same = db.get(
      "SELECT id, path, meta_json FROM assets WHERE content_id = ? AND kind = 'ai_video' AND CASE WHEN json_valid(meta_json) THEN json_extract(meta_json, '$.shot.opKey') END = ? ORDER BY created_at, rowid LIMIT 1",
      ids.contentId, manifest.opKey,
    );
    if (same) {
      const meta = parseJson(same.meta_json, {});
      if (meta?.shot?.payloadDigest !== manifest.payloadDigest) {
        if (!replace || meta?.shot?.origin?.route === '3d-kit') throw conflict(manifest);
        db.run('UPDATE assets SET meta_json = ?, attribution = ?, rights_note = ? WHERE id = ?', JSON.stringify({ ...meta, shot: manifest }), rights.credit, rights.note, same.id);
      }
      const soundSaved = Boolean(meta?.shot?.sound?.stemSha256);
      if (sizeOf(same.path) === manifest.master.bytes) return { assetId: same.id, existing: true, soundSaved }; // its file is there: this copy is not needed
      // Its file is gone or is not the size it was saved with (a stat only, no read): the row takes this copy, which is the same master.
      if (!sameStamp(names.final, copy.stamp)) throw fileChanged();
      db.run('UPDATE assets SET path = ? WHERE id = ?', names.final, same.id);
      return { assetId: same.id, existing: false, soundSaved }; // its own pair (named by its row id) is kept as it is; this attempt's pair is not used
    }
    if (!sameStamp(names.final, copy.stamp)) throw fileChanged();
    if (staged && !(sameStamp(names.sound.stem, staged.stamps.stem) && sameStamp(names.sound.receipt, staged.stamps.receipt))) throw soundChanged();
    db.run(
      `INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution, usage_rights, rights_note, platforms_allowed_json, voice_consent, illustrative, privacy_checked, content_id, created_at, meta_json)
       VALUES (?, 'ai_video', ?, ?, ?, 'generated', 'CC0-1.0', ?, 'owned', ?, ?, 0, 1, 0, ?, ?, ?)`,
      names.id, names.final, `shot-${ids.lineId}.mp4`, copy.sha256, rights.credit, rights.note, JSON.stringify(['youtube', 'instagram']), ids.contentId, nowIso(), JSON.stringify({ shot: manifest }),
    );
    return { assetId: names.id, existing: false, soundSaved: Boolean(manifest.sound.stemSha256) };
  });
}

export function removeStaged(ctx, names) {
  for (const file of [names.part, names.final, ...(names.sound ? [...names.sound.parts, names.sound.stem, names.sound.receipt] : [])]) {
    try {
      fs.rmSync(file, { force: true });
    } catch (err) {
      ctx.log?.warn?.(`A staged shot file could not be removed: ${err.code ?? 'error'}`);
    }
  }
}

/** The pair of a repair shot copied and checked, or null (one line in the log, the shot is saved without sound). A title shot has none. */
async function stagedSoundOf(ctx, { job, jobId, spec, names, capMs }) {
  if (!names.sound || job.result.soundState === 'silent') return null;
  try {
    return await stageSound({ scratch: scratchDirOf(ctx.settings), result: job.result, jobId, seconds: spec.seconds, names: names.sound, capMs });
  } catch (err) {
    ctx.log?.warn?.(`The sound of a repair shot could not be used (${err.code ?? err.message}); the shot is saved without sound.`);
    return null;
  }
}

export async function promoteShot(ctx, contentId, lineId, { versionId, jobId }, { capMs = HASH_CAP_MS } = {}) {
  assertPromotionOn(ctx.settings);
  const line = lineOf(scriptVersion(ctx.db, contentId), versionId, lineId);
  const job = masterJobOf(ctx, contentId, lineId, line.textHash, jobId);
  const { spec } = job;
  const { file, facts } = await masterOf(ctx, job, capMs);
  const stream = await streamOf(file, facts.durationS);
  const id = newId('ast');
  const names = { id, part: path.join(paths.uploads, `${id}.mp4.part`), final: path.join(paths.uploads, `${id}.mp4`), sound: job.template === 'repair3d' ? soundNamesOf(paths.uploads, id) : null };
  const ids = { contentId, versionId, lineId, jobId };
  try {
    const copy = await stageCopy(file, facts.sha256, capMs, names);
    let staged = await stagedSoundOf(ctx, { job, jobId, spec, names, capMs });
    const make = () => {
      const manifest = manifestOf({ ids, line, job, spec, master: facts, copy, stream, staged });
      assertReadable(manifest, { contentId, textHash: line.textHash, spec, copy, master: facts });
      return commit(ctx, { ids, line, manifest, names, copy, staged });
    };
    let done;
    try {
      done = make();
    } catch (err) {
      if (err?.code !== 'sound_changed' || !staged) throw err;
      // A file of the pair changed after it was checked: the pair of this attempt goes and the picture is saved once more, without sound (a conflict is never retried this way).
      removeSound(names.sound);
      ctx.log?.warn?.('The sound of a repair shot changed while it was saved; the shot is saved without sound.');
      staged = null;
      done = make();
    }
    if (done.existing) removeStaged(ctx, names); // the same save was made already: this copy is not needed
    else if (staged && done.assetId !== names.id) removeSound(names.sound); // a row that took this picture keeps its own pair, not this attempt's
    return Object.freeze({ assetId: done.assetId, state: 'saved', next: NEXT, ...(job.template === 'repair3d' ? { sound: done.soundSaved ? 'saved' : 'none' } : {}) });
  } catch (err) {
    // After the commit the row stands and its file stays (promoting again gives the same asset); before it, nothing of this call stays.
    // The row is this call's own (a new row) or the older one that now points to this copy (a repair).
    if (!ctx.db.get('SELECT id FROM assets WHERE id = ? OR path = ?', id, names.final)) removeStaged(ctx, names);
    throw err;
  }
}
