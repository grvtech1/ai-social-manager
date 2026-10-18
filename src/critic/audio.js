// The critic's listen to a finished video (measured, never by ear):
//   - loudness as published (stereo, integrated LUFS) and the true peak;
//   - the balance of the two sides (his voice belongs in the middle);
//   - words cut: speech running right up to a cut (102: the clipped last "ko"), or speech that stops dead into
//     digital silence (a word clipped before a pause or at the end; a spoken word dies away into the room).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { audioStats, ffmpeg } from '../media/ffmpeg.js';

/** The sound of `file` as float samples: one Float32Array per channel. */
export async function decodePcm(file, { rate = 16000, channels = 1 } = {}) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-critic-a-'));
  try {
    const raw = path.join(work, 'pcm.f32');
    await ffmpeg(['-y', '-v', 'error', '-i', file, '-vn', '-ac', String(channels), '-ar', String(rate), '-f', 'f32le', raw], { timeoutMs: 10 * 60_000 });
    const buf = fs.readFileSync(raw);
    const all = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.length / 4));
    const n = Math.floor(all.length / channels);
    return Array.from({ length: channels }, (_, c) => {
      const out = new Float32Array(n);
      for (let i = 0; i < n; i += 1) out[i] = all[i * channels + c];
      return out;
    });
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/** The level (dBFS) of each `frameMs` window of a channel. */
export function frameLevels(x, rate, frameMs = 10) {
  const n = Math.max(1, Math.round((rate * frameMs) / 1000));
  const out = new Float64Array(Math.floor(x.length / n));
  for (let f = 0; f < out.length; f += 1) {
    let s = 0;
    for (let i = f * n; i < (f + 1) * n; i += 1) s += x[i] * x[i];
    out[f] = 10 * Math.log10(s / n + 1e-12);
  }
  return out;
}

const percentile = (arr, p) => {
  const s = Float64Array.from(arr).sort();
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : -120;
};

/**
 * Where speech is cut: { threshold, atCuts: [{ t, ms }], deadStops: [{ t, ms }] } (t in s, ms of speech before).
 * Speech is a 10 ms window at least `floorAboveDb` over the quiet (10th percentile) and at most `belowSpeechDb`
 * under the voice (90th percentile). atCuts: speech running right up to one of `cuts` for `warnMs` or more.
 * deadStops: speech for `warnMs` or more that drops at once (one window) to near-digital silence (under -65 dBFS
 * and 30 dB under the speech line); a spoken word dies away over several windows into the room's sound.
 */
export function cutWords(levels, { cuts = [], frameMs = 10, warnMs = 30, floorAboveDb = 12, belowSpeechDb = 18 } = {}) {
  const floor = percentile(levels, 0.1);
  const voice = percentile(levels, 0.9);
  const threshold = Math.max(floor + floorAboveDb, voice - belowSpeechDb);
  const speech = (f) => f >= 0 && f < levels.length && levels[f] >= threshold;
  const runBefore = (end) => {
    let k = 0;
    while (speech(end - 1 - k)) k += 1;
    return k * frameMs;
  };
  const atCuts = [];
  for (const t of cuts) {
    const ms = runBefore(Math.round((t * 1000) / frameMs));
    if (ms >= warnMs) atCuts.push({ t: Math.round(t * 1000) / 1000, ms });
  }
  const deadStops = [];
  for (let f = 1; f < levels.length; f += 1) {
    if (!speech(f - 1) || levels[f] > Math.min(-65, threshold - 30)) continue;
    const ms = runBefore(f);
    if (ms >= warnMs) deadStops.push({ t: Math.round(((f * frameMs) / 1000) * 1000) / 1000, ms });
  }
  // The end of the file counts as a stop too: speech that runs into the very end was cut off.
  const endMs = runBefore(levels.length);
  if (endMs >= warnMs) deadStops.push({ t: Math.round(((levels.length * frameMs) / 1000) * 1000) / 1000, ms: endMs });
  return { threshold: Math.round(threshold * 10) / 10, atCuts, deadStops };
}

/** The two sides' levels (RMS dBFS over the whole file) and their difference. */
export function balance([left, right]) {
  const rms = (x) => {
    let s = 0;
    for (let i = 0; i < x.length; i += 1) s += x[i] * x[i];
    return 10 * Math.log10(s / Math.max(1, x.length) + 1e-12);
  };
  const l = rms(left);
  const r = right ? rms(right) : l;
  return { leftDb: Math.round(l * 10) / 10, rightDb: Math.round(r * 10) / 10, diffDb: Math.round(Math.abs(l - r) * 10) / 10 };
}

/** Loudness, true peak and balance of a finished file: { lufs, truePeak, balance }. */
export async function levels(file) {
  const stats = await audioStats(file);
  const sides = await decodePcm(file, { rate: 16000, channels: 2 });
  return {
    lufs: Number.isFinite(stats.integratedLufs) ? stats.integratedLufs : null,
    truePeak: Number.isFinite(stats.truePeakDbfs) ? stats.truePeakDbfs : null,
    balance: balance(sides),
  };
}
