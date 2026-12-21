// A saved 3D shot in the render (P07 S10): how it is played, and its sound.
//
// The picture. A master is played exactly (never slowed, bounced or looped) only when its file is the length of its beat to within one
// frame either way; any other length (a voice longer than the estimate Apply judged, an editor-trimmed copy) plays as an ordinary AI clip
// with one plain line in the log.
//
// The sound. The render drops a clip's own audio (-an), so a master plays silent and its sound travels as a stem: <uploads>/<assetId>.stem.wav,
// next to the master, named from the asset id only. It is used when the shot's manifest names it (sound.stemSha256, 64 hex), the file is a
// stem-sized file (at most 64 MiB) with exactly that sha256, and the sound effects are on; anything else leaves the shot silent, as before,
// with one plain line in the log (never a path). Only this consumer exists: no job of the app makes a stem yet.
// The stem is copied into the render's work folder FIRST (at most 64 MiB, at most 20 s), and the hash of the COPY is the one compared with the
// manifest's: the file the final mix reads is the file that was checked, whatever happens to the original meanwhile. Whatever sits at the copy's
// place is removed first (a link is removed, never followed) and the copy is opened with 'wx'. A copy whose hash matches is then probed: it must
// hold an audio stream and be longer than 0 and at most MAX_STEM_SECONDS long, since a matching hash alone does not make a playable file.
// Whatever goes wrong (missing, busy, no permission, too big, too slow, another hash, not playable) is one plain line and a shot without sound;
// it never fails the render.
//   shotPlay(asset, { duration, sfxOn, log, dir, name }) -> { exact, stem }: whether to play it exactly, and the checked COPY inside `dir` (else null);
//                                                 plus `stemFailed: true` when a stem was wanted (sound on, exact, named, file there) and did not play
//   stemPathOf(asset)                          -> where the stem of this asset would sit, or null (an id that is not plain letters, digits, _ and -)
//   verifiedStem(asset, { dir, name, log })    -> the copy `dir/name` when the manifest names a stem and the copy matches it, else null
//   shotSoundKey({ assets, sfxOn })            -> what the render fingerprint holds about the sound of a video's saved shots (null when it has none)
//   storedFingerprint(fingerprint, stemFailed) -> the fingerprint a render is filed under: its own, or (a wanted stem did not play) one the same
//                                                 inputs never give later, so the next export renders again instead of reusing a silent file
//   stemSounds(stems)                          -> the `sounds[]` entries of finalMux for [{ file, start, dur }] (files already in the work folder), at
//                                                 their scene start, cut to the scene's length `dur`
import fs from 'node:fs';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { sha256, sha256File } from '../core/util.js';
import { exactFor, exactOf, stemShaOf } from '../looks/shot-manifest.js';
import { probe } from './ffmpeg.js';

const ASSET_ID = /^[A-Za-z0-9_-]{1,64}$/;
const COPY_NAME = /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,63}$/; // a plain file name: no folder, never '.' or '..'
export const MAX_STEM_BYTES = 64 * 1024 * 1024; // a stem is a few MB; anything bigger is not read
export const STEM_COPY_TIMEOUT_MS = 20_000; // the copy of a stem has this long
export const MAX_STEM_SECONDS = 60; // a stem is a few seconds; a longer one is not what the manifest meant
const NOT_EXACT = Object.freeze({ exact: false, stem: null });

export function stemPathOf(asset) {
  if (typeof asset?.id !== 'string' || !ASSET_ID.test(asset.id) || typeof asset.path !== 'string' || !asset.path) return null;
  return path.join(path.dirname(asset.path), `${asset.id}.stem.wav`);
}

const statOf = (file) => {
  try {
    const stat = fs.statSync(file);
    return stat.isFile() ? stat : null;
  } catch {
    return null;
  }
};

const WHY = Object.freeze({
  missing: 'the sound file is missing',
  big: 'the sound file is too big',
  unreadable: 'the sound file could not be read',
  other: 'the sound file is not the one saved with the shot',
});

class StemTooBig extends Error {}

/** Passes the bytes on and stops the copy as soon as more than `maxBytes` have gone through. */
function capped(maxBytes) {
  let seen = 0;
  return new Transform({
    transform(chunk, _encoding, done) {
      seen += chunk.length;
      done(seen > maxBytes ? new StemTooBig('over the limit') : null, chunk);
    },
  });
}

/**
 * Copies `from` to `to`: at most `maxBytes` (it reads one byte more, to know), within `timeoutMs`. Rejects when it cannot; the caller removes `to`.
 * Whatever is at `to` goes first (a link is removed, never its target) and `to` is opened with 'wx', which fails if anything came back since.
 */
async function copyBounded(from, to, { maxBytes, timeoutMs, readStream, openWrite }) {
  await fs.promises.rm(to, { force: true });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs); // a plain timer: it keeps a stalled copy from ending the process unnoticed
  const out = openWrite(to, { flags: 'wx' });
  try {
    await pipeline(readStream(from, { start: 0, end: maxBytes }), capped(maxBytes), out, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
    out.destroy();
    if (!out.closed) await new Promise((resolve) => out.once('close', resolve)); // a file still being opened must not appear after it is removed
  }
}

/** Why a copy failed, as a plain sentence: it never holds a path or the text of the error. */
function whyFailed(err, from) {
  if (err instanceof StemTooBig) return WHY.big;
  if (err?.code === 'ENOENT' && !statOf(from)) return WHY.missing;
  return WHY.unreadable;
}

/** Copies the stem to `dest` and hashes the COPY: null when it is the file the manifest names, else the plain reason it is not. */
async function copyChecked(from, dest, named, limits) {
  try {
    await copyBounded(from, dest, limits);
    return (await sha256File(dest)) === named ? null : WHY.other;
  } catch (err) {
    return whyFailed(err, from);
  }
}

/** Null when the copy at `file` is a playable stem (an audio stream, a finite length over 0 and at most MAX_STEM_SECONDS), else the plain reason it is not. */
async function playableWhy(file, probeFn) {
  try {
    const info = await probeFn(file);
    const seconds = Number(info?.format?.duration);
    const audio = Array.isArray(info?.streams) && info.streams.some((s) => s?.codec_type === 'audio');
    return audio && Number.isFinite(seconds) && seconds > 0 && seconds <= MAX_STEM_SECONDS ? null : WHY.unreadable;
  } catch {
    return WHY.unreadable;
  }
}

/**
 * The stem of a saved shot, checked against its manifest: copied to `dir/name`, that copy hashed (so the file returned is the file checked) and
 * probed (a matching hash alone is not a playable file).
 * Null (and one plain line for the log, no path) when it cannot be used, for whatever reason; the copy of a refused stem is removed. Never throws.
 */
export async function verifiedStem(asset, { dir, name, log = () => {}, maxBytes = MAX_STEM_BYTES, timeoutMs = STEM_COPY_TIMEOUT_MS, readStream = fs.createReadStream, openWrite = fs.createWriteStream, probeFn = probe } = {}) {
  if (!exactOf(asset)) return null; // an ordinary clip: nothing to say
  const refuse = (why, level) => {
    log(`3D shot sound: ${why}; the shot plays without sound`, null, level);
    return null;
  };
  const named = stemShaOf(asset);
  if (!named) return refuse('the shot has no sound file');
  const file = stemPathOf(asset);
  if (!file) return refuse('the sound file cannot be found for this shot', 'warn');
  if (typeof dir !== 'string' || !dir || typeof name !== 'string' || !COPY_NAME.test(name)) return refuse(WHY.unreadable, 'warn');
  const stat = statOf(file);
  if (!stat) return refuse(WHY.missing, 'warn');
  if (stat.size > maxBytes) return refuse(WHY.big, 'warn');
  const dest = path.join(dir, name);
  const why = (await copyChecked(file, dest, named, { maxBytes, timeoutMs, readStream, openWrite })) ?? (await playableWhy(dest, probeFn));
  if (!why) return dest;
  // A copy that is not good is not left in the work folder. If even that fails, the render folder is removed with the render anyway.
  await fs.promises.rm(dest, { force: true, maxRetries: 3, retryDelay: 50 }).catch(() => {});
  return refuse(why, 'warn');
}

/**
 * How the render plays a clip of a point of `duration` seconds: { exact, stem }. An ordinary AI clip is not touched (no probe, no line).
 * A saved shot is exact when its file is the length of the beat to within one frame; else it plays as an ordinary clip, with no stem.
 * Its stem is looked at only when the sound effects are on (`sfxOn`): nothing is copied, hashed or logged with them muted. `stem` is the checked
 * COPY in `dir` named `name` (see verifiedStem; `probeFn` also probes it). `stemFailed: true` is added when a stem was wanted (named, its file there)
 * and no checked copy came out of it: the shot plays silent, and the render must not be filed as if it had played (storedFingerprint).
 */
export async function shotPlay(asset, { duration, sfxOn = false, log = () => {}, dir, name, probeFn = probe } = {}) {
  if (!exactOf(asset)) return NOT_EXACT;
  let clipSeconds = NaN;
  try {
    clipSeconds = Number((await probeFn(asset.path))?.format?.duration);
  } catch {
    clipSeconds = NaN;
  }
  if (!exactFor(asset, clipSeconds, duration)) {
    log('The saved 3D shot is not the length of this line, so it plays as an ordinary clip.', null, 'warn');
    return NOT_EXACT;
  }
  if (!sfxOn) return { exact: true, stem: null };
  const wanted = Boolean(stemShaOf(asset)) && stemFileThere(asset); // what shotSoundKey saw: a named stem with its file there
  const stem = await verifiedStem(asset, { dir, name, log, probeFn });
  return { exact: true, stem, ...(wanted && !stem ? { stemFailed: true } : {}) };
}

const stemFileThere = (asset) => {
  const file = stemPathOf(asset);
  return Boolean(file && statOf(file));
};

/**
 * What a render's fingerprint holds about the sound of the saved shots in a video (`assets`: the rows of its AI points, in scene order): null when
 * none is a saved shot, so every other video keeps its fingerprint; else { sfx, stems: [{ named, file }] }, per saved shot: the stem hash its manifest
 * names (or null) and whether the stem file is there. The file is not read here (the fingerprint is asked for often); render time checks its hash.
 */
export function shotSoundKey({ assets = [], sfxOn = false } = {}) {
  const shots = assets.filter((asset) => exactOf(asset));
  if (!shots.length) return null;
  return { sfx: Boolean(sfxOn), stems: shots.map((asset) => ({ named: stemShaOf(asset), file: stemFileThere(asset) })) };
}

/**
 * The fingerprint a render is filed under: `fingerprint` itself, or, when a wanted stem did not play (shotPlay's `stemFailed`), a hash that the same
 * inputs never give later, so the next ordinary export renders again instead of reusing the silent file. Still a sha256: it is checked on import.
 */
export const storedFingerprint = (fingerprint, stemFailed) => (stemFailed ? sha256(`${fingerprint}:3d shot sound did not play`) : fingerprint);

/** One `sounds[]` entry per stem for finalMux: the checked copy already in the work folder (finalMux reads inputs by basename), at its scene start, lead 0, cut to `dur`. */
export function stemSounds(stems) {
  return stems.map(({ file, start, dur }, i) => ({ file, lead: 0, times: [start], tag: `s${i}`, ...(dur > 0 ? { dur } : {}) }));
}
