// The facts of a full-size shot file (P06 contract A/C1), gathered the way the reader of the manifest (shot-manifest.js) takes them.
//   verifyMaster(file, { root, capMs }?) -> frozen { where, bytes, sha256, width, height, hasAudio, durationS, stamp: { bytes, mtimeMs } | null }
//     where: 'ok' (a real .mp4 inside `root`) | 'outside' | 'missing'. A file that is not 'ok' has no hash and no stamp.
//     It never throws for a file that is missing, outside or cannot be probed (the facts say so, the reader judges); it throws only the
//     `hash_cap` refusal: the hash is worked out in chunks, async, and is stopped when it takes longer than `capMs` (default HASH_CAP_MS).
//   hashFile(file, { capMs }?) -> { bytes, sha256, stamp }   the same chunked, capped hash for a file already known to be ours (a staged copy)
//   sameStamp(file, stamp) -> boolean   one statSync: true only when the file still has the size and modified time of `stamp`; false on any error, never throws
//   sizeOf(file) -> bytes | null   one statSync: the size of the file now, null on any error, never throws
//   whereOf(file, root) -> 'ok' | 'outside' | 'missing'
//   recordedFacts(file, master, sha256, root?) -> the facts of a SAVED shot for the Make screen without hashing it again: the place and the size are looked
//     at now, the rest is what was recorded when it was saved (the Apply step hashes the file again before it uses it)
import crypto from 'node:crypto';
import fs from 'node:fs';
import { performance } from 'node:perf_hooks';
import { AppError } from '../core/errors.js';
import { probe } from '../media/ffmpeg.js';
import { clipPath } from './clip-files.js';
import { probeFacts } from './shot-manifest.js';

export const HASH_CAP_MS = 1000; // 5 x 3.2 ms/MB x a 30 MB master = 480 ms, raised to a 1000 ms floor (plan C1)

const LEXICAL = { realpathSync: { native: (p) => p } }; // no link is followed: only the path is judged

export function whereOf(file, root) {
  if (clipPath(file, { root, fsApi: LEXICAL }) === null) return 'outside';
  if (clipPath(file, { root }) !== null) return 'ok';
  return fs.existsSync(file) ? 'outside' : 'missing'; // inside by its path: a real path that leads out of the folder is outside; nothing there is missing
}

const tooSlow = () => new AppError('hash_cap', 'The file could not be read.', { status: 409, hint: 'Try again.' });

/** One file's size and modified time, as they are now. */
const stampOf = (file) => {
  const st = fs.statSync(file);
  return Object.freeze({ bytes: st.size, mtimeMs: st.mtimeMs });
};

/** sha256 of the file in chunks; the cap is checked after every chunk (also the last), so a cap of 0 stops at any disk speed. */
async function hashChunks(file, capMs) {
  const start = performance.now();
  const hash = crypto.createHash('sha256');
  let chunks = 0;
  for await (const chunk of fs.createReadStream(file)) {
    hash.update(chunk);
    chunks += 1;
    if (performance.now() - start >= capMs) throw tooSlow();
  }
  if (chunks === 0 && performance.now() - start >= capMs) throw tooSlow();
  return hash.digest('hex');
}

export async function hashFile(file, { capMs = HASH_CAP_MS } = {}) {
  const stamp = stampOf(file); // before the hash: a change made while it runs is seen by the stamp compare
  const sha256 = await hashChunks(file, capMs);
  return Object.freeze({ bytes: stamp.bytes, sha256, stamp });
}

export async function verifyMaster(file, { root, capMs = HASH_CAP_MS } = {}) {
  const where = whereOf(file, root);
  if (where !== 'ok') return Object.freeze({ where, bytes: null, sha256: null, ...probeFacts(null), stamp: null });
  const { bytes, sha256, stamp } = await hashFile(file, { capMs });
  let info = null;
  try {
    info = await probe(file);
  } catch {
    info = null; // a truncated file cannot be probed: the facts are null and the reader says so
  }
  return Object.freeze({ where, bytes, sha256, ...probeFacts(info), stamp });
}

/** The size of the file now, or null when it cannot be looked at (gone, or a drive that dropped): one statSync, so it may be called inside a transaction. */
export function sizeOf(file) {
  try {
    return fs.statSync(file).size;
  } catch {
    return null;
  }
}

export function sameStamp(file, stamp) {
  try {
    const now = stampOf(file);
    return now.bytes === stamp?.bytes && now.mtimeMs === stamp?.mtimeMs;
  } catch {
    return false;
  }
}

export function recordedFacts(file, master, sha256, root) {
  const where = whereOf(file, root);
  if (where !== 'ok') return Object.freeze({ where, bytes: null, sha256: null, ...probeFacts(null) });
  let bytes = null;
  try {
    bytes = fs.statSync(file).size;
  } catch {
    return Object.freeze({ where: 'missing', bytes: null, sha256: null, ...probeFacts(null) });
  }
  return Object.freeze({ where, bytes, sha256: sha256 ?? null, width: master?.width ?? null, height: master?.height ?? null, hasAudio: master?.hasAudio ?? null, durationS: master?.durationS ?? null });
}
