// P07 C3: a 3D line goes into the video only with a saved full-size shot (P06 C1) that the reader of the manifest accepts for this line, this video,
// these words and this voice length. The saved shot is an ordinary `ai_video` row, so the video plays it as an AI clip (apply-looks.js).
//   masterReady(db, contentId, lines, settings) -> frozen { lineId: boolean }   for the 3D lines and the Paper lines (a drawing he chose); {} with the switch engineReels.shotPromotion off.
//     For the screen: the place and the size of the file are looked at, nothing is hashed (the verdict of the manifest as it was saved).
//   verifiedMasters(db, contentId, lines, settings, { capMs, probeWith }?) -> frozen { lineId: { assetId, prompt, show, path, stamp, textHash } }   async
//     For Apply, BEFORE its transaction: the file is hashed again (chunked, capped: 409 hash_cap), judged by the reader, and its stamp { bytes, mtimeMs } kept.
//     `path` is the real path that was hashed (the stamp is compared on it later). The manifest's size and sha256 are compared before the file is probed.
//     A file that is gone by then is no master for its line; any other file error is 409 file_unreadable ("The file could not be read.", hint "Try again.").
//   shotSwitchOn(settings) -> boolean   Settings, Reel engine, "Save finished 3D shots": without it no saved shot goes into a video
//   assertMastersHold(db, contentId, version, masters)   INSIDE the transaction: database statements, the path of the row resolved as verifyMaster resolved it
//     (clip-files.js clipPath) and one statSync per master, no file is read or hashed; the asset row is still there and still names the file that was hashed,
//     the line has the words it had, and the file still has its stamp (else 409 file_changed, nothing is written)
// `lines` = [{ lineId, look, textHash, seconds, spoken?, block? }] (seconds, spoken = line-seconds.js lineTiming, as make-state's shotLines; block = shot-blocks.js: no saved shot is read for it).
// A shot saved at the length of the words alone (`spoken`) goes in as before and plays as an ordinary clip; the screen says it is not the length of the line.
// Only the newest saved shot of a line's words counts; on a 3D line, one that shows the choice the line has now (Word or Repair: three-d-rows.js savedFor).
import { AppError, conflict } from '../core/errors.js';
import { clipPath } from './clip-files.js';
import { shotSeconds } from './line-seconds.js';
import { fitsLook, readShot, takesShot } from './shot-manifest.js';
import { HASH_CAP_MS, recordedFacts, sameStamp, verifyMaster } from './shot-master.js';
import { lineHash } from './text-hash.js';
import { choiceNow, threeDJobs } from './three-d-jobs.js';
import { savedFor, savedShots } from './three-d-rows.js';

const EMPTY = Object.freeze({});
const SHOW = 'full'; // a master is 9:16, so it plays full screen, as an AI clip made 9:16
const PROMPT = '3D shot made in this app'; // the package keeps what an AI clip was made from; a master was made from the line's words by the app
const PICK_PROMPT = Object.freeze({ 'stage-range': 'A clip from one of your own reels', 'riso-still': 'A finished Paper drawing you chose', 'riso-segment': 'A finished Paper drawing clip you chose' }); // a shot he chose, not made here
const NOUN = Object.freeze({ [PROMPT]: '3D shot', 'A clip from one of your own reels': 'clip', 'A finished Paper drawing you chose': 'drawing', 'A finished Paper drawing clip you chose': 'drawing' }); // what the creator calls it, by what the package keeps it as
const fileChanged = () => new AppError('file_changed', 'The file changed.', { status: 409, hint: 'Try again.' });
const unreadable = () => new AppError('file_unreadable', 'The file could not be read.', { status: 409, hint: 'Try again.' }); // the words of hash_cap: the same fix
const isGone = (err) => err?.code === 'ENOENT' || err?.code === 'ENOTDIR';

/** What a saved shot is called on screen: '3D shot', 'clip' or 'drawing'; one word for several kinds, 'shot' (the masters of one Apply). */
export const shotNoun = (masters) => { const words = new Set(masters.map((m) => NOUN[m.prompt] ?? 'shot')); return words.size === 1 ? [...words][0] : 'shot'; };

export const shotSwitchOn = (settings) => settings?.engineReels?.shotPromotion === true;

/** The 3D lines (and the Paper lines with a drawing he chose) that have a saved shot of the words they have now: [{ line, found: { row, shot } }]. A line with a `block` (shot-blocks.js) has none: nothing of it is read or hashed. */
function candidates(db, contentId, lines) {
  const mine = lines.filter((l) => takesShot(l.look) && !l.block);
  if (!mine.length) return [];
  const saved = savedShots(db, contentId); // the newest first
  const jobs = saved.length ? threeDJobs(db, contentId) : [];
  return mine.flatMap((line) => {
    const found = savedShotFor(saved, jobs, contentId, line);
    return found ? [{ line, found }] : [];
  });
}

/** The saved shot of the words the line has now that goes into the video, or undefined. `saved` = savedShots, `jobs` = threeDJobs. */
export function savedShotFor(saved, jobs, contentId, line) {
  const list = saved.filter((s) => s.shot.line?.contentId === contentId && s.shot.line?.lineId === line.lineId && s.shot.line?.textHash === line.textHash && fitsLook(line.look, s.shot));
  const choice = choiceNow(jobs, line);
  return savedFor(list, choice?.action ?? null, choice?.key ?? null);
}

const judge = (contentId, { line, found }, file) => [line.seconds, line.spoken].some((s) => s !== undefined
  && readShot(found.shot, { contentId, textHash: line.textHash, secondsWanted: shotSeconds(s), file }).verdict === 'verified');

export function masterReady(db, contentId, lines, settings) {
  if (!shotSwitchOn(settings)) return EMPTY;
  const withShot = new Map(candidates(db, contentId, lines).map((c) => [c.line.lineId, c]));
  const ready = lines.filter((l) => l.look === '3d' || withShot.has(l.lineId)).map((line) => {
    const c = withShot.get(line.lineId);
    return [line.lineId, Boolean(c) && judge(contentId, c, recordedFacts(c.found.row.path, c.found.shot.master, c.found.row.sha256))];
  });
  return Object.freeze(Object.fromEntries(ready));
}

/** The facts of one saved shot's file, hashed again: null when the file is gone by now; an AppError (hash_cap) as it is; any other file error is file_unreadable. */
async function factsOf({ found }, { capMs, probeWith }) {
  const m = found.shot?.master;
  const expect = Number.isFinite(m?.bytes) && typeof m?.sha256 === 'string' ? { bytes: m.bytes, sha256: m.sha256 } : null; // no facts to compare: all is read and the reader says why
  try {
    return await verifyMaster(found.row.path, { capMs, expect, probeWith });
  } catch (err) {
    if (err instanceof AppError) throw err;
    if (isGone(err)) return null;
    throw unreadable();
  }
}

export async function verifiedMasters(db, contentId, lines, settings, { capMs = HASH_CAP_MS, probeWith } = {}) {
  if (!shotSwitchOn(settings)) return EMPTY;
  const out = {};
  for (const c of candidates(db, contentId, lines)) { // one after the other: a hash of a full-size shot is the heavy part, and each has its own cap
    const facts = await factsOf(c, { capMs, probeWith });
    if (!facts || !judge(contentId, c, facts)) continue;
    out[c.line.lineId] = Object.freeze({ assetId: c.found.row.id, prompt: PICK_PROMPT[c.found.shot.origin?.route] ?? PROMPT, show: SHOW, path: facts.path, stamp: facts.stamp, textHash: c.line.textHash });
  }
  return Object.freeze(out);
}

export function assertMastersHold(db, contentId, version, masters) {
  for (const [lineId, master] of Object.entries(masters)) {
    const scene = version.package.scenes.find((s) => s.id === lineId);
    const row = db.get("SELECT path FROM assets WHERE id = ? AND content_id = ? AND kind = 'ai_video'", master.assetId, contentId);
    if (!scene || !row || lineHash(scene.narration) !== master.textHash) throw conflict('The script changed while the looks were checked. Reload.', 'Reload the page to see the latest looks.');
    if (clipPath(row.path) !== master.path) throw fileChanged(); // the row now points to another file than the one that was hashed (the same real path as verifyMaster's)
    if (!sameStamp(master.path, master.stamp)) throw fileChanged(); // a changed file, or a drive that dropped: the one statSync
  }
}
