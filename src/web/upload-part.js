// An upload has a part name until every check is passed. A file with a part name is no upload yet: the backups skip it (src/ops/backup.js), and
// one that is there when the app starts is half a file, for an upload does not go on after the app stopped.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';

const HALF = /^ast_\w+(?:\.converting)?\.part\.[a-z0-9]+$/;

/** Where the upload `id` is written; `ext` with its dot. */
export const partPath = (id, ext) => path.join(paths.uploads, `${id}.part${ext}`);

/** At the start of the app, before it takes an upload: removes the half files. Never one that a row names. Returns how many. */
export function removeHalfUploads(db) {
  if (!fs.existsSync(paths.uploads)) return 0;
  const half = fs.readdirSync(paths.uploads).filter((name) => HALF.test(name))
    .map((name) => path.join(paths.uploads, name))
    .filter((file) => !db.get('SELECT 1 FROM assets WHERE path = ?', file));
  for (const file of half) fs.rmSync(file, { force: true });
  return half.length;
}
