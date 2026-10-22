// Forward-then-backward (bounce) loop for an AI clip.
// A plain loop jumps from the last frame back to frame zero — visibly jarring on
// a slow-push clip (the laptop lid snapping open again).  A bounce ends on its
// own first frame, so a loop of the bounced clip plays ping-pong: forward,
// backward, forward, … with no jump.
//
// The filter trims one frame from the start of the reversed half so the turning
// frame (the last frame of the forward pass) is not shown twice:
//   [0:v]split[f][b];[b]reverse,trim=start_frame=1,setpts=PTS-STARTPTS[r];[f][r]concat=n=2:v=1:a=0
// Result: [0,1,…,N-1,N-2,…,1,0] — duration ≈ 2×original − 1 frame.
//
// Reversing a clip holds every decoded frame in memory; at 960×960 30 fps that
// is ~41 MB/s.  Above MAX_BOUNCE_S, or above MAX_BOUNCE_BYTES of frames, the
// memory cost is too high for a background task: bounceClip returns null and
// the caller falls back to today's plain loop.

import fs from 'node:fs';
import path from 'node:path';
import { jobSignal } from '../core/job-context.js';
import { ffmpeg, probe } from './ffmpeg.js';

// A reverse needs every frame in RAM.  8 s of 960×960 ≈ 330 MB — safe for a
// background task; beyond 12 s the risk of OOM is too high.
export const MAX_BOUNCE_S = 12;

// The frames a reverse may hold: 12 s of a 960×960 AI clip at 30 fps (~500 MB) fits; a 1080×1920 upload is
// refused past ~5.5 s (the laptop often has under 1 GB free).
export const MAX_BOUNCE_BYTES = 512 * 1024 * 1024;

// A reverse of 12 s takes well under a minute; past this the render plays the plain loop instead of waiting.
const BOUNCE_TIMEOUT_MS = 3 * 60_000;

// Bytes per decoded pixel: 8-bit 4:2:0 (what generators and phones write) is 1.5; anything else counts as 3.
const bytesPerPixel = (pixFmt) => (/^(yuvj?420p|nv12|nv21)$/.test(String(pixFmt ?? '')) ? 1.5 : 3);

const frameRate = (r) => {
  const [n, d] = String(r ?? '').split('/').map(Number);
  return d > 0 ? n / d : n;
};

/** The bytes of frames reversing this clip holds, or null when its picture cannot be measured. */
function decodedBytes(info) {
  const v = (info?.streams ?? []).find((s) => s.codec_type === 'video');
  const seconds = Number(info?.format?.duration);
  const fps = [frameRate(v?.avg_frame_rate), frameRate(v?.r_frame_rate)].find((f) => Number.isFinite(f) && f > 0);
  if (!(v?.width > 0 && v?.height > 0 && seconds > 0 && fps)) return null;
  return v.width * v.height * bytesPerPixel(v.pix_fmt) * fps * seconds;
}

// Match the intermediate encode quality used by encodeStockClip (split.js INTERMEDIATE_CRF = 12).
// Defined here to avoid a circular import (split.js imports from bounce.js).
const BOUNCE_CRF = 12;
const BOUNCE_FPS = 30;

/**
 * Write `srcPath` as a ping-pong clip to `outPath` (video only, no audio).
 * Returns `outPath` on success, or null when the source is longer than
 * MAX_BOUNCE_S, holds more than `maxBytes` of frames, or cannot be measured.
 * A reverse that fails rejects, and leaves no half-written `outPath`.
 *
 * @param {string} srcPath - Source video file.
 * @param {string} outPath - Destination file (created, never mutated in place).
 * @param {{ signal?: AbortSignal, timeoutMs?: number, maxBytes?: number }} [opts]
 * @returns {Promise<string|null>}
 */
export async function bounceClip(srcPath, outPath, { signal, timeoutMs = BOUNCE_TIMEOUT_MS, maxBytes = MAX_BOUNCE_BYTES } = {}) {
  // Refuse early so the caller never waits for an OOM-prone reverse; a clip that cannot be measured is refused too.
  const info = await probe(srcPath).catch(() => null);
  const seconds = Number(info?.format?.duration);
  const bytes = decodedBytes(info);
  if (!(seconds <= MAX_BOUNCE_S) || bytes === null || bytes > maxBytes) return null;

  // forward[0..N-1] then reversed[N-2..0]: trim=start_frame=1 on the reversed
  // half drops the shared turning frame (frame N-1), so it appears exactly once.
  const filter = '[0:v]split[f][b];[b]reverse,trim=start_frame=1,setpts=PTS-STARTPTS[r];[f][r]concat=n=2:v=1:a=0[v]';
  try {
    await ffmpeg([
      '-i', srcPath,
      '-filter_complex', filter,
      '-map', '[v]',
      '-c:v', 'libx264',
      '-preset', 'superfast',
      '-crf', String(BOUNCE_CRF),
      '-r', String(BOUNCE_FPS),
      '-g', String(BOUNCE_FPS / 2),
      '-bf', '2',
      '-pix_fmt', 'yuv420p',
      '-an',
      outPath,
    ], { signal, timeoutMs });
  } catch (err) {
    fs.rmSync(outPath, { force: true }); // never leave a half-written clip for anything to pick up
    throw err;
  }
  return outPath;
}

/**
 * bounceClip inside a render: a reverse that fails (memory, a clip FFmpeg cannot reverse, the time limit) is logged
 * and reported, and the caller plays today's plain loop instead of failing the render. A cancelled render stays
 * cancelled. `failed` (not a refusal for size) tells the caller the plain loop is not the clip's final form.
 *
 * @returns {Promise<{ file: string|null, failed: boolean }>}
 */
export async function bounceForRender(srcPath, outPath, { signal, log = () => {}, ...opts } = {}) {
  try {
    return { file: await bounceClip(srcPath, outPath, { signal, ...opts }), failed: false };
  } catch (err) {
    if (signal?.aborted || jobSignal()?.aborted) throw err;
    log(`AI clip ${path.basename(srcPath)}: plays as a plain loop, the forward-and-back copy failed (${String(err?.message ?? err).slice(0, 160)})`, null, 'warn');
    return { file: null, failed: true };
  }
}
