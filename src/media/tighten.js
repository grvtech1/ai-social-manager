// Jump cuts, the way a human editor tightens a talking video: long pauses (and "um"/"uh" when
// they are reliably transcribed) are removed from your recording, keeping a short natural
// breath around every phrase. Pauses come from the SOUND itself (silence detection), never
// from speech-recognition word times: those can be wrong (e.g. Hinglish translated into
// English), and a wrong time must never cut real speech. Cuts sit on video-frame boundaries
// so a camera clip's picture and sound are cut at exactly the same instants (lip sync stays exact).
import fs from 'node:fs';
import path from 'node:path';
import { ffmpeg } from './ffmpeg.js';
import { INTERMEDIATE_CRF } from './split.js';
import { cachedStage } from './stage-cache.js';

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
// exactly on a boundary is never lost or doubled to rounding. The sound is cut on the same grid
// (frame n = samples [1600n, 1600(n+1)) at 48 kHz), so picture and sound keep exactly the same
// 1/30 s slices.
const FPS = 30;
const HALF = 1 / (2 * FPS);
const RATE = 48000;
// Every join of the sound fades out and back in over 12 ms: a cut never clicks (room noise or a
// breath is rarely at zero where it is cut).
export const CUT_FADE = 0.012;
const selectExpr = (segs) => segs.map(([s, e]) => `gte(t\\,${(s - HALF).toFixed(5)})*lt(t\\,${(e - HALF).toFixed(5)})`).join('+');

/**
 * The kept parts of 16-bit mono samples (`rate` Hz) back to back, each join faded out and in over
 * CUT_FADE (shorter for a part under two fades); the outer edges are left as they are. A new array.
 */
export function cutSamples(input, segs, rate = RATE) {
  const fade = Math.round(CUT_FADE * rate);
  const parts = segs.map(([s, e]) => [Math.min(input.length, Math.round(s * rate)), Math.min(input.length, Math.round(e * rate))]).filter(([a, b]) => b > a);
  const out = new Int16Array(parts.reduce((n, [a, b]) => n + (b - a), 0));
  let o = 0;
  parts.forEach(([a, b], k) => {
    const len = b - a;
    const f = Math.max(1, Math.min(fade, Math.floor(len / 2)));
    for (let i = 0; i < len; i += 1) {
      let g = 1;
      if (k > 0 && i < f) g = i / f;
      if (k < parts.length - 1 && i >= len - f) g = Math.min(g, (len - 1 - i) / f);
      out[o + i] = Math.round(input[a + i] * g);
    }
    o += len;
  });
  return out;
}

/** A 16-bit mono WAV file's bytes. */
export function wavBytes(samples, rate = RATE) {
  const data = Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength);
  return Buffer.concat([wavHeader(data.length, rate), data]);
}

/** A 16-bit mono WAV file of `samples`: its header, then the samples as they are (no joined copy). */
function writeWav(file, samples, rate = RATE) {
  const fd = fs.openSync(file, 'w');
  try {
    for (const part of [wavHeader(samples.byteLength, rate), Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength)]) {
      for (let done = 0; done < part.length;) done += fs.writeSync(fd, part, done, part.length - done);
    }
  } finally {
    fs.closeSync(fd);
  }
}

/** The 44-byte header of a 16-bit mono WAV holding `bytes` bytes of samples. */
function wavHeader(bytes, rate = RATE) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0, 'ascii');
  h.writeUInt32LE(36 + bytes, 4);
  h.write('WAVEfmt ', 8, 'ascii');
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36, 'ascii');
  h.writeUInt32LE(bytes, 40);
  return h;
}

/** Cut an audio file (and, for camera/avatar clips, the video) to the kept segments. */
export async function applyCuts({ dir, wav, video = null, segs, log = () => {} }) {
  if (segs.length > MAX_SEGMENTS) throw new Error(`Too many cuts (${segs.length})`);
  const expr = selectExpr(segs);
  const wavOut = path.join(dir, 'narration_tight.wav');
  const raw = path.join(dir, 'narration_cut.s16');
  const videoOut = video ? path.join(dir, 'presenter_tight.mp4') : null;
  try {
    // The sound as plain 48 kHz samples from its first one, cut here sample-exactly with a fade at each join.
    await ffmpeg(['-i', wav, '-af', `aresample=${RATE},asetpts=PTS-STARTPTS`, '-ac', '1', '-ar', String(RATE), '-f', 's16le', '-c:a', 'pcm_s16le', raw], { cwd: dir, timeoutMs: 10 * 60_000 });
    const bytes = fs.readFileSync(raw);
    // A view on the read bytes (no copy) when they sit on an even offset, as a large file's do.
    const samples = bytes.byteOffset % 2 === 0
      ? new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.length / 2))
      : new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length - (bytes.length % 2)));
    writeWav(wavOut, cutSamples(samples, segs));
    if (videoOut) {
      // Constant 30 fps first: phone clips are often variable-rate, which would drift after cuts. Kept by the clip and
      // the cuts (stage-cache.js): a render with the same cuts copies it instead of encoding his clip again.
      await cachedStage({ name: 'cut clip', dir, inputs: { video, segs, fps: FPS, crf: INTERMEDIATE_CRF }, out: videoOut, log }, async () => {
        await ffmpeg(['-i', video, '-vf', `setpts=PTS-STARTPTS,fps=${FPS},select='${expr}',setpts=N/${FPS}/TB`, '-an', '-c:v', 'libx264', '-preset', 'superfast', '-crf', String(INTERMEDIATE_CRF), '-pix_fmt', 'yuv420p', videoOut], { cwd: dir, timeoutMs: 20 * 60_000 });
        return videoOut;
      });
    }
  } catch (err) {
    for (const f of [wavOut, videoOut].filter(Boolean)) fs.rmSync(f, { force: true });
    throw err;
  } finally {
    fs.rmSync(raw, { force: true });
  }
  return { wav: wavOut, video: videoOut };
}
