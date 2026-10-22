// Decode a media file's audio to raw 16-bit PCM, bucket the samples, and return normalised peak
// values (0..1) for the waveform canvas in the transcript editor.
// Uses the app's ffmpeg runner so the job-system signals and timeouts apply.
// A file with no audio stream always returns all-zero peaks, never a crash.
import path from 'node:path';
import fs from 'node:fs';
import { ffmpeg, probe } from './ffmpeg.js';
import { paths } from '../config.js';
import { AppError } from '../core/errors.js';
import { newId } from '../core/util.js';

/** Any clip longer than 30 minutes has its PCM decode capped here. */
const MAX_DURATION_SECS = 30 * 60;

// Waveforms answered from memory (a few clips' worth: 400 numbers each).
const MAX_REMEMBERED = 24;
const remembered = new Map(); // key → { peaks, duration }, least recently used first
let decoding = null; // { key, promise }: the one decode running

/**
 * peaksFor for the web: one decode at a time for the whole app, so a phone tapping again and again (or a script)
 * cannot start a crowd of FFmpegs beside a render. The same clip asked again while it decodes shares that decode;
 * another clip meanwhile is refused with 429 (open it again in a moment); a clip already read (same file, same size
 * and time) is answered from memory.
 */
export async function sharedPeaks(filePath, { buckets = 400 } = {}) {
  const st = fs.statSync(filePath);
  const key = `${path.resolve(filePath)}|${st.size}|${st.mtimeMs}|${buckets}`;
  const known = remembered.get(key);
  if (known) {
    remembered.delete(key);
    remembered.set(key, known);
    return known;
  }
  if (decoding?.key === key) return decoding.promise;
  if (decoding) throw new AppError('busy', 'Another waveform is being read: open it again in a moment', { status: 429, retryable: true });
  const promise = peaksFor(filePath, { buckets }).then((result) => {
    const kept = Object.freeze({ ...result, peaks: Object.freeze(result.peaks) });
    // Only a real waveform is kept: all zeros may be a decode that failed this time.
    if (kept.peaks.some((p) => p > 0)) {
      remembered.set(key, kept);
      if (remembered.size > MAX_REMEMBERED) remembered.delete(remembered.keys().next().value);
    }
    return kept;
  }).finally(() => {
    decoding = null;
  });
  decoding = { key, promise };
  return promise;
}

/**
 * Decode the audio of `filePath` to raw 16-bit mono PCM at 4 kHz, compute the max absolute value
 * per bucket window, normalise each window to 0..1, and return `{ peaks, duration }`.
 *
 * Why 4 kHz: cheap, fast (1 s ≈ 8 kB), still gives ~2 ms resolution per bucket at 400 buckets
 * over a 1-minute clip, which is fine for a waveform display.
 *
 * Why a temp file instead of stdout: `runBinary` accumulates stdout as a UTF-8 string (`stdout +=
 * chunk`), which corrupts binary PCM data. Writing to a temp file avoids that.
 */
export async function peaksFor(filePath, { buckets = 400 } = {}) {
  // Probe first to learn the duration and whether there is an audio stream at all.
  let duration = 0;
  let hasAudio = false;
  try {
    const info = await probe(filePath);
    duration = Number(info.format?.duration ?? 0);
    hasAudio = (info.streams ?? []).some((s) => s.codec_type === 'audio');
  } catch {
    // Probe failed (unreadable file, wrong format, …): safe fallback.
    return { peaks: Array(buckets).fill(0), duration: 0 };
  }

  if (!hasAudio) {
    // Video-only or image file: return zeros rather than letting ffmpeg fail.
    return { peaks: Array(buckets).fill(0), duration };
  }

  // Write raw PCM to a temp file and read it back as a Buffer.
  const tmpFile = path.join(paths.tmp, `wv-${newId('pcm')}.raw`);
  try {
    await ffmpeg([
      '-t', String(Math.min(duration, MAX_DURATION_SECS)),
      '-i', filePath,
      '-ac', '1',     // mix down to mono
      '-ar', '4000',  // 4 kHz sample rate
      '-f', 's16le',  // raw signed 16-bit little-endian
      tmpFile,
    ], { timeoutMs: 60_000 });

    const buf = fs.readFileSync(tmpFile);
    return { peaks: computePeaks(buf, buckets), duration };
  } catch {
    // Decode failed (codec not supported, corrupt file, …): return zeros rather than crashing.
    return { peaks: Array(buckets).fill(0), duration };
  } finally {
    // Always clean up the temp file even if the read or compute step threw.
    fs.rmSync(tmpFile, { force: true });
  }
}

/**
 * Split `buf` (packed int16 LE PCM samples) into `buckets` equal windows.
 * Return the max absolute amplitude per window, normalised to 0..1.
 * 32 767 is the largest positive value a signed 16-bit integer can hold.
 */
function computePeaks(buf, buckets) {
  const sampleCount = Math.floor(buf.length / 2);
  if (sampleCount === 0) return Array(buckets).fill(0);

  const bucketWidth = sampleCount / buckets;
  const peaks = [];
  for (let b = 0; b < buckets; b++) {
    const start = Math.floor(b * bucketWidth);
    const end = Math.min(Math.floor((b + 1) * bucketWidth), sampleCount);
    let maxAbs = 0;
    for (let i = start; i < end; i++) {
      const v = Math.abs(buf.readInt16LE(i * 2));
      if (v > maxAbs) maxAbs = v;
    }
    peaks.push(maxAbs / 32767);
  }
  return peaks;
}
