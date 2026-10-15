// Real pauses in a recording (quiet stretches, relative to this room and how loud you speak), used to
// correct Whisper's word times: it often stretches the word next to a pause over the pause
// ("And" timed 13.2–15.1 s when it was said at 15.0 s). Corrected times make jump cuts remove
// the whole pause and keep captions from lingering on one word.
import fs from 'node:fs';
import path from 'node:path';
import { audioStats, ffmpeg } from './ffmpeg.js';

const WINDOW = 0.05; // seconds per loudness window

/** Loudness (RMS, dB) of every 50 ms of the recording; digital silence counts as -120 dB. */
export async function levelWindows(wav) {
  // Written to a file next to the recording: the log FFmpeg prints is kept only in part.
  const dir = path.dirname(wav);
  const name = `levels_${process.pid}_${Date.now()}.txt`;
  try {
    await ffmpeg(['-i', path.basename(wav), '-af', `aresample=48000,asetnsamples=${48000 * WINDOW},astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=${name}`, '-f', 'null', '-'], { cwd: dir, timeoutMs: 5 * 60_000 });
    const text = fs.readFileSync(path.join(dir, name), 'utf8');
    return [...text.matchAll(/RMS_level=(-?[\d.]+|-inf)/g)].map((m) => (m[1] === '-inf' ? -120 : Number(m[1]))).map((db) => (Number.isFinite(db) ? db : -120));
  } finally {
    fs.rmSync(path.join(dir, name), { force: true });
  }
}

/** Quiet level (10th percentile) and speaking level (90th) of the loudness windows, in dB. */
export function levelSpread(levels) {
  if (levels.length < 10) return null;
  const sorted = [...levels].sort((a, b) => a - b);
  const at = (q) => sorted[Math.floor(q * (sorted.length - 1))];
  return { floorDb: at(0.1), speechDb: at(0.9) };
}

/**
 * The silence threshold: between the room's quiet level and your speaking level, measured in
 * this recording. A fixed "18 dB under your voice" fails on quiet phone recordings, where the
 * room sits only ~20 dB under the voice — no pause was ever found there.
 */
export function pauseThreshold(spread, integratedLufs) {
  if (spread && spread.speechDb - spread.floorDb >= 8) {
    const t = spread.floorDb + Math.max(6, 0.35 * (spread.speechDb - spread.floorDb));
    return Math.min(-25, Math.max(-70, Math.min(t, spread.speechDb - 10)));
  }
  return Number.isFinite(integratedLufs) ? Math.min(-30, Math.max(-55, integratedLufs - 18)) : -40;
}

/**
 * The loudness through a moving median of `width` windows (a new array). In a noisy room a lone
 * 50 ms spike inside a pause broke it into crumbs too short to count, and no jump cut was made
 * (15 Oct); a lone quiet window inside a word is smoothed away the same way.
 */
export function steadyLevels(levels, width = 3) {
  const half = Math.floor(width / 2);
  const last = levels.length - 1;
  // The first and last windows repeat at the ends, so the median there is never pulled by one side.
  return levels.map((_, i) => {
    const near = Array.from({ length: 2 * half + 1 }, (_, k) => levels[Math.min(last, Math.max(0, i - half + k))]).sort((a, b) => a - b);
    return near[half];
  });
}

/** Runs of windows under `thresholdDb` lasting at least `minSeconds`, as [[start, end], ...]. */
export function quietRuns(levels, thresholdDb, total, minSeconds) {
  const runs = [];
  let start = null;
  levels.forEach((db, i) => {
    if (db < thresholdDb) {
      if (start === null) start = i;
    } else if (start !== null) {
      runs.push([start * WINDOW, i * WINDOW]);
      start = null;
    }
  });
  if (start !== null) runs.push([start * WINDOW, total]);
  return runs.map(([s, e]) => [s, Math.min(e, total)]).filter(([s, e]) => e - s >= minSeconds - 1e-9);
}

/**
 * [[start, end], ...] pauses of at least `minSeconds`, judged on 50 ms loudness windows (an
 * editor's view of the waveform). Sample-by-sample silence detection misses pauses in a room
 * with steady noise: noise averaging -52 dB still peaks near -42 dB.
 */
export async function detectPauses(wav, total, { minSeconds = 0.2 } = {}) {
  const [{ integratedLufs }, levels] = await Promise.all([audioStats(wav), levelWindows(wav)]);
  return quietRuns(steadyLevels(levels), pauseThreshold(levelSpread(levels), integratedLufs), total, minSeconds);
}

/**
 * How the voice was recorded, before any clean-up: integrated loudness, and the speaking and
 * room levels (dB) of the 50 ms windows. QC turns these into advice for the next take.
 */
export async function recordingLevels(wav) {
  const [{ integratedLufs }, levels] = await Promise.all([audioStats(wav), levelWindows(wav)]);
  const spread = levelSpread(levels);
  return { rawLufs: Number.isFinite(integratedLufs) ? integratedLufs : null, speechDb: spread?.speechDb ?? null, floorDb: spread?.floorDb ?? null };
}

/**
 * Trim each heard word to the sound around it: a word that starts inside a pause starts when
 * the pause ends; a word that ends inside a pause ends when it begins. A word lying wholly
 * inside a "pause" (a quiet word) is left alone.
 */
export function fitWordsToPauses(words, pauses) {
  return words.map((w) => {
    if (!Number.isFinite(w.start) || !Number.isFinite(w.end)) return w;
    const start = pauses.reduce((t, [s, e]) => (t >= s && t < e && e < w.end ? e : t), w.start);
    const end = pauses.reduce((t, [s, e]) => (t > s && t <= e && s > start ? s : t), w.end);
    return start === w.start && end === w.end ? w : { ...w, start, end };
  });
}
