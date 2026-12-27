// The Make screen's rows for 3D lines. shotsOf (shot-rows.js) reads shot.render jobs only; a 3D shot is an engine.reels preview job, so its
// real state comes from the 3D adapter. Pure over the database reads: the shots given are never changed.
//   withThreeDStates(db, shots, { contentId, versionId, lines, minutesFor, scratchDir?, settings?, root? }) -> frozen shots, the 3D ones with the adapter's state
// `shots` = shotsOf's rows; `lines` = [{ lineId, look, textHash, seconds? }] (seconds = the line's length now: a ready row gets `fresh`); `minutesFor(look, lineId)` = the history minutes of a shot, or null.
// `scratchDir` = the engine's scratch folder (else the one in the `settings` engine block, as the preview route reads it): a finished shot whose
// preview file is no longer there is "gone", not "ready". `root` = the reels folder (default: the shot writer's).
// The 3D jobs of the video and the queue are read ONCE for the whole call, not once for each line.
// A 3D line with no job of its words keeps the row it had. Same shape as the clip and Paper overlays (withClipStates, withRisoStates).
// A 3D line that has a preview of its words also carries two keys, read on their own (the preview's state is not changed by them). While the switch
// engineReels.shotPromotion (in `settings`) is exactly true it has both. With the switch off it has `saved` only, and only when the line has a saved shot
// (of any words): the screen reads "saved present, master absent" as the switch-off case. A line with no saved shot keeps the keys it had. The saved shots
// of the video are read ONCE for the whole call, and only when some line has a preview (no preview anywhere: no read).
//   master ={ state: 'none'|'queued'|'making'|'paused'|'ready'|'failed'|'gone'|'saved', position, progress, bytes, error, jobId }   the master job of the line's words
//            (jobId = the id of that job, the one the Save button sends; null while the line has no master job. An error is { message, fix }: the queue keeps no error code)
//            ('saved' = this line has a saved shot of the words it has now, whatever its verdict below; a saved shot of other words leaves the job's state)
//   saved  = the reader's verdict { verdict, reason } (shot-manifest.js readShot) of the newest saved shot of this line, or null; the file is looked at (place, size)
//            but not hashed again here: the sha256 and the facts are the ones recorded when it was saved
// A row whose shot is Repair or one real object also has `action: 'repair' | 'object'`; Word says nothing.
import { parseJson } from '../core/util.js';
import { threeD } from './adapters/3d.js';
import { shotSeconds } from './line-seconds.js';
import { fitsLook, readShot } from './shot-manifest.js';
import { recordedFacts } from './shot-master.js';
import { heavyQueue } from './shot-rows.js';
import { masterThere, previewThere, scratchDirOf } from './three-d-preview.js';
import { OBJECT_ACTIONS, TEMPLATES, choiceNow, threeDJobs } from './three-d-jobs.js';

/** The saved shots of this video, the last saved first: [{ row, shot }] (the manifest of each, as saved). */
export function savedShots(db, contentId) {
  return db.all(
    `SELECT id, path, sha256, meta_json FROM assets WHERE content_id = ? AND kind = 'ai_video'
       AND CASE WHEN json_valid(meta_json) THEN json_extract(meta_json, '$.shot') END IS NOT NULL ORDER BY rowid DESC`, contentId,
  ).flatMap((row) => {
    const shot = parseJson(row.meta_json, null)?.shot;
    return shot && typeof shot === 'object' ? [{ row, shot }] : [];
  });
}

/**
 * The saved shot that counts among `list` (one line's saved shots of its words now, the newest first): the newest one, but a shot this app made only when it
 * shows `action` ('word' | 'repair' | 'object' | 'gauge' | 'compare', choiceNow; null = not known: any), and for a gauge or comparison the object `key`. A file he chose counts only while it is the newest:
 * it never comes back for a shot that does not fit.
 */
export const savedFor = (list, action, key = null) => list.find(({ shot }, i) => {
  if (shot.origin?.route !== '3d-kit') return i === 0;
  if (action === null) return true;
  if (OBJECT_ACTIONS.includes(action)) return shot.origin.template === TEMPLATES[action] && shot.origin.objectKey === key;
  const objectShot = OBJECT_ACTIONS.some((a) => TEMPLATES[a] === shot.origin.template); // a gauge or comparison is neither Word nor Repair
  return !objectShot && ['repair', 'object'].every((a) => (shot.origin.template === TEMPLATES[a]) === (action === a));
});

const OTHER_CHOICE = Object.freeze({ verdict: 'stale', reason: 'wrong_action' });

/**
 * The saved shot of this line that is read: the newest one of the words the line has now, else (for its verdict only) the newest of the line.
 * { verdict, current }: the reader's verdict ({ verdict, reason }, null when the line has no saved shot), and whether that shot is of the words now.
 * A saved shot of these words that shows the other choice (Word, Repair, a gauge or a comparison, or another object) is stale: wrong_action.
 */
function savedOf(saved, { contentId, lineId, textHash, seconds, action, objectKey }) {
  const mine = saved.filter((s) => s.shot.line?.contentId === contentId && s.shot.line?.lineId === lineId && fitsLook('3d', s.shot)); // a drawing he chose for a Paper line is not this line's
  const ofWords = mine.filter((s) => s.shot.line.textHash === textHash);
  const fits = savedFor(ofWords, action, objectKey);
  if (ofWords.length && !fits) return { verdict: OTHER_CHOICE, current: false };
  const found = fits ?? mine[0];
  if (!found) return { verdict: null, current: false };
  const sound = found.shot.origin?.template === 'repair3d' ? (found.shot.sound?.stemSha256 ? 'saved' : 'none') : null;
  const verdict = readShot(found.shot, { contentId, textHash, secondsWanted: shotSeconds(seconds), file: recordedFacts(found.row.path, found.shot.master, found.row.sha256) });
  return { verdict, current: found.shot.line.textHash === textHash, sound };
}

const masterOf = (found, { current, sound = null }) => Object.freeze({
  ...(current ? (sound ? { sound } : {}) : found.sound ? { sound: found.sound } : {}), // a Repair shot's sound: the saved shot's (saved, none) or the job's (ready, fallback, silent)
  state: current ? 'saved' : found.state, // a saved shot of the words now wins over the job state; its verdict says whether it still fits. A shot of other words does not
  position: found.position ?? null, progress: found.progress ?? null, bytes: found.bytes ?? null, error: found.error ?? null, jobId: found.jobId ?? null, // the master job the state comes from (null: none)
});

export function withThreeDStates(db, shots, { contentId, versionId, lines, minutesFor, scratchDir, settings, root }) {
  if (typeof versionId !== 'string' || !versionId) return Object.freeze([...shots]);
  const hashOf = new Map(lines.map((l) => [l.lineId, l.textHash]));
  const secondsOf = new Map(lines.map((l) => [l.lineId, l.seconds ?? null])); // the line's length now (make-state lineTiming)
  if (!shots.some((s) => s.look === '3d')) return Object.freeze([...shots]);
  const folder = scratchDir ?? scratchDirOf(settings);
  const known = { jobs: threeDJobs(db, contentId, { root }), queue: heavyQueue(db), previewThere: (row) => previewThere(row, folder), masterThere: (row) => masterThere(row, folder) };
  const promotion = settings?.engineReels?.shotPromotion === true; // the switch: with it off a line gains `saved` only (when it has a saved shot) and never `master`
  let saved = null;
  const savedList = () => (saved ??= savedShots(db, contentId)); // read once, and only for a video that has a 3D line
  return Object.freeze(shots.map((shot) => {
    if (shot.look !== '3d') return shot;
    const key = { contentId, versionId, lineId: shot.lineId, look: '3d', textHash: hashOf.get(shot.lineId) };
    const found = threeD.status(db, key, known);
    if (found.state === 'none') return shot; // no preview of these words: the line looks as it did (a saved shot of other words is not shown)
    const { state, progress, position, ahead, previewUrl, seconds, error } = found;
    const fresh = state === 'ready' ? { fresh: freshness(seconds, secondsOf.get(shot.lineId)) } : {};
    const { action = null, key: objectKey = null } = choiceNow(known.jobs, key) ?? {};
    const row = { ...shot, state, progress, position, ahead, previewUrl, seconds, error, ...fresh, ...(action && action !== 'word' ? { action } : {}), minutesLeft: state === 'making' ? minutesFor(shot.look, shot.lineId) : null };
    const mine = savedOf(savedList(), { contentId, lineId: shot.lineId, textHash: key.textHash, seconds: secondsOf.get(shot.lineId), action, objectKey });
    // Switch off: only `saved`, and only for a line that has a saved shot (any words); no `master`. The screen reads "saved present, master absent" as the switch-off case.
    if (!promotion) return Object.freeze(mine.verdict ? { ...row, saved: mine.verdict } : row);
    return Object.freeze({ ...row, master: masterOf(threeD.status(db, key, { ...known, mode: 'master' }), mine), saved: mine.verdict });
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
