// R5 P7 helper (final review, finding 7): the folders scripts/acceptance/r5-ai-edit.mjs may work in, and its key-record cleanup.
// The script empties <scratch>/data (rmSync) before it copies the live database there, so a scratch folder that is, holds or lies
// inside the live app folder would empty live data. Pure: no file is read or written here except by withKeyRecordRemoved.
import fs from 'node:fs';
import path from 'node:path';

const key = (p) => path.resolve(String(p)).toLowerCase();
const within = (child, parent) => child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);

/** null when a run may use this scratch folder with this live data folder, else the plain reason it must not. */
export function unsafeFolders({ liveData, scratch }) {
  const app = key(path.dirname(path.resolve(String(liveData))));
  const dir = key(scratch);
  if (within(dir, app)) return 'The scratch folder is inside the live app folder: the run would empty live data. Use a folder of its own';
  if (within(app, dir)) return 'The live app folder is inside the scratch folder: the run would empty live data. Use a folder of its own';
  return null;
}

/** Run `work`, then remove the copied encrypted key record (a file) whatever happened; an error of the work is not hidden. */
export async function withKeyRecordRemoved(file, work, remove = fs.rmSync) {
  try {
    return await work();
  } finally {
    remove(file, { force: true });
  }
}
