// settings.mjs - one place that turns CLI options into render settings, so render.mjs, assemble.mjs and make.mjs compute the SAME window keys.
//   --preview = 540x960 (device scale 0.5), jpeg frames, crf 23 / veryfast: ~3x faster, for polish and jury loops. Never mixed with full-size windows
//   (the settings are part of the cache key) and gates run with scaled boxes.
//   The window cache of a reel lives in <scratch>/<reel id>/ (reel id = folder name + a hash of the spec path): two reels sharing a scratch folder can neither
//   prune nor "stale-assemble" each other's windows (found by the review).
//   --reel-id <id> (CLI only, never the spec) replaces that folder name, so moving or copying the spec keeps its window cache (R3 phase 0, F1). Two reels given
//   the SAME id share one folder: they reuse each other's windows and --prune of one deletes the windows of the other. Give each reel its own id.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { SCRATCH } from './paths.mjs';
import { specFps } from './spec.mjs';
import { EngineError } from './result.mjs';

export function makeOpt(args) {
  return (k, d = null) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
}

/**
 * a numeric CLI option: `dflt` when the flag is absent; a value that is not a finite number >= 0 (or a missing value) is a `usage` error. It used to become NaN, and a NaN
 * silently rendered the whole reel or failed late as render_failed (fix round 1, Sonnet L5).
 */
export function numberOpt(opt, k, dflt) {
  const v = opt(k);
  if (v === null) return dflt;
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n) || n < 0) throw new EngineError('usage', `--${k} must be a number (0 or more), got ${v === undefined ? 'nothing' : JSON.stringify(v)}`);
  return n;
}

export const reelId = (S) => `${path.basename(S.dir).replace(/[^\w.-]/g, '_')}-${crypto.createHash('sha1').update(S.file.toLowerCase()).digest('hex').slice(0, 6)}`;

const REEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/, WIN_DEVICE_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;   // a Windows device name is a device in any case, with or without an extension

/**
 * --reel-id is a folder name: 1-64 of A-Z a-z 0-9 . _ - from a letter or digit, never "..", never ending in "." (Windows drops it: "abc." would be the folder "abc"), and on Windows
 * never a device name (CON, nul, Com1 ...). With `scratchBase` given, on Windows an id that differs from an existing folder there only by case is refused (same folder, other spelling).
 */
export function checkReelId(id, scratchBase = null) {
  const ok = typeof id === 'string' && REEL_ID_RE.test(id) && !id.endsWith('.') && !id.includes('..') && !(process.platform === 'win32' && WIN_DEVICE_RE.test(id));
  if (!ok) throw new EngineError('spec_invalid', `--reel-id ${JSON.stringify(id ?? null)} is not a valid reel id: use 1-64 characters from A-Z a-z 0-9 . _ - starting with a letter or digit, without ".." and not ending in a dot${process.platform === 'win32' ? ', and not a Windows device name (CON, NUL, COM1 ...)' : ''}`);
  if (process.platform === 'win32' && scratchBase) {
    let names = []; try { names = fs.readdirSync(scratchBase); } catch { /* no scratch folder yet */ }
    const twin = names.find((n) => n !== id && n.toLowerCase() === id.toLowerCase());
    if (twin) throw new EngineError('spec_invalid', `--reel-id ${JSON.stringify(id)} names the same folder as the existing reel "${twin}" in ${scratchBase} (Windows ignores case): use the exact spelling "${twin}" to share it, or another id`);
  }
  return id;
}

export function renderSettings(S, args) {
  const opt = makeOpt(args), preview = args.includes('--preview');
  const shot = opt('shot', preview ? 'jpeg' : 'png');
  const fps = specFps(S), segS = numberOpt(opt, 'seg', 8);
  if (!(segS > 0)) throw new EngineError('usage', `--seg must be a positive number of seconds (got ${opt('seg')})`);
  const gpuReq = opt('gpu', 'auto');
  if (!['auto', 'swiftshader', 'd3d11'].includes(gpuReq)) throw new EngineError('usage', `--gpu must be auto, swiftshader or d3d11 (got ${JSON.stringify(gpuReq)})`);
  const enc = { fps, crf: numberOpt(opt, 'crf', preview ? 23 : 17), preset: opt('preset', preview ? 'veryfast' : 'fast'), codec: shot === 'jpeg' ? 'jpeg' : 'png' };
  const scratchBase = path.resolve(opt('scratch', S.raw.scratch ? path.resolve(S.dir, S.raw.scratch) : SCRATCH));          // a relative spec scratch is relative to the spec folder, as the path check assumes (fix round 1, L1)
  const id = args.includes('--reel-id') ? checkReelId(opt('reel-id'), scratchBase) : reelId(S);
  return {
    preview, shot, enc, fps, segS,
    reelId: id,
    dsf: preview ? 0.5 : 1,
    motion: opt('motion', 'on'),
    gateMode: opt('gate', 'on'),
    gpuReq,
    scratchBase,                                        // what a child process must be given as --scratch
    scratch: path.join(scratchBase, id),                // where this reel's windows live
  };
}

/** the options windowKeys() needs */
export const keyOpts = (cfg, mouthFile) => ({ segS: cfg.segS, enc: cfg.enc, shot: cfg.shot, motion: cfg.motion, dsf: cfg.dsf, mouthFile });
