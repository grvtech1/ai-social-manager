// Wave I item 2: carry the chosen cover from the previous render of a content item to a new render.
//
// Two strategies:
//   Designed  (cover_choice_json.t is null/absent): the PNG is copied directly.
//   Frame-based (t is set): extract a thumbnail at the same timestamp from the new video,
//     compute a 56-bit dHash on both, and accept if Hamming distance < DHASH_THRESHOLD.
//     Falls back to NO carry-over (the app's own auto-cover stays) if extraction fails or
//     the frames differ too much — fail closed, never guess.
//
// The new render's approval is NOT touched; he still needs to approve before publishing.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { paths } from '../config.js';
import { insideDir } from '../core/safe-paths.js';
import { nowIso, parseJson } from '../core/util.js';
import { ffmpeg } from './ffmpeg.js';
import { RUN_NAME, COVER_ID, COVER_LOOKS, newRunDir } from './covers.js';
import { realFileIn } from './cover-choice.js';

// Hamming distance below this = "same enough" frame.
const DHASH_THRESHOLD = 20;

/** A path is safe only if it is an existing regular file inside `root`. Returns the real path or null. */
function safeFile(root, file) {
  return realFileIn(root, file);
}

/**
 * Extract a single 8×8 greyscale thumbnail from `videoPath` at `t` seconds.
 * Returns a 64-element Uint8Array of pixel intensities, or null on any error.
 * The temp frame is written to os.tmpdir() so it cannot be a symlink into the media tree.
 */
async function thumbnailAt(videoPath, t, { ffmpegFn = ffmpeg } = {}) {
  // Unique per call: the old and new frames are extracted in parallel, and a shared name (pid + millisecond) let
  // one call overwrite or delete the other's frame, so two different videos could compare as the same frame.
  const tmp = path.join(tmpdir(), `dh-${process.pid}-${randomUUID()}.raw`);
  try {
    await ffmpegFn([
      '-protocol_whitelist', 'file',
      '-ss', String(t),
      '-i', videoPath,
      '-frames:v', '1',
      '-vf', 'scale=8:8:force_original_aspect_ratio=disable,format=gray',
      '-f', 'rawvideo',
      '-pix_fmt', 'gray',
      tmp,
    ], { timeoutMs: 10_000 });
    const data = fs.readFileSync(tmp);
    // Expect exactly 64 bytes (8×8 grey).
    if (data.length !== 64) return null;
    return new Uint8Array(data);
  } catch {
    return null;
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/**
 * dHash: 56-bit hash as BigInt (8 rows × 7 column-pair comparisons).
 * Compares each pixel to the one to its right.
 * Input: Uint8Array(64) for an 8×8 image.
 */
function dhash(pixels) {
  let h = 0n;
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 7; col++) {
      const idx = row * 8 + col;
      h = (h << 1n) | (pixels[idx] > pixels[idx + 1] ? 1n : 0n);
    }
  }
  return h;
}

/** Hamming distance between two BigInt bit-vectors. */
function hammingDistance(a, b) {
  let diff = a ^ b;
  let count = 0;
  while (diff) {
    count += Number(diff & 1n);
    diff >>= 1n;
  }
  return count;
}

/**
 * Carry the chosen cover from the previous succeeded render of `contentId` to `newRenderId`.
 *
 * @param {object} db
 * @param {string} contentId
 * @param {string} newRenderId
 * @param {object} [opts]
 * @param {Function} [opts.ffmpegFn]  - injectable FFmpeg runner for tests
 * @returns {{ carried: boolean, fromRenderId?: string, method?: 'copy'|'frame', noMatch?: boolean }}
 */
export async function carryOverCover(db, contentId, newRenderId, { ffmpegFn = ffmpeg } = {}) {
  const newRender = db.get('SELECT * FROM renders WHERE id = ?', newRenderId);
  if (!newRender || newRender.status !== 'succeeded') return { carried: false };

  // If the new render already has a chosen cover, do not overwrite.
  if (parseJson(newRender.cover_choice_json, null)) return { carried: false };

  // Find the most recent previous succeeded render for this content item that had a cover choice.
  const prev = db.get(
    `SELECT * FROM renders
     WHERE content_id = ? AND id != ? AND status = 'succeeded' AND cover_choice_json IS NOT NULL
     ORDER BY finished_at DESC LIMIT 1`,
    contentId, newRenderId,
  );
  if (!prev) return { carried: false };

  const choice = parseJson(prev.cover_choice_json, null);
  if (!choice || !RUN_NAME.test(String(choice.run ?? '')) || !COVER_ID.test(String(choice.id ?? '')) || !COVER_LOOKS.includes(choice.look)) {
    return { carried: false };
  }

  // Safety: verify prev.dir is inside paths.media before passing paths to FFmpeg.
  if (!prev.dir || !insideDir(paths.media, prev.dir)) return { carried: false };
  if (!newRender.dir || !insideDir(paths.media, newRender.dir)) return { carried: false };

  // Verify the old cover file still exists and is inside the media tree.
  const oldFile = safeFile(path.join(prev.dir, 'covers'), path.join(prev.dir, 'covers', choice.run, `cover-${choice.id}-${choice.look}.png`));
  if (!oldFile) return { carried: false };

  const frameTime = typeof choice.t === 'number' && choice.t >= 0 ? choice.t : null;

  if (frameTime !== null) {
    // Resolve video paths through realFileIn before handing to FFmpeg.
    const oldVideo = realFileIn(paths.media, prev.video_path);
    const newVideo = realFileIn(paths.media, newRender.video_path);
    if (!oldVideo || !newVideo) return { carried: false };

    const [oldPixels, newPixels] = await Promise.all([
      thumbnailAt(oldVideo, frameTime, { ffmpegFn }),
      thumbnailAt(newVideo, frameTime, { ffmpegFn }),
    ]);

    // Fail closed: if extraction failed for either frame, do not carry over.
    if (!oldPixels || !newPixels) return { carried: false };

    const dist = hammingDistance(dhash(oldPixels), dhash(newPixels));
    if (dist >= DHASH_THRESHOLD) {
      // Frames differ too much — the video structure changed; don't carry over.
      return { carried: false, noMatch: true };
    }
  }

  // Target directory for the carried cover — use newRunDir so the name passes RUN_NAME.
  const { name: runName, dir: carriedDir } = newRunDir(newRender.dir);
  const destFile = path.join(carriedDir, `cover-${choice.id}-${choice.look}.png`);

  // Copy the PNG to the new render's covers dir (atomic write: tmp → rename).
  const tmp = `${destFile}.${process.pid}-${Date.now()}.part`;
  try {
    fs.copyFileSync(oldFile, tmp);
    fs.renameSync(tmp, destFile);
  } finally {
    fs.rmSync(tmp, { force: true });
  }

  // Record the carry-over on the new render row only when no cover was set in the ~20 s
  // FFmpeg window between succeeded and this async call (render.js does not await this).
  const newChoice = { ...choice, run: runName, carriedFrom: prev.id, carriedAt: nowIso() };
  const update = db.run(
    'UPDATE renders SET cover_choice_json = ?, cover_carried_from = ? WHERE id = ? AND cover_choice_json IS NULL',
    JSON.stringify(newChoice), prev.id, newRenderId,
  );
  if (!update?.changes) {
    // A cover was picked during the window — discard our copy.
    fs.rmSync(carriedDir, { recursive: true, force: true });
    return { carried: false };
  }

  // Set cover_path from what chosenCover() would find (validates the run name and file).
  const { chosenCover } = await import('./cover-choice.js');
  const refreshed = db.get('SELECT * FROM renders WHERE id = ?', newRenderId);
  const chosen = chosenCover(refreshed);
  if (chosen) {
    db.run('UPDATE renders SET cover_path = ? WHERE id = ?', chosen.file, newRenderId);
  }

  db.audit('system', 'cover.carry', newRenderId, { fromRenderId: prev.id, method: frameTime !== null ? 'frame' : 'copy', run: runName });

  return {
    carried: true,
    fromRenderId: prev.id,
    method: frameTime !== null ? 'frame' : 'copy',
  };
}
