// The facts of a full-size shot file (P06 contract A/C1), gathered the way the reader of the manifest (shot-manifest.js) takes them.
//   verifyMaster(file, { root, capMs, expect, probeWith }?) -> frozen { where, path, bytes, sha256, width, height, hasAudio, durationS, stamp: { bytes, mtimeMs } | null }
//     where: 'ok' (a real .mp4 inside `root`) | 'outside' | 'missing'. A file that is not 'ok' has no path, no hash and no stamp.
//     `path` is the REAL path the folder check resolved: the stamp, the hash and the probe all read that one path (never `file` again), and the
//     caller keeps it to compare the stamp later.
//     It never throws for a file that is missing, outside or cannot be probed (the facts say so, the reader judges); it throws only the
//     `hash_cap` refusal: the hash is worked out in chunks, async, and is stopped when it takes longer than `capMs` (default HASH_CAP_MS), also when
//     the drive stops answering. (A file that goes away or fails between the check and the read throws the plain file error: the caller decides.)
//     `expect` = { bytes, sha256 } of the manifest: the size is compared first, then the hash, and a file that does not match is not probed (its facts
//     carry what was read and no picture facts, so the reader says wrong_size or digest_mismatch). Without it everything is read, as for a staged file.
//     The probe reads MP4 only (probeMp4). `probeWith` replaces it in tests.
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
import { probeMp4 } from '../media/ffmpeg.js';
import { clipPath } from './clip-files.js';
import { probeFacts } from './shot-manifest.js';

export const HASH_CAP_MS = 1000; // 5 x 3.2 ms/MB x a 30 MB master = 480 ms, raised to a 1000 ms floor (plan C1)

const LEXICAL = { realpathSync: { native: (p) => p } }; // no link is followed: only the path is judged

/** Where the file is, and (when it is ok) the real path that was checked: everything that reads the file afterwards reads that path. */
function placeOf(file, root) {
  if (clipPath(file, { root, fsApi: LEXICAL }) === null) return { where: 'outside', real: null };
  const real = clipPath(file, { root });
  if (real !== null) return { where: 'ok', real };
  return { where: fs.existsSync(file) ? 'outside' : 'missing', real: null }; // inside by its path: a real path that leads out of the folder is outside; nothing there is missing
}

export const whereOf = (file, root) => placeOf(file, root).where;

const tooSlow = () => new AppError('hash_cap', 'The file could not be read.', { status: 409, hint: 'Try again.' });

/** One file's size and modified time, as they are now. */
const stampOf = (file) => {
  const st = fs.statSync(file);
  return Object.freeze({ bytes: st.size, mtimeMs: st.mtimeMs });
};

/**
 * sha256 of the file in chunks. The cap is checked after every chunk (also the last), so a cap of 0 stops at any disk speed; and a timer of the same
 * length closes the stream, so a drive that stops answering gives the refusal at the cap and not a request that never ends.
 */
async function hashChunks(file, capMs) {
  const start = performance.now();
  const hash = crypto.createHash('sha256');
  const stream = fs.createReadStream(file);
  let timer = null;
  const stalled = new Promise((_, reject) => {
    timer = setTimeout(() => {
      stream.destroy();
      reject(tooSlow());
    }, capMs);
  });
  const read = (async () => {
    let chunks = 0;
    for await (const chunk of stream) {
      hash.update(chunk);
      chunks += 1;
      if (performance.now() - start >= capMs) throw tooSlow();
    }
    if (chunks === 0 && performance.now() - start >= capMs) throw tooSlow();
    return hash.digest('hex');
  })();
  try {
    return await Promise.race([read, stalled]);
  } finally {
    clearTimeout(timer);
    stream.destroy();
  }
}

export async function hashFile(file, { capMs = HASH_CAP_MS } = {}) {
  const stamp = stampOf(file); // before the hash: a change made while it runs is seen by the stamp compare
  const sha256 = await hashChunks(file, capMs);
  return Object.freeze({ bytes: stamp.bytes, sha256, stamp });
}

export async function verifyMaster(file, { root, capMs = HASH_CAP_MS, expect = null, probeWith = probeMp4 } = {}) {
  const { where, real } = placeOf(file, root);
  if (where !== 'ok') return Object.freeze({ where, path: null, bytes: null, sha256: null, ...probeFacts(null), stamp: null });
  const stamp = stampOf(real); // before the hash: a change made while it runs is seen by the stamp compare
  const read = (sha256, info) => Object.freeze({ where, path: real, bytes: stamp.bytes, sha256, ...probeFacts(info), stamp });
  if (expect && stamp.bytes !== expect.bytes) return read(null, null); // a size that cannot match is not worth a hash
  const sha256 = await hashChunks(real, capMs);
  if (expect && sha256 !== expect.sha256) return read(sha256, null); // not the saved shot: it is not handed to the probe
  let info = null;
  try {
    info = await probeWith(real);
  } catch {
    info = null; // a truncated file cannot be probed: the facts are null and the reader says so
  }
  return read(sha256, info);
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
