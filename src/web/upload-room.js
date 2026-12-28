// Is there room for this upload? Asked before the first byte is written.
import path from 'node:path';
import { assertDiskSpace } from '../ops/prune.js';
import { diskFull } from '../core/errors.js';

const SPARE_BYTES = 300e6;

/** null, or the plain "no room" error. `copies` is 2 when the file is converted next to itself; `spare`: what stays free beside it. */
export function noRoom(req, file, copies = 1, spare = SPARE_BYTES) {
  const length = Number(req.headers?.['content-length']) || 0;
  try {
    assertDiskSpace(path.dirname(file), { minBytes: copies * length + spare });
    return null;
  } catch {
    return diskFull();
  }
}
