// HTML move engine: renders a resolved move instance to a PNG sequence with three.js in the app's own headless
// browser (src/moves/html/). frame(t) is pure, only frames inside `instance.spans` are DRAWN, files are
// `mv_<hash>_%04d.png`, and the hash covers the move id + version, params, size, fps, style, length and the stage code
// (htmlMoveHash), so a version bump or a stage change draws again and everything else is a cache hit with 0 frames drawn.
//
// How this differs from engine-svg.js (it is NOT the same file layout): engine-svg.js writes only the span frames and
// ONE hold frame. This engine also writes a copy of the previous picture for every frame in a GAP between spans, so
// file i always shows time i/30 and compose.js can play the files from the start at 30 fps. A count-up-3d of 5 s with
// its default settings therefore writes 151 files (150 for the 5 s at 30 fps + the one hold frame), of which only 61 are
// drawn; the other 90 are copies of a neighbouring picture (the cache stores and hard-links them like any other).
//
// Not wired into render.js: phase 1 makes the engine and the first 3D move callable and tested on their own.
// Off by default: ensureHtmlMoveFrames() refuses to start a browser unless settings.moves.html3d is true.
//
// Safety: the move's scene description is cleaned (normaliseSceneDesc) before it reaches the page; the page loads only
// allow-listed local files; the browser is always closed (finally), on error, timeout and abort, and half-written
// frames are removed.
import fs from 'node:fs';
import path from 'node:path';
import { AppError, invalid } from '../core/errors.js';
import { assertJobActive, jobSignal } from '../core/job-context.js';
import { getMove } from './registry.js';
import { moveHash, cacheHit, storeFrames, hardLinkFrames } from './cache.js';
import { normaliseSceneDesc } from './html/scene-desc.js';
import { openHtmlBrowser } from './html/session.js';
import { stageFingerprint } from './html/assets.js';
import { pngInfo } from './png-probe.js';

/** Frames per second (must match the SVG engine and composeFace). */
export const HTML_FPS = 30;
export const MIN_DURATION = 0.3;
export const MAX_DURATION = 30;
/**
 * Most files one instance may write: the longest clip (MAX_DURATION at 30 fps = 900 pictures) plus its ONE hold frame.
 * Derived from MAX_DURATION so the two limits cannot disagree again (a clip of 29.97..30 s plans 901 files; a
 * constant of 900 refused it as "too many frames" although its duration was allowed).
 */
export const MAX_HTML_FRAMES = MAX_DURATION * HTML_FPS + 1;
/** Whole-render deadline (browser start included). */
export const DEFAULT_TIMEOUT_MS = 180_000;

const HASH = /^[0-9a-f]{40}$/;
const frameName = (hash, i) => `mv_${hash}_${String(i).padStart(4, '0')}.png`;

/** True only when the owner switched 3D effects on in Settings (moves.html3d === true). */
export const html3dEnabled = (settings) => settings?.moves?.html3d === true;

/** Cache hash of a 3D render: move id + version, params, size, fps, style, duration and the stage code. */
export function htmlMoveHash(mod, params, size, style, duration, stage = stageFingerprint()) {
  return moveHash(mod.id, mod.version, params, size, HTML_FPS, { style: style ?? null, engine: 'html', stage }, duration);
}

function inSpans(t, spans) {
  for (const [a, b] of spans) if (t >= a - 1e-9 && t <= b + 1e-9) return true;
  return false;
}

/**
 * Which frames are drawn, and how many files the sequence has.
 * Drawn: frame 0 and every frame (i / 30 s) inside a span. Frames in a gap between spans are not drawn: the picture
 * before the gap is written again, so file i always shows time i/30 (compose.js plays the files from the start at
 * 30 fps and then holds the last one). After the last drawn frame ONE hold copy follows. With no span frame at all
 * there is one still picture (frame 0) and one file.
 * @returns {{ drawn: number[], length: number }} frame numbers to draw, and the number of files written
 */
export function htmlFramePlan(duration, spans) {
  const count = Math.max(1, Math.ceil(duration * HTML_FPS));
  const drawn = [];
  let inside = 0;
  for (let i = 0; i < count; i += 1) {
    const moving = inSpans(i / HTML_FPS, spans);
    if (moving) inside += 1;
    if (moving || i === 0) drawn.push(i);
  }
  return { drawn, length: inside > 0 ? drawn.at(-1) + 2 : 1 };
}

/** Local times (seconds) of the frames that are drawn. */
export function htmlFrameTimes(duration, spans) {
  return htmlFramePlan(duration, spans).drawn.map((i) => i / HTML_FPS);
}

function spansOf(instance) {
  if (instance.spans) return instance.spans;
  const mod = getMove(instance.move, instance.version);
  const params = { ...mod.defaults, ...instance.params };
  return mod.spans(instance.end - instance.start, params);
}

/** How many PNG files renderHtmlFrames writes for `instance`. */
export function countHtmlFrames(instance) {
  return htmlFramePlan(instance.end - instance.start, spansOf(instance)).length;
}

/** Check an instance and work out what to draw. Throws before any browser starts. */
function prepare(instance, style) {
  const mod = getMove(instance.move, instance.version);
  if (mod.engine !== 'html') throw invalid(`${mod.id} is not a 3D (HTML) move`);
  const d = instance.end - instance.start;
  if (!Number.isFinite(d) || d < MIN_DURATION || d > MAX_DURATION) throw invalid(`duration must be between ${MIN_DURATION} and ${MAX_DURATION} seconds`);
  if (typeof instance.hash !== 'string' || !HASH.test(instance.hash)) throw invalid('hash must be 40 hex characters');
  const params = { ...mod.defaults, ...instance.params };
  const valid = mod.validate(params);
  if (!valid.ok) throw invalid(valid.reason);
  const spans = spansOf(instance);
  const plan = htmlFramePlan(d, spans);
  if (plan.length > MAX_HTML_FRAMES) throw invalid(`too many frames (more than ${MAX_HTML_FRAMES})`);
  return { mod, params, d, plan, size: mod.size(params, style) };
}

const abortError = (signal) => (signal?.reason instanceof AppError ? signal.reason : new AppError('html_aborted', 'The 3D effect render was stopped', { status: 409 }));

/** Abort + deadline in one place. race(p) settles with p, or rejects as soon as the signal aborts or time runs out. */
function makeGuard(signal, timeoutMs) {
  let fail;
  const stop = new Promise((_, reject) => { fail = reject; });
  stop.catch(() => {});
  const onAbort = () => fail(abortError(signal));
  const timer = setTimeout(() => fail(new AppError('html_timeout', `The 3D effect took longer than ${Math.round(timeoutMs / 1000)} s`, { status: 504, retryable: true })), timeoutMs);
  signal?.addEventListener('abort', onAbort, { once: true });
  return {
    check() { if (signal?.aborted) throw abortError(signal); },
    race(promise) {
      promise.catch?.(() => {}); // a call still running when we give up must not become an unhandled rejection
      return Promise.race([promise, stop]);
    },
    dispose() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    },
  };
}

/**
 * Draw the planned frames through `tab` and write every file of the sequence into `dir` (the `files` array fills as
 * they are written, so a failure can remove what was written). Frames in a gap carry the picture before the gap;
 * one hold frame follows the last drawn one.
 */
async function drawSequence({ tab, mod, params, style, d, size, plan, hash, dir, guard, files }) {
  const drawn = new Set(plan.drawn);
  let last = null;
  const put = async (png) => {
    const file = path.join(dir, frameName(hash, files.length));
    files.push(file);
    await fs.promises.writeFile(file, png);
  };
  for (let i = 0; i <= plan.drawn.at(-1); i += 1) {
    if (drawn.has(i)) {
      guard.check();
      assertJobActive();
      const desc = normaliseSceneDesc(mod.frame(i / HTML_FPS, d, params, style));
      last = await guard.race(tab.render(desc));
      const info = pngInfo(last);
      if (info.w !== size.w || info.h !== size.h) throw new AppError('html_bad_frame', `The 3D picture has the wrong size (${info.w}x${info.h}, expected ${size.w}x${size.h})`, { status: 502 });
    }
    await put(last); // a gap frame carries the picture before the gap
  }
  if (plan.length > files.length) await put(last); // the one hold frame
}

/**
 * Render a 3D move instance to a PNG sequence in `dir`.
 * @param {{uid, move, version, hash, params, spans, start, end}} instance resolved move instance
 * @param {string} dir render directory to write frames into
 * @param {object} style style tokens passed to move.frame / move.size
 * @param {{ launch?: Function, signal?: AbortSignal, timeoutMs?: number }} [opts] `signal` defaults to the running job's
 * @returns {Promise<{ files: string[], framesDrawn: number, net: object }>}
 */
export async function renderHtmlFrames(instance, dir, style, { launch, signal = jobSignal(), timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const job = prepare(instance, style);
  fs.mkdirSync(dir, { recursive: true });
  const guard = makeGuard(signal, timeoutMs);
  const files = [];
  let session = null;
  let opening = null;
  let failure = null;
  try {
    guard.check();
    opening = openHtmlBrowser({ launch, width: job.size.w, height: job.size.h });
    session = await guard.race(opening);
    const tab = await guard.race(session.openTab());
    await drawSequence({ ...job, tab, style, hash: instance.hash, dir, guard, files });
    return { files, framesDrawn: job.plan.drawn.length, net: tab.net };
  } catch (err) {
    failure = err;
    for (const f of files) fs.rmSync(f, { force: true });
    throw err;
  } finally {
    guard.dispose();
    if (!session && opening) {
      // gave up while the browser was still starting: close it as soon as it is up, so no process is left
      opening.then((s) => s.close()).catch(() => {});
    }
    if (session) {
      try {
        await session.close();
      } catch (closeErr) {
        if (!failure) throw closeErr; // a close problem never hides the real error, but is not hidden either
      }
    }
  }
}

/**
 * The entry a render hook calls: gated by moves.html3d, cache-aware. `instance.hash` must equal
 * htmlMoveHash(mod, {...mod.defaults, ...instance.params}, mod.size(params, style), style, end - start); anything else is refused.
 * Cache hit: the frames are hard-linked into `dir`, no browser starts, framesDrawn is 0.
 * Miss: renderHtmlFrames, then the frames are stored in the cache (only after a complete render).
 * @param {{ settings?: object, launch?: Function, signal?: AbortSignal, timeoutMs?: number }} opts
 * @returns {Promise<{ files: string[], framesDrawn: number, cached: boolean }>}
 */
export async function ensureHtmlMoveFrames(instance, dir, style, { settings, ...opts } = {}) {
  if (!html3dEnabled(settings)) {
    throw new AppError('html3d_off', '3D effects are off', { status: 409, hint: 'Turn on 3D effects in Settings to use them.' });
  }
  const { mod, params, d, size } = prepare(instance, style);
  // The hash names the cache folder and the files: it must be the hash of exactly this move, these settings (defaults
  // filled in), this size and style and this length, or an instance could be served another effect's cached frames.
  if (instance.hash !== htmlMoveHash(mod, params, size, style, d)) {
    throw invalid('hash does not match this move, its settings, its style and its length');
  }
  fs.mkdirSync(dir, { recursive: true });
  const pattern = `mv_${instance.hash}_%04d.png`;
  if (cacheHit(instance.hash)) {
    hardLinkFrames(instance.hash, dir, pattern);
    const files = fs.readdirSync(dir).filter((n) => n.startsWith(`mv_${instance.hash}_`)).sort().map((n) => path.join(dir, n));
    return { files, framesDrawn: 0, cached: true };
  }
  const { files, framesDrawn } = await renderHtmlFrames(instance, dir, style, opts);
  storeFrames(instance.hash, dir, pattern);
  return { files, framesDrawn, cached: false };
}
