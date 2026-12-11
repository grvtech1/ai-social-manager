// Where a made AI clip may be read from (P1D D5). A saved asset row is not trusted: the PATH is judged first (inside the uploads folder,
// an .mp4) and the file system is touched only after that, with the real path, so a link or junction cannot lead out of the folder.
//   clipPath(file, { root, fsApi }) -> the real path of the clip, or null
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';

const outside = (rel) => rel === '' || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);

export function clipPath(file, { root = paths.uploads, fsApi = fs } = {}) {
  if (typeof file !== 'string' || file === '' || file.includes('\0')) return null;
  const abs = path.resolve(file);
  if (outside(path.relative(path.resolve(root), abs))) return null;
  if (path.extname(abs).toLowerCase() !== '.mp4') return null;
  try {
    const real = fsApi.realpathSync.native(abs);
    return outside(path.relative(fsApi.realpathSync.native(path.resolve(root)), real)) ? null : real;
  } catch {
    return null;
  }
}
