// The Make screen's rows for 3D lines. shotsOf (shot-rows.js) reads shot.render jobs only; a 3D shot is an engine.reels preview job, so its
// real state comes from the 3D adapter. Pure over the database reads: the shots given are never changed.
//   withThreeDStates(db, shots, { contentId, versionId, lines, minutesFor, scratchDir?, settings?, root? }) -> frozen shots, the 3D ones with the adapter's state
// `shots` = shotsOf's rows; `lines` = [{ lineId, look, textHash, seconds? }] (seconds = the line's length now: a ready row gets `fresh`); `minutesFor(look, lineId)` = the history minutes of a shot, or null.
// `scratchDir` = the engine's scratch folder (else the one in the `settings` engine block, as the preview route reads it): a finished shot whose
// preview file is no longer there is "gone", not "ready". `root` = the reels folder (default: the shot writer's).
// The 3D jobs of the video and the queue are read ONCE for the whole call, not once for each line.
// A 3D line with no job of its words keeps the row it had. Same shape as the clip and Paper overlays (withClipStates, withRisoStates).
// A 3D line that has a preview of its words also carries two keys, read on their own (the preview's state is not changed by them):
//   master = { state: 'none'|'queued'|'making'|'paused'|'ready'|'failed'|'gone'|'saved', position, progress, bytes, error }   the master job of the line's words
//            ('saved' = this line has a saved shot, whatever its verdict below)
//   saved  = the reader's verdict { verdict, reason } (shot-manifest.js readShot) of the newest saved shot of this line, or null; the file is looked at (place, size)
//            but not hashed again here: the sha256 and the facts are the ones recorded when it was saved
import { parseJson } from '../core/util.js';
import { threeD } from './adapters/3d.js';
import { shotSeconds } from './line-seconds.js';
import { readShot } from './shot-manifest.js';
import { recordedFacts } from './shot-master.js';
import { heavyQueue } from './shot-rows.js';
import { masterThere, previewThere, scratchDirOf } from './three-d-preview.js';
import { threeDJobs } from './three-d-jobs.js';

/** The saved shots of this video, the last saved first: [{ row, shot }] (the manifest of each, as saved). */
function savedShots(db, contentId) {
  return db.all(
    `SELECT id, path, sha256, meta_json FROM assets WHERE content_id = ? AND kind = 'ai_video'
       AND CASE WHEN json_valid(meta_json) THEN json_extract(meta_json, '$.shot') END IS NOT NULL ORDER BY rowid DESC`, contentId,
  ).flatMap((row) => {
    const shot = parseJson(row.meta_json, null)?.shot;
    return shot && typeof shot === 'object' ? [{ row, shot }] : [];
  });
}

/** The reader's verdict on this line's saved shot: the newest one of the line's words now, else the newest of the line; null when the line has none. */
function savedVerdict(saved, { contentId, lineId, textHash, seconds }) {
  const mine = saved.filter((s) => s.shot.line?.contentId === contentId && s.shot.line?.lineId === lineId);
  const found = mine.find((s) => s.shot.line.textHash === textHash) ?? mine[0];
  if (!found) return null;
  return readShot(found.shot, { contentId, textHash, secondsWanted: shotSeconds(seconds), file: recordedFacts(found.row.path, found.shot.master, found.row.sha256) });
}

const masterOf = (found, saved) => Object.freeze({
  state: saved ? 'saved' : found.state, // a saved shot of this line wins over the job state; its verdict says whether it still fits
  position: found.position ?? null, progress: found.progress ?? null, bytes: found.bytes ?? null, error: found.error ?? null,
});

export function withThreeDStates(db, shots, { contentId, versionId, lines, minutesFor, scratchDir, settings, root }) {
  if (typeof versionId !== 'string' || !versionId) return Object.freeze([...shots]);
  const hashOf = new Map(lines.map((l) => [l.lineId, l.textHash]));
  const secondsOf = new Map(lines.map((l) => [l.lineId, l.seconds ?? null])); // the line's length now (make-state lineTiming)
  if (!shots.some((s) => s.look === '3d')) return Object.freeze([...shots]);
  const folder = scratchDir ?? scratchDirOf(settings);
  const known = { jobs: threeDJobs(db, contentId, { root }), queue: heavyQueue(db), previewThere: (row) => previewThere(row, folder), masterThere: (row) => masterThere(row, folder) };
  let saved = null;
  const savedList = () => (saved ??= savedShots(db, contentId)); // read once, and only for a video that has a 3D line
  return Object.freeze(shots.map((shot) => {
    if (shot.look !== '3d') return shot;
    const key = { contentId, versionId, lineId: shot.lineId, look: '3d', textHash: hashOf.get(shot.lineId) };
    const found = threeD.status(db, key, known);
    if (found.state === 'none') return shot; // no preview of these words: the line looks as it did (a saved shot of other words is not shown)
    const verdict = savedVerdict(savedList(), { contentId, lineId: shot.lineId, textHash: key.textHash, seconds: secondsOf.get(shot.lineId) });
    const extra = { master: masterOf(threeD.status(db, key, { ...known, mode: 'master' }), verdict), saved: verdict };
    const { state, progress, position, ahead, previewUrl, seconds, error } = found;
    const fresh = state === 'ready' ? { fresh: freshness(seconds, secondsOf.get(shot.lineId)) } : {};
    return Object.freeze({ ...shot, state, progress, position, ahead, previewUrl, seconds, error, ...fresh, minutesLeft: state === 'making' ? minutesFor(shot.look, shot.lineId) : null, ...extra });
  }));
}

const ONE_FRAME = 1 / 30 + 0.005; // one output frame, plus the 0.01 s rounding of the preview's length

/**
 * A ready 3D preview is matched to its line by the words only. 'fresh' when it is as long as the line is now (one frame allowed),
 * 'stale' when the line's length changed since (a new voice of the same words), 'unverified' when either length is unknown.
 * A stale preview stays ready and shown: it is never made again by itself.
 */
function freshness(previewSeconds, lineSeconds) {
  const want = shotSeconds(lineSeconds);
  if (!Number.isFinite(previewSeconds) || want === null) return 'unverified';
  return Math.abs(previewSeconds - want) <= ONE_FRAME ? 'fresh' : 'stale';
}
