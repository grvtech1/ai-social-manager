// R3-PORT: a consistent copy of everything a reel spec needs, made before any render (plan sections 3 and 4.3).
//
// The engine renders from this copy, never from the reel folder. So a file swapped in the reel folder AFTER the
// snapshot cannot change a running render, and the engine never sees a file the spec did not name.
//
// What is copied (the "closure"):
//   - every file the validated spec names (src/reels/engine-spec.js `files`): timeline, sources, audio, mouth, scenes, assets;
//   - for each scene (and each .js file found below): the files it imports ('./x.js', '../x.js', '/reel/x.js', static,
//     re-export, or a literal import('...')) and every file it loads by a literal '/reel/<path>' URL (images, json, models).
//     Bare imports ('three', 'engine/util.js') are the engine's own and are not project files. This is the same list the
//     engine's own lib/importgraph.mjs builds for its cache keys (a test compares them when the runner is on this PC).
//     Not followed (the engine does not either): an import whose name is built at run time.
//   - the mouth schedule is written to out/mouth.json (whatever it was called), and the SANITIZED spec is written
//     under its own file name. The original spec file is never touched.
// What is refused, with a plain message and no host path (the folder is removed again):
//   engine_snapshot_unsafe     a link or junction anywhere on the way, a hard link (more than one name), anything that is
//                              not a regular file, a file swapped while it is copied, two files for one target, a
//                              destination folder that already exists (it is never overwritten or deleted);
//   engine_snapshot_busy       a file that kept changing through 4 reads (retryable: the job retry takes over);
//   engine_snapshot_missing    the spec names a file that is not there (the mouth schedule alone may be missing: the engine makes it);
//   engine_snapshot_too_large  more than 150 MB or 2,000 files;
//   engine_spec_path_outside   an import or /reel/ URL that leaves the reel folder, or is not a plain relative path.
//
// "Consistent": each file is looked at (lstat), opened, checked against the open handle (same file: is a file, inode, device,
// link count), read into memory, checked again on the SAME handle (size and time unchanged by the read), hashed from that very
// buffer, written from that same buffer, and looked at again (lstat, same identity). A file still being written is read again
// (3 retries, 250 ms apart), then engine_snapshot_busy, which is RETRYABLE.
// The sha256 in the manifest is therefore the sha256 of the bytes that are in the snapshot. snapshotSha256 is the sha256
// of the sorted manifest lines "<sha256>  <bytes>  <path>", so the whole snapshot has one value.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '../core/errors.js';
import { isInside, pathChainProblem, specPathProblem } from './engine-spec.js';

export const SNAPSHOT_LIMITS = Object.freeze({ maxBytes: 150 * 1024 * 1024, maxFiles: 2000 });

// A script is read for imports only up to 256 KB (the largest real scene script is 18 KB). The engine's own scan (importgraph.mjs)
// uses a regular expression that is quadratic on a hostile file (140 KB of "import import import ..." took 10 s when measured on
// 6 Nov 2026), so the app scans with the linear, bounded scanner below and refuses a bigger script, which also bounds the
// engine's own scan of the copy.
const MAX_SCRIPT_BYTES = 262_144;
const MAX_CLAUSE = 600; // the longest "{ a, b, c }" between import and from
const MAX_SPECIFIER = 300;
const REEL_URL = /['"`]\/reel\/([^'"`?#\s]+)['"`]/g; // a literal '/reel/<path>' (the page serves the reel folder there); linear: one negated class
const CODE = /\.m?js$/i;
const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');

function problem(code, message, hint = 'Fix the reel folder and try again.') {
  return new AppError(code, message, { status: 422, retryable: false, hint });
}
const unsafe = (message) => problem('engine_snapshot_unsafe', message);
const outside = (from, why) => problem('engine_spec_path_outside', `${from} imports or loads a file that is not allowed: ${why}.`, 'Keep every file a scene uses inside the reel folder.');

const size = (n) => (n >= 1048576 ? `${Math.round(n / 1048576)} MB` : `${n} bytes`);

// Character tests with an ASCII fast path (this runs once per character of a script, up to 256 KB of them).
const isSpace = (ch) => {
  if (ch === undefined) return false;
  const c = ch.charCodeAt(0);
  return c < 128 ? c === 32 || (c >= 9 && c <= 13) : /\s/.test(ch);
};
const isQuote = (ch) => ch === '"' || ch === "'";
const isWord = (ch) => {
  if (ch === undefined) return false;
  const c = ch.charCodeAt(0);
  return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;
};
const isClause = (ch) => isWord(ch) || isSpace(ch) || ch === '*' || ch === '$' || ch === '{' || ch === '}' || ch === ','; // what may stand between "import" and "from"
const skipSpace = (text, i) => {
  let k = i;
  while (isSpace(text[k])) k += 1;
  return k;
};

/** the text of the quoted specifier that starts at text[at] (a quote), and where it ends; null when it is empty, unclosed or too long */
function quoted(text, at) {
  const stop = Math.min(text.length, at + 1 + MAX_SPECIFIER);
  for (let k = at + 1; k < stop; k += 1) {
    if (isQuote(text[k])) return k === at + 1 ? null : { value: text.slice(at + 1, k), end: k + 1 };
  }
  return null;
}

/** after the word "import": import 'a' | import x from 'a' | import { x } from 'a' | import('a') */
function afterImport(text, p, scan) {
  let i = skipSpace(text, p);
  const spaced = i > p;
  if (text[i] === '(') {
    i = skipSpace(text, i + 1);
    const s = isQuote(text[i]) ? quoted(text, i) : null;
    return s && text[skipSpace(text, s.end)] === ')' ? s : null;
  }
  if (!spaced) return null;
  if (isQuote(text[i])) return quoted(text, i);
  const j = scan.clauseEnd(i);
  if (j - i > MAX_CLAUSE || !isQuote(text[j])) return null;
  let e = j;
  while (e > i && isSpace(text[e - 1])) e -= 1;
  const fromAt = e - 4;
  if (e === j || fromAt <= i || text.slice(fromAt, e) !== 'from' || !isSpace(text[fromAt - 1]) || text.slice(i, fromAt).trim() === '') return null;
  return quoted(text, j);
}

/** after the word "export": export * from 'a' | export * as n from 'a' | export { x } from 'a' */
function afterExport(text, p, scan) {
  let i = skipSpace(text, p);
  if (i === p) return null;
  if (text[i] === '*') {
    i = skipSpace(text, i + 1);
    if (text.startsWith('as', i) && isSpace(text[i + 2])) {
      i = skipSpace(text, i + 2);
      while (isWord(text[i])) i += 1;
      i = skipSpace(text, i);
    }
  } else if (text[i] === '{') {
    const k = scan.nextClose(i + 1);
    if (k === -1 || k - i > MAX_CLAUSE) return null;
    i = skipSpace(text, k + 1);
  } else {
    return null;
  }
  if (!text.startsWith('from', i)) return null;
  i = skipSpace(text, i + 4);
  return isQuote(text[i]) ? quoted(text, i) : null;
}

/**
 * Every import specifier and literal /reel/ URL in a script's text. Linear in the length of the text, whatever it holds: the
 * two scans that could repeat (the run of clause characters after "import", the next "}" after "export {") are remembered, so
 * a text made of "import import import ..." is walked once, not once per word. Comments are not stripped (a commented-out
 * import only makes the copy bigger), like the engine's own scan.
 */
function references(text) {
  const out = new Set();
  let run = { from: -1, to: -1 }; // text[from..to) are clause characters and text[to] is not one
  let close = { after: Infinity, at: -1 }; // the first "}" at or after `after` (-1: none); Infinity = not measured yet
  const scan = {
    clauseEnd(i) {
      if (i >= run.from && i < run.to) return run.to;
      let j = i;
      while (j < text.length && isClause(text[j])) j += 1;
      run = { from: i, to: j };
      return j;
    },
    nextClose(i) {
      if (close.after <= i && (close.at === -1 || close.at >= i)) return close.at;
      close = { after: i, at: text.indexOf('}', i) };
      return close.at;
    },
  };
  for (const [word, after] of [['import', afterImport], ['export', afterExport]]) {
    for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + word.length)) {
      if (isWord(text[at - 1])) continue;
      const found = after(text, at + word.length, scan);
      if (found) out.add(found.value);
    }
  }
  REEL_URL.lastIndex = 0;
  for (let m = REEL_URL.exec(text); m; m = REEL_URL.exec(text)) out.add(`/reel/${m[1]}`);
  return [...out];
}

/** the project-relative path a specifier names (null = not a project file), or an engine_spec_path_outside error */
function target(cur, spec) {
  let base;
  if (spec.startsWith('./') || spec.startsWith('../')) base = path.posix.normalize(path.posix.join(path.posix.dirname(cur), spec));
  else if (spec.startsWith('/reel/')) base = path.posix.normalize(spec.slice('/reel/'.length));
  else return null; // 'three', 'engine/util.js', '/vendor/...', '/assets/...': not project code
  if (base === '..' || base.startsWith('../')) throw outside(cur, `"${spec.slice(0, 60)}" leaves the reel folder`);
  const why = specPathProblem(base);
  if (why) throw outside(cur, `"${spec.slice(0, 60)}" ${why}`);
  return base;
}

function remove(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch {
    // Windows may still hold a handle for a moment: the scratch clean-up of the job removes the rest
  }
}

// A file that is still being written (a render of the Muse, an editor saving) is read again, not refused: up to 3 more reads,
// 250 ms apart. Only when it never settles does the job get the RETRYABLE engine_snapshot_busy and the job retry takes over.
const READ_RETRIES = 3;
const RETRY_WAIT_MS = 250;
const sleepSync = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
const BUSY_RETRY_SEC = 120; // the queue waits at least this long before the job tries again (never a tight loop)
const busy = (from) => new AppError('engine_snapshot_busy', `${from} was still being changed while it was being copied.`, { status: 409, retryable: true, hint: 'Wait until the file is saved, then try again.', details: { retryAfterSec: BUSY_RETRY_SEC } });
const changed = (from) => unsafe(`${from} changed while it was being copied`);

/**
 * One read of one regular file from an open handle. The IDENTITY (is a file, inode, device, link count) must be the one of the
 * first look (lstat): another one means the path was swapped, and that throws, never retries. SIZE and TIME are compared on this
 * same handle before and after the read (they are not compared with the lstat, which is a different call at a different moment):
 * if either moved, or fewer bytes came than the size said, the file was being written and null is returned.
 */
function readOnce(abs, from, st1, afterRead, attempt) {
  const fd = fs.openSync(abs, 'r');
  try {
    const before = fs.fstatSync(fd);
    if (!before.isFile() || before.ino !== st1.ino || before.dev !== st1.dev || before.nlink !== st1.nlink) throw changed(from);
    const buf = Buffer.alloc(before.size + 1);
    let n = 0;
    while (n < buf.length) {
      const got = fs.readSync(fd, buf, n, buf.length - n, n);
      if (got === 0) break;
      n += got;
    }
    afterRead?.({ rel: from, attempt }); // test hook: an injected writer
    const after = fs.fstatSync(fd);
    if (n !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs) return null;
    return buf.subarray(0, n);
  } finally {
    fs.closeSync(fd);
  }
}

function readStable(abs, from, st1, { sleep, afterRead }) {
  for (let attempt = 0; attempt <= READ_RETRIES; attempt += 1) {
    const bytes = readOnce(abs, from, st1, afterRead, attempt);
    if (bytes) return bytes;
    if (attempt < READ_RETRIES) sleep(RETRY_WAIT_MS);
  }
  throw busy(from);
}

/**
 * Copy the closure of a loaded spec into `destDir` (which must not exist yet) and return
 * { dir, specFile, files: [{ rel, bytes, sha256 }], totalBytes, snapshotSha256, specSha256 } (all frozen).
 * `loaded` is the result of loadEngineSpec. `maxBytes`, `maxFiles`, `_lstat`, `_sleep` and `_afterRead` (an injected writer) are for tests.
 */
export function snapshotSpecClosure({ projectDir, loaded, destDir, maxBytes = SNAPSHOT_LIMITS.maxBytes, maxFiles = SNAPSHOT_LIMITS.maxFiles, _lstat = fs.lstatSync, _sleep = sleepSync, _afterRead = null } = {}) {
  if (typeof destDir !== 'string' || !path.isAbsolute(destDir)) throw unsafe('The snapshot folder must be a full path');
  if (!loaded || typeof loaded.specName !== 'string' || !Array.isArray(loaded.files) || loaded.spec === null || typeof loaded.spec !== 'object') throw unsafe('The reel spec was not loaded');
  let realRoot;
  try {
    realRoot = fs.realpathSync.native(projectDir);
  } catch {
    throw unsafe('The reel folder is not there');
  }
  const dest = path.resolve(destDir);
  if (isInside(realRoot, dest)) throw unsafe('The snapshot cannot be made inside the reel folder');
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (isInside(realRoot, fs.realpathSync.native(path.dirname(dest)))) throw unsafe('The snapshot cannot be made inside the reel folder');
  try {
    fs.mkdirSync(dest); // not recursive: an existing folder is refused, never reused and never deleted
  } catch (err) {
    throw err.code === 'EEXIST' ? unsafe('The snapshot folder already exists') : err;
  }
  try {
    return copyClosure({ realRoot, dest, loaded, maxBytes, maxFiles, _lstat, _sleep, _afterRead });
  } catch (err) {
    remove(dest);
    if (err instanceof AppError) throw err;
    throw problem(err.code === 'ENOSPC' ? 'engine_low_disk' : 'engine_snapshot_failed', err.code === 'ENOSPC' ? 'The disk is full, so the reel files could not be copied.' : `The reel files could not be copied (${err.code ?? 'error'}).`, 'Free some disk space and try again.');
  }
}

function copyClosure({ realRoot, dest, loaded, maxBytes, maxFiles, _lstat, _sleep, _afterRead }) {
  const planned = new Map(); // target path in the snapshot -> { from }
  const queue = [];
  const manifest = [];
  let total = 0;

  const enqueue = (from, to, kind) => {
    const why = specPathProblem(from) ?? specPathProblem(to);
    if (why) throw unsafe(`${from} ${why}`);
    const known = planned.get(to);
    if (known) {
      if (known.from !== from) throw unsafe(`Two different files would both be copied to ${to}`);
      return;
    }
    if (planned.size + 1 >= maxFiles) throw problem('engine_snapshot_too_large', `The reel needs more than ${maxFiles} files, which is more than the limit.`, 'Remove files the reel does not use.');
    planned.set(to, { from });
    queue.push({ from, to, kind });
  };

  const exists = (rel) => {
    try {
      return !_lstat(path.join(realRoot, ...rel.split('/'))).isDirectory();
    } catch {
      return false;
    }
  };

  const follow = (cur, text) => {
    for (const spec of references(text)) {
      const base = target(cur, spec);
      if (base === null) continue;
      const found = [base, `${base}.js`, `${base}.mjs`, `${base}/index.js`].find(exists);
      if (found) enqueue(found, found, CODE.test(found) ? 'import' : 'ref');
    }
  };

  const copyOne = ({ from, to, kind }) => {
    const abs = path.join(realRoot, ...from.split('/'));
    const link = pathChainProblem(realRoot, from, _lstat);
    if (link) throw unsafe(`${from} ${link}`);
    let st1;
    try {
      st1 = _lstat(abs);
    } catch (err) {
      if (err.code !== 'ENOENT' && err.code !== 'ENOTDIR') throw err;
      if (kind === 'mouth-schedule') return; // the engine makes the schedule when it is not there
      throw problem('engine_snapshot_missing', `The reel names a file that is not there: ${from}`, 'Add the file to the reel folder, or take it out of the spec.');
    }
    if (st1.isSymbolicLink()) throw unsafe(`${from} is a link or junction, which is not allowed`);
    if (!st1.isFile()) throw unsafe(`${from} is not a regular file`);
    if (st1.nlink > 1) throw unsafe(`${from} is a hard link (another name for the same file); copy it as a normal file`);
    if (total + st1.size > maxBytes) throw problem('engine_snapshot_too_large', `The reel files are bigger than the limit (${size(total + st1.size)} so far, limit ${size(maxBytes)}).`, 'Remove files the reel does not use.');
    const bytes = readStable(abs, from, st1, { sleep: _sleep, afterRead: _afterRead });
    if (total + bytes.length > maxBytes) throw problem('engine_snapshot_too_large', `The reel files are bigger than the limit (${size(total + bytes.length)} so far, limit ${size(maxBytes)}).`, 'Remove files the reel does not use.');
    const st2 = _lstat(abs);
    if (st2.isSymbolicLink() || !st2.isFile() || st2.ino !== st1.ino || st2.dev !== st1.dev || st2.nlink !== st1.nlink) throw changed(from); // identity only: size and time were checked on the handle
    // A folder on the way may have been swapped for a junction between the first walk and the open (lstat and open both follow
    // one): walk the path again, links and real path inside the reel, now that the file has been read. Never retried.
    const again = pathChainProblem(realRoot, from, _lstat);
    if (again) throw unsafe(`${from} ${again} (it changed while it was being copied)`);
    const out = path.join(dest, ...to.split('/'));
    fs.mkdirSync(path.dirname(out), { recursive: true });
    writeNew(out, bytes, to);
    total += bytes.length;
    manifest.push({ rel: to, bytes: bytes.length, sha256: sha256(bytes) });
    if (CODE.test(from) && (kind === 'scene' || kind === 'import' || kind === 'ref')) {
      if (bytes.length > MAX_SCRIPT_BYTES) throw problem('engine_snapshot_too_large', `${from} is a script bigger than 256 KB, which is too big to check.`, 'Split the script or remove what it does not use.');
      follow(from, bytes.toString('utf8'));
    }
  };

  for (const f of loaded.files) enqueue(f.from, f.to, f.kind);
  for (let i = 0; i < queue.length; i += 1) copyOne(queue[i]); // bounded: a target enters the queue once and the queue is capped by maxFiles

  const specBytes = Buffer.from(`${JSON.stringify(loaded.spec, null, 2)}\n`, 'utf8');
  const specFile = path.join(dest, loaded.specName);
  writeNew(specFile, specBytes, loaded.specName);
  manifest.push({ rel: loaded.specName, bytes: specBytes.length, sha256: sha256(specBytes) });
  total += specBytes.length;

  const files = manifest.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0)).map((f) => Object.freeze(f));
  const snapshotSha256 = sha256(files.map((f) => `${f.sha256}  ${f.bytes}  ${f.rel}\n`).join(''));
  return Object.freeze({ dir: dest, specFile, files: Object.freeze(files), totalBytes: total, snapshotSha256, specSha256: sha256(specBytes) });
}

function writeNew(file, bytes, rel) {
  try {
    fs.writeFileSync(file, bytes, { flag: 'wx' });
  } catch (err) {
    if (err.code === 'EEXIST') throw unsafe(`Two files in the reel would both be copied to ${rel}`);
    throw err;
  }
}
