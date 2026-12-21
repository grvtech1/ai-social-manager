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
//   shotPlay(asset, { duration, sfxOn, log })  -> { exact, stem }: whether to play it exactly, and the checked stem file (else null)
//   stemPathOf(asset)                          -> where the stem of this asset would sit, or null (an id that is not plain letters, digits, _ and -)
//   verifiedStem(asset, { log })               -> that path when the manifest names a stem and the file matches it, else null
//   shotSoundKey({ assets, sfxOn })            -> what the render fingerprint holds about the sound of a video's saved shots (null when it has none)
//   stemSounds(stems, dir)                     -> the `sounds[]` entries of finalMux for [{ file, start, dur }]: each file copied into `dir`, at its
//                                                 scene start, cut to the scene's length `dur`
import fs from 'node:fs';
import path from 'node:path';
import { sha256File } from '../core/util.js';
import { exactFor, exactOf, stemShaOf } from '../looks/shot-manifest.js';
import { probe } from './ffmpeg.js';

const ASSET_ID = /^[A-Za-z0-9_-]{1,64}$/;
export const MAX_STEM_BYTES = 64 * 1024 * 1024; // a stem is a few MB; anything bigger is not read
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

/** The stem file of a saved shot, checked against its manifest; null (and one plain line for the log) when it cannot be used. */
export async function verifiedStem(asset, { log = () => {}, maxBytes = MAX_STEM_BYTES } = {}) {
  if (!exactOf(asset)) return null; // an ordinary clip: nothing to say
  const refuse = (why, level) => {
    log(`3D shot sound: ${why}; the shot plays without sound`, null, level);
    return null;
  };
  const named = stemShaOf(asset);
  if (!named) return refuse('the shot has no sound file');
  const file = stemPathOf(asset);
  if (!file) return refuse('the sound file cannot be found for this shot', 'warn');
  const stat = statOf(file);
  if (!stat) return refuse('the sound file is missing', 'warn');
  if (stat.size > maxBytes) return refuse('the sound file is too big', 'warn');
  const actual = await sha256File(file).catch(() => null);
  if (actual === null) return refuse('the sound file could not be read', 'warn');
  if (actual !== named) return refuse('the sound file is not the one saved with the shot', 'warn');
  return file;
}

/**
 * How the render plays a clip of a point of `duration` seconds: { exact, stem }. An ordinary AI clip is not touched (no probe, no line).
 * A saved shot is exact when its file is the length of the beat to within one frame; else it plays as an ordinary clip, with no stem.
 * Its stem is looked at only when the sound effects are on (`sfxOn`): nothing is hashed or logged with them muted.
 */
export async function shotPlay(asset, { duration, sfxOn = false, log = () => {}, probeFn = probe } = {}) {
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
  return { exact: true, stem: sfxOn ? await verifiedStem(asset, { log }) : null };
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

/** One `sounds[]` entry per stem for finalMux: the file copied into the work folder (finalMux reads inputs by basename), at its scene start, lead 0, cut to `dur`. */
export async function stemSounds(stems, dir) {
  const sounds = [];
  for (const [i, { file, start, dur }] of stems.entries()) {
    const copy = path.join(dir, `shot_stem_${i}.wav`);
    await fs.promises.copyFile(file, copy);
    sounds.push({ file: copy, lead: 0, times: [start], tag: `s${i}`, ...(dur > 0 ? { dur } : {}) });
  }
  return sounds;
}
