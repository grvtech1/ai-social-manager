// His takes' sound, 10 ms at a time, for cutting on his voice (src/edit/cut.js): the loudness of each window in dB, on
// the take file's clock — the sound's own start offset (a phone starts it 0.12–0.15 s after the picture) is padded
// with silence, so a window's time is the picture's time, the time a join seeks to. The parts he left out are
// silent here too. Also the offset itself, for transcripts made before the app put them on the file's clock.
import fs from 'node:fs';
import path from 'node:path';
import { ffmpeg, probe } from '../media/ffmpeg.js';
import { paths } from '../config.js';
import { soundStartOffset } from '../media/take-measure.js';
import { TRANSCRIPT_CLOCK, silenceFilter } from '../cloud/asr-kaggle.js';

export const LEVEL_RATE = 16000;
const WINDOW = LEVEL_RATE / 100; // samples in 10 ms
const FLOOR_DB = -120;
const CHUNK = 1 << 20; // bytes read at a time: a 20-minute take never sits in memory whole

/** 10 ms levels (dB) of 16-bit little-endian mono PCM: Float32Array, digital silence at FLOOR_DB. */
export function levelsFromPcm(buf) {
  const n = Math.floor(buf.length / 2 / WINDOW);
  const out = new Float32Array(n);
  // Read as 16-bit numbers in place (a copy only when the bytes do not start on an even address; x86 is little-endian).
  const aligned = buf.byteOffset % 2 === 0 ? buf : Buffer.from(buf);
  const pcm = new Int16Array(aligned.buffer, aligned.byteOffset, n * WINDOW);
  for (let k = 0; k < n; k += 1) {
    let sum = 0;
    for (let i = k * WINDOW; i < (k + 1) * WINDOW; i += 1) {
      const v = pcm[i] / 32768;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / WINDOW);
    out[k] = rms > 0 ? Math.max(FLOOR_DB, 20 * Math.log10(rms)) : FLOOR_DB;
  }
  return out;
}

/** The FFmpeg arguments for a take's sound as 16 kHz mono PCM on the file's clock (exposed for the tests). */
export function levelArgs(input, out, exclude = []) {
  const quiet = silenceFilter(exclude);
  return ['-v', 'error', '-i', input, '-map', '0:a:0', '-vn', '-af', ['aresample=async=1:first_pts=0', ...(quiet ? [quiet] : [])].join(','),
    '-ac', '1', '-ar', String(LEVEL_RATE), '-f', 's16le', out];
}

/** A take's 10 ms levels on its file's clock (Float32Array); `exclude`: [{ from, to }] he left out, silent. */
export async function takeLevels(file, { exclude = [], seconds = null } = {}) {
  fs.mkdirSync(paths.tmp, { recursive: true });
  const work = fs.mkdtempSync(path.join(paths.tmp, 'asm-levels-'));
  try {
    const raw = path.join(work, 'take.pcm');
    await ffmpeg(levelArgs(file, raw, exclude), { timeoutMs: Math.round((60 + (seconds ?? 600) * 0.5) * 1000) });
    const size = fs.statSync(raw).size;
    const parts = [];
    const fd = fs.openSync(raw, 'r');
    try {
      let carry = Buffer.alloc(0);
      for (let at = 0; at < size; at += CHUNK) {
        const chunk = Buffer.alloc(Math.min(CHUNK, size - at));
        fs.readSync(fd, chunk, 0, chunk.length, at);
        const data = carry.length ? Buffer.concat([carry, chunk]) : chunk;
        const whole = Math.floor(data.length / (WINDOW * 2)) * WINDOW * 2;
        parts.push(levelsFromPcm(data.subarray(0, whole)));
        carry = Buffer.from(data.subarray(whole));
      }
    } finally {
      fs.closeSync(fd);
    }
    const out = new Float32Array(parts.reduce((t, p) => t + p.length, 0));
    let k = 0;
    for (const p of parts) { out.set(p, k); k += p.length; }
    return out;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/** soundStartOffset() of a file. */
export async function soundOffset(file) {
  return soundStartOffset(await probe(file));
}

/**
 * Seconds to add to a take's transcript times to reach its file's clock: 0 for a transcript made on it, else the
 * take's sound offset (measured with its look, or probed now for a take measured before the app kept it).
 */
export async function transcriptShift(take, transcript) {
  if (transcript?.clock === TRANSCRIPT_CLOCK) return 0;
  const known = take.meta?.takeLook?.offset;
  if (Number.isFinite(known)) return known;
  // A take that cannot be read now (moved, still uploading) shifts nothing; its join would stop on it anyway.
  return soundOffset(take.path).catch(() => 0);
}
