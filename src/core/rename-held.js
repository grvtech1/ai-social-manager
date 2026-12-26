// On Windows a folder that was just written can be held for a moment (virus scan, search index): the rename is refused although
// nothing is wrong. Tries again for about a second and a half, then throws the real error. Synchronous, as the rename itself is.
import fs from 'node:fs';

const HELD = new Set(['EPERM', 'EACCES', 'EBUSY']);
const WAITS_MS = Object.freeze([60, 150, 400, 900]);
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function renameHeld(from, to, { rename = fs.renameSync, wait = pause } = {}) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      rename(from, to);
      return;
    } catch (err) {
      if (!HELD.has(err.code) || attempt >= WAITS_MS.length) throw err;
      wait(WAITS_MS[attempt]);
    }
  }
}
