// Jump cuts, the way a human editor tightens a talking video: long pauses (and "um"/"uh" when
// they are reliably transcribed) are removed from your recording, keeping a short natural
// breath around every phrase. Pauses come from the SOUND itself (silence detection), never
// from speech-recognition word times: those can be wrong (e.g. Hinglish translated into
// English), and a wrong time must never cut real speech. Cuts sit on video-frame boundaries
// so a camera clip's picture and sound are cut at exactly the same instants (lip sync stays exact).
import fs from 'node:fs';
import path from 'node:path';
import { ffmpeg } from './ffmpeg.js';

const FILLER = /^(u+m+|u+h+m*|e+r+m+|h+m+|m+h*m+)[.,!?]*$/i;
// FFmpeg's expression parser rejects a select() sum of ~95+ terms, so at most this many kept
// segments: beyond it only the longest pauses are cut (a Short never gets close).
export const MAX_SEGMENTS = 80;

/** "um", "uh", "erm", "hmm" … as transcribed. */
export const isFiller = (text) => String(text).length <= 12 && FILLER.test(String(text).trim());

/** Join neighbouring [start, end] spans when `joinable(previous, next)` says so. */
// Linear: builds a fresh result array (inputs untouched; a joined span is a new pair).
const joinSpans = (spans, joinable) => {
  const out = [];
  for (const span of spans) {
    const last = out.at(-1);
    if (last && joinable(last, span)) out[out.length - 1] = [last[0], Math.max(last[1], span[1])];
    else out.push(span);
  }
  return out;
};

/** Keep only the `max - 1` longest gaps as cuts; shorter pauses stay in. */
function capSegments(segs, max) {
  if (segs.length <= max) return segs;
  const cutAfter = new Set(segs.slice(1).map((seg, i) => ({ i, len: seg[0] - segs[i][1] })).sort((x, y) => y.len - x.len).slice(0, max - 1).map((g) => g.i));
  return segs.reduce((acc, seg, i) => (i === 0 || cutAfter.has(i - 1) ? [...acc, seg] : [...acc.slice(0, -1), [acc.at(-1)[0], seg[1]]]), []);
}

/**
 * Plan the parts of the recording to keep.
 * @param pauses [[start, end], ...] measured silences (seconds)
 * @param fillers [[start, end], ...] "um"/"uh" to remove — only from a trustworthy transcript
 * @returns [[start, end], ...] kept segments, snapped to the frame grid (≤ MAX_SEGMENTS)
 */
export function planCuts({ pauses = [], fillers = [], total, maxPause = 0.35, lead = 0.12, tail = 0.2, fps = 30 }) {
  const frame = 1 / fps;
  const snap = (t) => Math.round(t * fps) / fps;
  // Each long pause shrinks to a breath: `tail` after the phrase before it, `lead` before the
  // next (a little more after the very last phrase; the silence before the first is cut away).
  const fromPauses = pauses
    .filter(([s, e]) => Number.isFinite(s) && Number.isFinite(e) && e - s > maxPause)
    .map(([s, e]) => [s <= 0.01 ? 0 : s + tail, e >= total - 0.01 ? total : e - lead])
    .map(([s, e]) => (e >= total - 0.01 && s > 0 ? [s + 0.15, e] : [s, e]));
  const cuts = joinSpans(
    [...fromPauses, ...fillers.filter(([s, e]) => Number.isFinite(s) && Number.isFinite(e))]
      .map(([s, e]) => [Math.max(0, s), Math.min(total, e)])
      .filter(([s, e]) => e - s > frame)
      .sort((x, y) => x[0] - y[0]),
    (a, b) => b[0] <= a[1],
  );
  // Keep the complement of the cuts.
  const kept = [];
  let cursor = 0;
  for (const [s, e] of cuts) {
    if (s > cursor) kept.push([cursor, s]);
    cursor = Math.max(cursor, e);
  }
  if (cursor < total) kept.push([cursor, total]);
  const snapped = kept.map(([a, b]) => [snap(a), snap(Math.min(total, b))]).filter(([a, b]) => b - a > frame);
  if (!snapped.length) return [[0, total]];
  return capSegments(joinSpans(snapped, (a, b) => b[0] <= a[1]), MAX_SEGMENTS);
}

export const keptSeconds = (segs) => segs.reduce((a, [s, e]) => a + (e - s), 0);

/** Map a time in the original recording to the tightened one. */
export function remapTime(t, segs) {
  let removed = 0;
  let prevEnd = 0;
  for (const [s, e] of segs) {
    removed += Math.max(0, s - prevEnd);
    if (t < s) return Math.max(0, s - removed);
    if (t <= e) return t - removed;
    prevEnd = e;
  }
  return Math.max(0, prevEnd - removed);
}

// Half-open [start, end) on the 30 fps grid, compared half a frame early so a frame that sits
// exactly on a boundary is never lost or doubled to rounding. Audio and video use the same
// expression on the same grid, so they keep exactly the same number of 1/30 s slices.
const FPS = 30;
const HALF = 1 / (2 * FPS);
const selectExpr = (segs) => segs.map(([s, e]) => `gte(t\\,${(s - HALF).toFixed(5)})*lt(t\\,${(e - HALF).toFixed(5)})`).join('+');

/** Cut an audio file (and, for camera/avatar clips, the video) to the kept segments. */
export async function applyCuts({ dir, wav, video = null, segs }) {
  if (segs.length > MAX_SEGMENTS) throw new Error(`Too many cuts (${segs.length})`);
  const expr = selectExpr(segs);
  const wavOut = path.join(dir, 'narration_tight.wav');
  const videoOut = video ? path.join(dir, 'presenter_tight.mp4') : null;
  try {
    // 1600-sample packets at 48 kHz = one video frame each, so audio is cut on the same grid.
    await ffmpeg(['-i', wav, '-af', `aresample=48000,asetpts=PTS-STARTPTS,asetnsamples=n=1600:p=0,aselect='${expr}',asetpts=N/SR/TB`, '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', wavOut], { cwd: dir, timeoutMs: 10 * 60_000 });
    if (videoOut) {
      // Constant 30 fps first: phone clips are often variable-rate, which would drift after cuts.
      await ffmpeg(['-i', video, '-vf', `setpts=PTS-STARTPTS,fps=${FPS},select='${expr}',setpts=N/${FPS}/TB`, '-an', '-c:v', 'libx264', '-preset', 'superfast', '-crf', '16', '-pix_fmt', 'yuv420p', videoOut], { cwd: dir, timeoutMs: 20 * 60_000 });
    }
  } catch (err) {
    for (const f of [wavOut, videoOut].filter(Boolean)) fs.rmSync(f, { force: true });
    throw err;
  }
  return { wav: wavOut, video: videoOut };
}
