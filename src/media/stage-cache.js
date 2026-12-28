// Editor plan Phase 3.3b: the render's slow, repeatable encodes (his cut clip, the presenter track, the scenes, the
// composed picture) kept by what goes into them, as a build system keeps its outputs. A render after a small change (a
// caption, one card, the look) and a render after a crash redo only what changed; the final encode always runs.
//
// The key is everything the stage is given (each file by its sha256, an image sequence frame by frame), the media code
// and the ffmpeg build that make it. Callers hand a stage only what its key holds (render.js gives the presenter
// encode pkg.presenter, not the script), so a cached result can never belong to other inputs. Copies, never links: a
// later step that rewrote a linked file would change the cache too. Written whole, then renamed into place.
//
// The disk comes first: a result is kept only when a render's own room (MIN_FREE_BYTES) and a margin remain after it;
// past the budget the least recently used go; and a render that needs the space takes it from the cache before it
// starts. ASM_STAGE_CACHE=off turns it all off (tests, unless they test it).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { paths } from '../config.js';
import { ffmpegVersion } from './ffmpeg.js';
import { MIN_FREE_BYTES } from '../ops/prune.js';
import { canonicalJson, sha256, sha256File } from '../core/util.js';

// Part of every key: a change to how keys are made makes every stage again.
export const STAGE_VERSION = 1;
const BUDGET_BYTES = 2e9; // a few videos' worth (~0.4 GB each)
// Stage options that are not inputs: where it runs and who it tells.
const NOT_INPUTS = new Set(['dir', 'log', 'db', 'secrets', 'signal']);
const here = path.dirname(fileURLToPath(import.meta.url));

export const stageDir = () => path.join(paths.data, 'cache', 'stages');
const enabled = () => process.env.ASM_STAGE_CACHE !== 'off';
// Room kept free beyond a render's own: a result is stored only when this much more stays free after it.
function marginBytes() {
  const set = Number(process.env.ASM_STAGE_MARGIN_BYTES);
  return process.env.ASM_STAGE_MARGIN_BYTES && Number.isFinite(set) && set >= 0 ? set : 2e9;
}

function freeBytes() {
  try {
    const s = fs.statfsSync(paths.data);
    return Number(s.bavail) * Number(s.bsize);
  } catch {
    return Number.NaN; // this system cannot say: nothing is stored
  }
}

// Once per process: the code is loaded once too (a deploy restarts the app), so its hash cannot go stale.
let code = null;
// The measures of a file over his words and of his own place, which the player of the Edit screen shares.
const SHARED = ['over.shape.js', 'place.rule.js'].map((name) => path.join(here, '..', '..', 'public', 'v5', 'features', 'edit', name));
/** The media and core code (src/media, src/core, SHARED) and the ffmpeg build the stages run with, as one hash. */
export function codeVersion() {
  if (code) return code;
  const dirs = [here, path.join(here, '..', 'core')];
  const files = dirs.flatMap((d) => fs.readdirSync(d).filter((n) => /\.(js|mjs|py)$/.test(n)).map((n) => path.join(d, n))).concat(SHARED).sort();
  const h = crypto.createHash('sha256');
  for (const f of files) h.update(`${path.basename(path.dirname(f))}/${path.basename(f)}\n`).update(fs.readFileSync(f));
  h.update(ffmpegVersion() ?? 'no ffmpeg');
  code = h.digest('hex').slice(0, 20);
  return code;
}

// A file's sha256 by path, size and time, so one render hashes its large clips once.
const hashes = new Map();
async function fileHash(file) {
  const s = fs.statSync(file);
  const id = `${file}|${s.size}|${s.mtimeMs}`;
  if (!hashes.has(id)) {
    if (hashes.size > 5000) hashes.clear();
    hashes.set(id, await sha256File(file));
  }
  return hashes.get(id);
}

/** The file a string names: an absolute path, or a name in the render folder; null when it names no file. */
function fileOf(value, dir) {
  if (!value || value.length > 1024 || /[\n\0]/.test(value)) return null;
  const candidate = path.isAbsolute(value) ? value : dir ? path.join(dir, value) : null;
  try {
    return candidate && fs.statSync(candidate).isFile() ? candidate : null;
  } catch {
    return null;
  }
}

/** The frames of an image sequence in `dir` (`beat_3_%02d.png`), in order, each by its sha256. */
async function sequenceFrames(pattern, dir) {
  const rx = new RegExp(`^${pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%0(\d)d/g, '\\d{$1}').replace(/%d/g, '\\d+')}$`);
  const names = dir && fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => rx.test(n)).sort() : [];
  const frames = [];
  for (const n of names) frames.push(await fileHash(path.join(dir, n)));
  return { pattern, frames };
}

/** The inputs with every file they name replaced by its content, and what is not an input left out. */
async function digest(value, dir) {
  if (Array.isArray(value)) {
    const out = [];
    for (const v of value) out.push(await digest(v, dir));
    return out;
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (NOT_INPUTS.has(k) || typeof v === 'function' || v === undefined) continue;
      out[k] = k === 'pattern' && typeof v === 'string' ? await sequenceFrames(v, dir) : await digest(v, dir);
    }
    return out;
  }
  if (typeof value === 'string') {
    const file = fileOf(value, dir);
    return file ? { sha256: await fileHash(file) } : value;
  }
  return value;
}

/** The key of stage `name` for `inputs` (what the stage is given, files named in them read from `dir`). */
export async function stageKey(name, inputs, dir) {
  return sha256(canonicalJson({ v: STAGE_VERSION, name, code: codeVersion(), inputs: await digest(inputs, dir) })).slice(0, 40);
}

const touch = (file) => {
  try {
    fs.utimesSync(file, new Date(), new Date()); // "last used" decides which results the budget gives up first
  } catch {
    // only the order of clean-up depends on it
  }
};

/**
 * The output of stage `name` for `inputs` (everything the stage is given, exactly as `make` uses it): copied from the
 * cache when an earlier render made it, else made by `make` (which writes `out`, in `dir`, and returns its path), then
 * kept when the disk has room. Returns the output's path. Any trouble with the cache only costs the reuse.
 */
export async function cachedStage({ name, dir, inputs, out, log = () => {} }, make) {
  if (!enabled()) return make();
  let kept = null;
  try {
    kept = path.join(stageDir(), `${await stageKey(name, inputs, dir)}${path.extname(out)}`);
  } catch (err) {
    log(`stage cache: ${name} could not be keyed (${String(err.message).slice(0, 120)})`, null, 'warn');
  }
  if (kept && fs.existsSync(kept)) {
    try {
      fs.copyFileSync(kept, out);
      touch(kept);
      log(`${name}: reused from an earlier render`);
      return out;
    } catch (err) {
      fs.rmSync(out, { force: true });
      log(`stage cache: ${name} could not be reused (${String(err.message).slice(0, 120)})`, null, 'warn');
    }
  }
  const made = (await make()) ?? out;
  if (kept && path.resolve(made) === path.resolve(out)) keep(made, kept, name, log);
  return made;
}

function keep(file, kept, name, log) {
  const part = `${kept}.part`;
  try {
    const size = fs.statSync(file).size;
    if (!(freeBytes() - size >= MIN_FREE_BYTES + marginBytes())) return; // the disk is short: no reuse, no harm
    fs.mkdirSync(path.dirname(kept), { recursive: true });
    fs.copyFileSync(file, part);
    fs.renameSync(part, kept);
  } catch (err) {
    remove(part);
    log(`stage cache: ${name} not kept (${String(err.message).slice(0, 120)})`, null, 'warn');
    return;
  }
  try {
    pruneStages();
  } catch (err) {
    log(`stage cache: clean-up skipped (${String(err.message).slice(0, 120)})`, null, 'warn');
  }
}

/** Removes a file; one Windows holds (an antivirus scan, say) stays for the next clean-up. True when it is gone. */
function remove(file) {
  try {
    fs.rmSync(file, { force: true, maxRetries: 2, retryDelay: 100 });
    return true;
  } catch {
    return false;
  }
}

// The kept results, most recently used first.
function entries(dir) {
  const list = [];
  for (const n of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (n.endsWith('.part')) continue;
    try {
      const s = fs.statSync(path.join(dir, n));
      if (s.isFile()) list.push({ file: path.join(dir, n), size: s.size, mtimeMs: s.mtimeMs });
    } catch {
      // gone since the folder was read
    }
  }
  return list.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

/**
 * Keep the cache under `maxBytes`: the least recently used results go first. Half-written files an hour old go too.
 * @returns {{ removed: number, freedBytes: number }}
 */
export function pruneStages({ maxBytes = BUDGET_BYTES, dir = stageDir() } = {}) {
  if (!fs.existsSync(dir)) return { removed: 0, freedBytes: 0 };
  for (const n of fs.readdirSync(dir).filter((x) => x.endsWith('.part'))) {
    const f = path.join(dir, n);
    try {
      if (Date.now() - fs.statSync(f).mtimeMs > 3600_000) remove(f);
    } catch {
      // gone since the folder was read
    }
  }
  const { drop } = entries(dir).reduce((acc, e) => (acc.kept + e.size <= maxBytes ? { ...acc, kept: acc.kept + e.size } : { ...acc, drop: [...acc.drop, e] }), { kept: 0, drop: [] });
  const gone = drop.filter((e) => remove(e.file));
  return { removed: gone.length, freedBytes: gone.reduce((a, e) => a + e.size, 0) };
}

/**
 * Before a render: when the disk is short of a render's room and the margin, the cache gives up its oldest results
 * until it is not (or it is empty), so the cache is never why a render cannot start.
 * @returns {{ removed: number, freedBytes: number }}
 */
export function makeRoomForRender({ dir = stageDir(), free = freeBytes } = {}) {
  const want = MIN_FREE_BYTES + marginBytes();
  const list = entries(dir).reverse(); // oldest first
  let removed = 0;
  let freedBytes = 0;
  for (const e of list) {
    if (!(free() < want)) break;
    if (!remove(e.file)) continue; // held by Windows for now: the next one goes instead
    removed += 1;
    freedBytes += e.size;
  }
  return { removed, freedBytes };
}
