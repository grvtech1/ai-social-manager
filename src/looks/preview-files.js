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
function realOf(p) {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return null;
  }
}

const inside = (realRoot, real) => {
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

export function dropOldVersions({ root, contentId, keepVersionId }) {
  if (!plain(contentId)) return;
  const dir = path.join(root, contentId);
  let entries;
  try {
    entries = fs.readdirSync(dir);
  } catch {
    return;
  }
  for (const name of entries.filter((n) => n !== keepVersionId)) fs.rmSync(path.join(dir, name), { recursive: true, force: true });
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

const listFiles = (dir) => fs.readdirSync(dir).map((name) => {
  const st = fs.statSync(path.join(dir, name));
  return { name, size: st.size, at: st.mtimeMs };
}).sort((a, b) => a.at - b.at || a.name.localeCompare(b.name));

/** Removes the oldest files (never `keep`) until the folder is inside both caps. */
function trim(dir, keep, { maxFiles, maxBytes }) {
  let files = listFiles(dir);
  while (files.length > 1 && (files.length > maxFiles || files.reduce((sum, f) => sum + f.size, 0) > maxBytes)) {
    const oldest = files.find((f) => f.name !== keep);
    if (!oldest) return;
    fs.rmSync(path.join(dir, oldest.name), { force: true });
    files = files.filter((f) => f !== oldest);
  }
}

export function savePreview({ root, contentId, versionId, lineId, look, from, maxFiles = MAX_FILES, maxBytes = MAX_BYTES }) {
  checked({ contentId, versionId, lineId, look });
  const ext = pictureExt(from);
  const bytes = fs.statSync(from).size;
  if (bytes > maxBytes) throw new AppError('preview_too_big', 'The picture of this shot is too big to keep.', { status: 413, hint: 'Choose another look for this shot.' });
  dropOldVersions({ root, contentId, keepVersionId: versionId });
  const dir = path.join(root, contentId, versionId);
  fs.mkdirSync(dir, { recursive: true });
  for (const old of EXTS) fs.rmSync(path.join(dir, `${baseName(lineId, look)}.${old}`), { force: true });
  const name = `${baseName(lineId, look)}.${ext}`;
  fs.copyFileSync(from, path.join(dir, name));
  trim(dir, name, { maxFiles, maxBytes });
  return Object.freeze({ name, bytes });
}
