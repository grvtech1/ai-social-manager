// fsx.mjs - file helpers for crash-safe outputs (R3 phase 0, F7). ALL SYNCHRONOUS (readWindow / writeWindow / assembleWindows are sync), so a retry waits with Atomics.wait.
//   renameRetry(src, dst, opts)       rename that survives a virus scanner / indexer holding the file for a moment: EPERM, EACCES and EBUSY are retried (opts.tries,
//                                     default 10, waiting opts.firstDelayMs = 100 ms, doubling up to 1.6 s); any other error is thrown at once; when the tries are used
//                                     up it throws EngineError('file_locked'). opts.rename / opts.sleep exist so the tests can inject failures without waiting.
//   writeFileAtomic(file, data, opts) temp file in the same folder -> fsync -> renameRetry: a reader sees the old file or the new one, never half of it.
//   sha256File(file), fsyncFile(file)
//   crashPoint(name)                  test hook: with REEL_TEST_CRASH_AT=<name> AND REEL_TEST=1 the process dies on the spot (like a power cut: no cleanup, no exit handlers).
//   testHook(name)                    the value of a test-only variable (REEL_TEST_*): honoured only with REEL_TEST=1, otherwise ignored with ONE warning on stderr.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { EngineError } from './result.mjs';

const RETRY_ON = new Set(['EPERM', 'EACCES', 'EBUSY']), MAX_DELAY_MS = 1600;
const sleepMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function renameRetry(src, dst, { tries = 10, firstDelayMs = 100, rename = fs.renameSync, sleep = sleepMs } = {}) {
  for (let attempt = 1, delay = firstDelayMs; ; attempt++) {
    try { return rename(src, dst); } catch (e) {
      if (!RETRY_ON.has(e.code)) throw e;
      if (attempt >= tries) throw new EngineError('file_locked', `cannot rename ${src} -> ${dst}: still ${e.code} after ${tries} tries (another program, often a virus scanner, holds the file)`, { src, dst, tries, errno: e.code });
      sleep(delay); delay = Math.min(delay * 2, MAX_DELAY_MS);
    }
  }
}

/** opts: the renameRetry options, plus crashAt (a crashPoint name, between the finished temp file and the rename) */
export function writeFileAtomic(file, data, { crashAt, ...retry } = {}) {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    const fd = fs.openSync(tmp, 'w');
    try { fs.writeSync(fd, data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    if (crashAt) crashPoint(crashAt);
    renameRetry(tmp, file, retry);
  } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
}

/** sha256File(file) -> lowercase hex of the file's bytes. */
export function sha256File(file) {
  const h = crypto.createHash('sha256'), fd = fs.openSync(file, 'r'), buf = Buffer.allocUnsafe(1 << 20);
  try { for (let n; (n = fs.readSync(fd, buf, 0, buf.length, null)) > 0;) h.update(buf.subarray(0, n)); } finally { fs.closeSync(fd); }
  return h.digest('hex');
}

/** fsyncFile(file): flush the file's data to disk. */
export function fsyncFile(file) {
  const fd = fs.openSync(file, 'r+');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

const warnedHooks = new Set();
/** the value of the test-only variable `name`, or undefined: it counts only when REEL_TEST=1 is set too, so a variable left in a shell cannot change a real run (fix round 1, Opus L5 / Sonnet L14) */
export function testHook(name) {
  const v = process.env[name];
  if (!v) return undefined;
  if (process.env.REEL_TEST === '1') return v;
  if (!warnedHooks.has(name)) { warnedHooks.add(name); console.error(`WARNING: ${name} is set but ignored: it is a test-only variable and works only together with REEL_TEST=1`); }
  return undefined;
}

export function crashPoint(name) {
  if (!name || testHook('REEL_TEST_CRASH_AT') !== name) return;
  process.kill(process.pid, 'SIGKILL');
  process.exit(137);                                    // only reached where SIGKILL is not delivered at once
}
