// The chosen parts of his takes joined into one camera clip (AI Edit plan, stage 4). Each segment
// is read from its take with an exact seek (the picture is re-encoded, so a cut lands on its frame),
// turned upright, filled to 1080×1920 at 30 fps (an HDR phone take is tone-mapped to SDR), its sound
// faded in and out over 12 ms so a cut never clicks, then all are joined. The result is an ordinary
// camera clip: the render treats it like one recording (jump cuts, captions, studio background).
import fs from 'node:fs';
import { ffmpeg, probe } from './ffmpeg.js';
import { AppError } from '../core/errors.js';

export const JOIN = Object.freeze({ w: 1080, h: 1920, fps: 30, fade: 0.012, crf: 17 });
const HDR = new Set(['arib-std-b67', 'smpte2084']);
const MAX_SEGMENTS = 60;
// A part lasts whole frames: its picture and its sound are then the same length, and many parts never drift.
const partSeconds = (s) => Math.max(1, Math.round((s.out - s.in) * JOIN.fps)) / JOIN.fps;
// HLG or PQ → SDR BT.709 (the studio compositor and the platforms expect SDR).
const TONEMAP = 'zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv';

/** Each take's picture facts: { [path]: { hdr, audio } } (probed once per file). */
async function takeFacts(paths) {
  const out = {};
  for (const p of new Set(paths)) {
    const info = await probe(p);
    const v = info.streams.find((s) => s.codec_type === 'video');
    if (!v) throw new AppError('invalid', 'A take has no picture');
    out[p] = { hdr: HDR.has(v.color_transfer), audio: info.streams.some((s) => s.codec_type === 'audio') };
  }
  return out;
}

/**
 * The FFmpeg arguments that join `segments` ([{ file, in, out }], seconds on each file's clock) into
 * `out`. `facts`: takeFacts() of the files. Exposed for the tests.
 */
export function joinArgs(segments, facts, out, { preset = 'veryfast' } = {}) {
  const inputs = segments.flatMap((s) => ['-ss', s.in.toFixed(3), '-t', partSeconds(s).toFixed(3), '-i', s.file]);
  const chains = segments.flatMap((s, k) => {
    const d = partSeconds(s);
    const f = facts[s.file];
    const picture = `[${k}:v]setpts=PTS-STARTPTS,${f.hdr ? `${TONEMAP},` : ''}scale=${JOIN.w}:${JOIN.h}:force_original_aspect_ratio=increase,crop=${JOIN.w}:${JOIN.h},fps=${JOIN.fps},setsar=1,format=yuv420p[v${k}]`;
    const sound = f.audio
      ? `[${k}:a]asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_rates=48000:channel_layouts=stereo,apad=whole_dur=${d.toFixed(3)},atrim=0:${d.toFixed(3)},afade=t=in:d=${JOIN.fade},afade=t=out:st=${Math.max(0, d - JOIN.fade).toFixed(3)}:d=${JOIN.fade}[a${k}]`
      : `anullsrc=r=48000:cl=stereo,atrim=0:${d.toFixed(3)}[a${k}]`;
    return [picture, sound];
  });
  const joined = `${segments.map((_, k) => `[v${k}][a${k}]`).join('')}concat=n=${segments.length}:v=1:a=1[v][a]`;
  return [...inputs, '-filter_complex', [...chains, joined].join(';'), '-map', '[v]', '-map', '[a]',
    '-c:v', 'libx264', '-preset', preset, '-crf', String(JOIN.crf), '-pix_fmt', 'yuv420p', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709',
    '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', out];
}

/**
 * Join the segments into `out` (written next to it first, so a stopped join leaves no half file).
 * segments: [{ file, in, out }]. Returns { file, seconds }.
 */
export async function joinTakes({ segments, out, preset = 'veryfast' }) {
  if (!segments.length) throw new AppError('invalid', 'Nothing to join: no part of any take was chosen');
  if (segments.length > MAX_SEGMENTS) throw new AppError('invalid', `Too many parts to join (${segments.length})`);
  if (segments.some((s) => !(s.out > s.in) || s.in < 0)) throw new AppError('invalid', 'A part to join has no length');
  const facts = await takeFacts(segments.map((s) => s.file));
  const seconds = segments.reduce((t, s) => t + partSeconds(s), 0);
  const tmp = `${out}.part.mp4`;
  try {
    await ffmpeg(joinArgs(segments, facts, tmp, { preset }), { timeoutMs: Math.round((120 + seconds * 12) * 1000) });
    fs.renameSync(tmp, out);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  return { file: out, seconds: Math.round(seconds * 1000) / 1000 };
}
