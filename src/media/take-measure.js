// What the take chooser needs from a take besides its words: how it looks (a tiny grey picture of
// its middle, to tell how far a cut from one take to another would jump in framing and light) and
// whether its sound clipped. Measured once per take and kept with it (asset meta_json.takeLook).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { audioStats, ffmpeg, locateFfmpeg, probe, runBinary } from './ffmpeg.js';

export const LOOK = Object.freeze({ w: 18, h: 32 });

/**
 * How far a file's sound starts after the file itself (s, from its probe): the shift from a transcript made of the
 * bare sound to the picture's clock. 0 when the sound starts first or the file does not say.
 */
export function soundStartOffset(info) {
  const audio = info?.streams?.find((s) => s.codec_type === 'audio');
  const a = Number(audio?.start_time);
  const f = Number(info?.format?.start_time);
  if (!Number.isFinite(a) || !Number.isFinite(f)) return 0;
  return Math.max(0, Math.round((a - f) * 1e6) / 1e6);
}

/** Seconds of a take. A browser writes no length into its recording (it cannot go back to fill it in): then the last packet says it. */
async function lengthOf(file, info) {
  if (Number(info.format?.duration) > 0) return Number(info.format.duration);
  const stream = info.streams.some((s) => s.codec_type === 'audio') ? 'a:0' : 'v:0';
  const { stdout } = await runBinary(locateFfmpeg().ffprobe, ['-v', 'error', '-select_streams', stream, '-show_entries', 'packet=pts_time,duration_time', '-of', 'csv=p=0', file], { timeoutMs: 5 * 60_000 });
  const end = stdout.split('\n').reduce((last, row) => {
    const [at, long] = row.split(',').map(Number);
    return Math.max(last, (at + (long || 0)) || 0);
  }, 0);
  return Math.round(end * 1000) / 1000 || null;
}

/** { look: [w×h grey values], clipped, lufs, seconds, offset } of a take; look is null when no frame could be read. */
export async function measureTakeLook(file) {
  const info = await probe(file);
  const seconds = await lengthOf(file, info);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-look-'));
  try {
    const raw = path.join(work, 'look.gray');
    const at = seconds ? (seconds * 0.4).toFixed(2) : '1';
    let look = null;
    try {
      await ffmpeg(['-v', 'error', '-ss', at, '-i', file, '-frames:v', '1', '-vf', `scale=${LOOK.w}:${LOOK.h}:force_original_aspect_ratio=increase:flags=area,crop=${LOOK.w}:${LOOK.h},format=gray`, '-f', 'rawvideo', raw], { timeoutMs: 60_000 });
      const data = fs.readFileSync(raw);
      look = data.length >= LOOK.w * LOOK.h ? [...data.subarray(0, LOOK.w * LOOK.h)] : null;
    } catch {
      look = null; // the chooser treats an unknown look as a full jump
    }
    const hasAudio = info.streams.some((s) => s.codec_type === 'audio');
    const stats = hasAudio ? await audioStats(file).catch(() => null) : null;
    return { look, clipped: Number.isFinite(stats?.truePeakDbfs) ? stats.truePeakDbfs >= -0.1 : false, lufs: Number.isFinite(stats?.integratedLufs) ? Math.round(stats.integratedLufs * 10) / 10 : null, seconds, offset: soundStartOffset(info) };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/** How far apart two takes look, 0 (the same framing and light) to 1; an unknown look counts as 0.2 (takes of one session mostly share a set-up). */
export function lookDiff(a, b) {
  if (!a || !b || a.length !== b.length) return 0.2;
  const mean = a.reduce((t, v, i) => t + Math.abs(v - b[i]), 0) / a.length;
  return Math.min(1, mean / 64);
}
