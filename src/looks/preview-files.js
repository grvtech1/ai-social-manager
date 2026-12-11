// Where the pictures of made shots live, and the confined way to find them (P1D D3).
//   <data>/shot-previews/<video id>/<version id>/<line id>.<look>.jpg|png
// One file for a line and a look. A video keeps at most MAX_FILES files and MAX_BYTES (the oldest go first, the new one stays);
// the files of an older version of the script are dropped (a rewrite reuses line ids). Ids and looks are checked before they
// become a path, and a file is found only when its real place is inside the folder (a link out of it is not followed).
//   previewsRoot()                                          -> the folder
//   savePreview({ root, contentId, versionId, lineId, look, from, maxFiles?, maxBytes? }) -> { name, bytes }
//   findPreview({ root, contentId, versionId, lineId, look }) -> the file's path, or null
//   dropOldVersions({ root, contentId, keepVersionId })
// Errors carry plain words and no paths.
import fs from 'node:fs';
import path from 'node:path';
import { AppError, invalid } from '../core/errors.js';
import { paths } from '../config.js';
import { sniffMedia } from '../web/http.js';
import { isLook } from './catalog.js';

export const MAX_FILES = 12;
export const MAX_BYTES = 40 * 1024 * 1024;
const NAME = /^[\w-]{1,80}$/;
const EXT_OF = Object.freeze({ jpeg: 'jpg', png: 'png' });
const EXTS = Object.freeze(Object.values(EXT_OF));

export const previewsRoot = (dataDir = paths.data) => path.join(dataDir, 'shot-previews');

const plain = (...ids) => ids.every((id) => typeof id === 'string' && NAME.test(id));
const baseName = (lineId, look) => `${lineId}.${look}`;

function checked({ contentId, versionId, lineId, look }) {
  if (!plain(contentId, versionId, lineId) || !isLook(look)) throw invalid('That shot cannot be found.');
}

/** The real place of `p`, or null when it does not exist. */
export function realOf(p) {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return null;
  }
}

export const inside = (realRoot, real) => {
  const rel = real ? path.relative(realRoot, real) : '..';
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
};

export function findPreview({ root, contentId, versionId, lineId, look }) {
  if (!plain(contentId, versionId, lineId) || !isLook(look)) return null;
  const realRoot = realOf(root);
  if (!realRoot) return null;
  for (const ext of EXTS) {
    const file = path.join(root, contentId, versionId, `${baseName(lineId, look)}.${ext}`);
    const real = realOf(file);
    if (real && inside(realRoot, real) && fs.statSync(real).isFile()) return file;
  }
  return null;
}

/** Removes a file or folder; a file Windows will not let go of (an antivirus scan, a browser still reading it) is left for next time. */
const quiet = (remove) => (p) => {
  try {
    remove(p, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  } catch {
    // best effort: a picture that stays one more run costs nothing; a failed job for it would
  }
};

/** The video's folder when it really is inside the preview folder (a link out of it is not); null when it does not exist yet. */
function videoDir(root, contentId) {
  const dir = path.join(root, contentId);
  if (!fs.existsSync(dir)) return null;
  const realRoot = realOf(root);
  if (!realRoot || !inside(realRoot, realOf(dir))) throw invalid('That shot cannot be found.');
  return dir;
}

/** Drops the folders of every other version of this video's script. `keepVersionId` must be the CURRENT version. */
export function dropOldVersions({ root, contentId, keepVersionId, remove = fs.rmSync }) {
  const rm = quiet(remove);
  if (!plain(contentId)) return;
  let dir;
  let entries;
  try {
    dir = videoDir(root, contentId);
    entries = dir ? fs.readdirSync(dir) : [];
  } catch {
    return;
  }
  for (const name of entries.filter((n) => n !== keepVersionId)) rm(path.join(dir, name));
}

/** The extension of a real picture (jpg or png), or a plain refusal. */
function pictureExt(from) {
  let kind = null;
  try {
    kind = sniffMedia(from);
  } catch {
    kind = null;
  }
  if (!Object.hasOwn(EXT_OF, kind)) throw new AppError('preview_not_picture', 'The picture of this shot could not be read.', { status: 422, hint: 'Make this shot again.' });
  return EXT_OF[kind];
}

const TMP = /\.tmp$/;
const listFiles = (dir) => fs.readdirSync(dir).filter((name) => !TMP.test(name)).map((name) => {
  const st = fs.statSync(path.join(dir, name));
  return { name, size: st.size, at: st.mtimeMs };
}).sort((a, b) => a.at - b.at || a.name.localeCompare(b.name));

/** Removes the oldest files (never `keep`) until the folder is inside both caps. */
function trim(dir, keep, { maxFiles, maxBytes, rm }) {
  let files = listFiles(dir);
  while (files.length > 1 && (files.length > maxFiles || files.reduce((sum, f) => sum + f.size, 0) > maxBytes)) {
    const oldest = files.find((f) => f.name !== keep);
    if (!oldest) return;
    rm(path.join(dir, oldest.name));
    files = files.filter((f) => f !== oldest);
  }
}

/** The picture is written beside its place under a temporary name and moved in: nobody is ever served half a file. */
function place({ dir, name, from, copy, rm }) {
  const tmp = path.join(dir, `.${name}.${process.pid}.${Date.now()}.tmp`);
  try {
    copy(from, tmp);
    fs.renameSync(tmp, path.join(dir, name));
  } catch (err) {
    rm(tmp);
    throw err;
  }
}

/**
 * Keeps the picture `from` as the shot's own. `currentVersionId` = the version of the script now (the job asks the database
 * just before it saves): a save for any other version is refused and touches nothing, so a slow older job never deletes the
 * pictures of the current one. `remove` and `copy` are what removes and copies (tests pass their own).
 */
export function savePreview({ root, contentId, versionId, lineId, look, from, currentVersionId = versionId, maxFiles = MAX_FILES, maxBytes = MAX_BYTES, remove = fs.rmSync, copy = fs.copyFileSync }) {
  const rm = quiet(remove);
  checked({ contentId, versionId, lineId, look });
  const ext = pictureExt(from);
  const bytes = fs.statSync(from).size;
  if (bytes > maxBytes) throw new AppError('preview_too_big', 'The picture of this shot is too big to keep.', { status: 413, hint: 'Choose another look for this shot.' });
  if (currentVersionId !== versionId) throw new AppError('shot_obsolete', 'The script changed while this shot waited.', { status: 409 });
  fs.mkdirSync(root, { recursive: true });
  videoDir(root, contentId); // refuses a video folder that is a link out of the preview folder, before anything is written
  dropOldVersions({ root, contentId, keepVersionId: versionId, remove });
  const dir = path.join(root, contentId, versionId);
  fs.mkdirSync(dir, { recursive: true });
  for (const leftover of fs.readdirSync(dir).filter((n) => TMP.test(n))) rm(path.join(dir, leftover));
  const name = `${baseName(lineId, look)}.${ext}`;
  place({ dir, name, from, copy, rm });
  for (const other of EXTS.filter((e) => e !== ext)) rm(path.join(dir, `${baseName(lineId, look)}.${other}`));
  trim(dir, name, { maxFiles, maxBytes, rm });
  return Object.freeze({ name, bytes });
}

/** (lineId, look) => true when that shot's picture of this version can be opened now: what a "ready" shot has to be able to show. */
export const pictureCheck = ({ root, contentId, versionId }) => (lineId, look) => Boolean(findPreview({ root, contentId, versionId, lineId, look }));
