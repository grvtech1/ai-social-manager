// tmpdir.mjs - the ONE temp-folder helper of the tests (R3-P0 fix round 1, Sonnet M6): every folder a test makes in %TEMP% is removed when the test (or the whole file) ends,
// so a suite run leaves nothing behind. `t` is a node:test context (`t.after`) - or the `test` function itself for a folder made at the top of a file or in a helper
// (test.after() also works inside a running test). A failed test still cleans up: after-hooks run either way.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const RM = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 };

/** makeTmp(t, 'prefix-') -> the path of a new empty folder in os.tmpdir(); removed (with everything in it) by t.after */
export function makeTmp(t, prefix) {
  if (typeof t?.after !== 'function') throw new TypeError('makeTmp(t, prefix): t must be a node:test context (or the test function) with an after() hook');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => { try { fs.rmSync(dir, RM); } catch (e) { console.error(`WARNING: could not remove the test folder ${dir} (${e.code || e.message})`); } });
  return dir;
}
