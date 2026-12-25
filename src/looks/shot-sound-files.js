// The sound pair of a saved repair shot (P07), the file work of src/looks/shot-promote.js. The pair is the stem <id>.stem.wav and its receipt <id>.sfx-receipt.json, beside <id>.mp4 in the uploads
// folder (src/media/shot-stem.js reads the stem by that name). The pair the engine job made sits in <scratch>/<reel id>/make/sound/<job id>/ (sfx_dry.wav, sfx-receipt.json).
//   soundNamesOf(uploads, id) -> { stem, receipt, parts } the final names and the two .part names of one asset
//   stageSound({ scratch, result, jobId, seconds, names, capMs, copy? }) -> frozen { sound: { stemSha256, receiptSha256 }, events, stamps: { stem, receipt } }
//     Copies both files to .part names (exclusive create), hashes the COPIES, checks them again with the same check the job used (shot-sound-check.js) against what the job's result says, then renames
//     them to their final names. It throws (and leaves no file of the pair) on anything else: the caller then saves the picture without sound. Nothing here reads the source twice: what is judged is the copy.
//   removeSound(names) -> removes the pair (final and .part names) of this attempt; a failure to remove is not an error
// A source must be a plain file (no link, no second name, not a folder) inside the scratch folder, of a size the check allows.
import fs from 'node:fs';
import path from 'node:path';
import { repairCuesAt } from '../reels/shot-repair-cues.js';
import { SOUND_LIMITS, checkSoundPair } from '../reels/shot-sound-check.js';
import { HASH_CAP_MS, hashFile } from './shot-master.js';

export const SOUND_FOLDER = 'sound';
const JOB_ID = /^[A-Za-z0-9_-]{1,64}$/;
const SOURCE = Object.freeze({ wav: 'sfx_dry.wav', receipt: 'sfx-receipt.json' });
const HEX = /^[0-9a-f]{64}$/;
const outside = (rel) => rel === '' || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);
const no = (why) => new Error(`The sound pair is not usable: ${why}.`);

export function soundNamesOf(uploads, id) {
  const stem = path.join(uploads, `${id}.stem.wav`);
  const receipt = path.join(uploads, `${id}.sfx-receipt.json`);
  return Object.freeze({ stem, receipt, parts: Object.freeze([`${stem}.part`, `${receipt}.part`]) });
}

/** The real path of a source file, when it is a plain file with one name inside `root` and not bigger than `cap`. */
function sourceOf(file, root, cap) {
  const real = fs.realpathSync.native(file);
  if (outside(path.relative(fs.realpathSync.native(root), real))) throw no('a file is outside the engine folder');
  const st = fs.lstatSync(real);
  if (!st.isFile() || st.isSymbolicLink() || st.nlink !== 1) throw no('a file is not a plain file');
  if (st.size > cap) throw no('a file is too big');
  return real;
}

export function removeSound(names) {
  for (const file of [...names.parts, names.stem, names.receipt]) {
    try {
      fs.rmSync(file, { force: true, maxRetries: 3, retryDelay: 50 });
    } catch { /* a locked file is left; it is this attempt's own and has no row */ }
  }
}

export async function stageSound({ scratch, result, jobId, seconds, names, capMs = HASH_CAP_MS }) {
  const named = result?.sound;
  const ok = result?.template === 'repair3d' && ['ready', 'fallback'].includes(result.soundState) && HEX.test(named?.stemSha256 ?? '') && HEX.test(named?.receiptSha256 ?? '')
    && Number.isInteger(result.seatFrame) && JOB_ID.test(jobId ?? '') && Number.isFinite(seconds);
  if (!ok) throw no('the job did not make one');
  const dir = path.join(scratch, result.reelId, 'make', SOUND_FOLDER, jobId);
  const from = { wav: sourceOf(path.join(dir, SOURCE.wav), scratch, SOUND_LIMITS.wavBytes), receipt: sourceOf(path.join(dir, SOURCE.receipt), scratch, SOUND_LIMITS.receiptBytes) };
  const [stemPart, receiptPart] = names.parts;
  try {
    fs.mkdirSync(path.dirname(names.stem), { recursive: true });
    await fs.promises.copyFile(from.wav, stemPart, fs.constants.COPYFILE_EXCL);
    await fs.promises.copyFile(from.receipt, receiptPart, fs.constants.COPYFILE_EXCL);
    const stem = await hashFile(stemPart, { capMs });
    const receipt = await hashFile(receiptPart, { capMs });
    if (stem.sha256 !== named.stemSha256 || receipt.sha256 !== named.receiptSha256) throw no('a file is not the one the job made');
    const asked = repairCuesAt({ durationS: seconds, seatFrame: result.seatFrame });
    const checked = checkSoundPair({ wav: fs.readFileSync(stemPart), receipt: fs.readFileSync(receiptPart), asked });
    if (checked.stemSha256 !== stem.sha256 || checked.receiptSha256 !== receipt.sha256) throw no('a file changed while it was checked');
    fs.renameSync(stemPart, names.stem);
    fs.renameSync(receiptPart, names.receipt);
    return Object.freeze({ sound: Object.freeze({ stemSha256: checked.stemSha256, receiptSha256: checked.receiptSha256 }), events: checked.events, stamps: Object.freeze({ stem: stem.stamp, receipt: receipt.stamp }) });
  } catch (err) {
    removeSound(names);
    throw err;
  }
}
