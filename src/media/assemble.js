// The chosen parts of his takes joined into one camera clip (AI Edit plan, stage 4). Each segment
// is read from its take with an exact seek (the picture is re-encoded, so a cut lands on its frame),
// turned upright, filled to 1080×1920 at 30 fps in TV range (an HDR phone take is tone-mapped to
// SDR), its sound faded in and out over 12 ms so a cut never clicks, then all are joined. The phone
// sets light, colour and sound level afresh for every take: the takes that give the video fewer
// seconds are nudged towards the one it shows most (brightness, white balance, loudness — never a
// regrade). The result is an ordinary camera clip: the render treats it like one recording (jump
// cuts, captions, studio background).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ffmpeg, probe } from './ffmpeg.js';
import { AppError } from '../core/errors.js';

export const JOIN = Object.freeze({ w: 1080, h: 1920, fps: 30, fade: 0.012, crf: 17 });
const HDR = new Set(['arib-std-b67', 'smpte2084']);
const MAX_SEGMENTS = 60;
// How far a take's picture may be moved towards the main one: a nudge for the phone's own drift in
// exposure and white balance. A bigger difference is another set-up (a room, a light, a shirt) and
// is left as it is; smaller ones are not worth a change. Sound levels are evened out up to 12 dB.
export const MATCH = Object.freeze({ gain: 0.12, minGain: 0.03, chroma: 8, minChroma: 1.5, db: 12, minDb: 1 });
const TONE = Object.freeze({ w: 64, h: 114, samples: 3 });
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

/** Where the parts meet in the joined clip (seconds): the picture cuts there, from one take or part to the next. */
export function joinedCuts(segments = []) {
  const out = [];
  let t = 0;
  for (const s of segments.slice(0, -1)) {
    t += partSeconds(s);
    out.push(Math.round(t * 1000) / 1000);
  }
  return out;
}

// The background beside him: the side strips (15 % each) from 10 % to 60 % of the height, where a
// talking-head frame shows the wall, not his face or shirt.
const SIDE = Object.freeze({ x: 0.15, top: 0.1, bottom: 0.6 });

/** The mean of plane `p` (w×h bytes at `at`) over the side strips. */
function sideMean(d, at, w, h) {
  const xs = Math.max(1, Math.round(w * SIDE.x));
  let s = 0;
  let n = 0;
  for (let y = Math.round(h * SIDE.top); y < Math.round(h * SIDE.bottom); y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (x >= xs && x < w - xs) continue;
      s += d[at + y * w + x];
      n += 1;
    }
  }
  return n ? s / n : 0;
}

/** The mean { y, u, v } of the background beside him in a file's picture at `t`, as the join makes it (tone-mapped, TV range, cropped), from a tiny frame; null when unreadable. */
async function toneAt(work, file, t, hdr, k) {
  const raw = path.join(work, `tone${k}.yuv`);
  try {
    await ffmpeg(['-y', '-v', 'error', '-ss', Math.max(0, t).toFixed(3), '-i', file, '-frames:v', '1', '-vf', `${hdr ? `${TONEMAP},` : ''}scale=${TONE.w}:${TONE.h}:force_original_aspect_ratio=increase:out_range=tv,crop=${TONE.w}:${TONE.h},format=yuv420p`, '-f', 'rawvideo', raw], { timeoutMs: 60_000 });
    const d = fs.readFileSync(raw);
    const ys = TONE.w * TONE.h;
    const cs = ys / 4;
    if (d.length < ys + 2 * cs) return null;
    const cw = TONE.w / 2;
    const ch = TONE.h / 2;
    return { y: sideMean(d, 0, TONE.w, TONE.h), u: sideMean(d, ys, cw, ch), v: sideMean(d, ys + cs, cw, ch) };
  } catch {
    return null;
  }
}

/**
 * How each take is nudged towards the take the video shows most (that one is never changed):
 * { [file]: { gain, du, dv, db } } — a luma gain above black, chroma shifts (white balance) and a
 * sound gain in dB. tones: { [file]: { y, u, v } | null }; seconds: { [file]: seconds used };
 * levels: { [file]: integrated LUFS | null }. Differences under the MATCH minimums are left alone.
 */
export function matchTakes(tones, seconds, levels = {}) {
  const files = Object.keys(seconds);
  const main = files.reduce((a, b) => (seconds[b] > seconds[a] ? b : a), files[0]);
  const clamp = (x, m) => Math.max(-m, Math.min(m, x));
  const r2 = (x) => Math.round(x * 100) / 100;
  const ref = tones[main];
  return Object.fromEntries(files.map((f) => {
    const t = tones[f];
    let gain = 1;
    let du = 0;
    let dv = 0;
    if (f !== main && ref && t && t.y > 20) {
      const g = (ref.y - 16) / (t.y - 16);
      const [cu, cv] = [ref.u - t.u, ref.v - t.v];
      // Only the phone's own drift is corrected; another set-up is left as it is.
      const drift = Math.abs(g - 1) <= MATCH.gain && Math.abs(cu) <= MATCH.chroma && Math.abs(cv) <= MATCH.chroma;
      if (drift) {
        gain = Math.abs(g - 1) >= MATCH.minGain ? r2(g) : 1;
        du = Math.abs(cu) >= MATCH.minChroma ? r2(cu) : 0;
        dv = Math.abs(cv) >= MATCH.minChroma ? r2(cv) : 0;
      }
    }
    const diff = f !== main && Number.isFinite(levels[main]) && Number.isFinite(levels[f]) ? levels[main] - levels[f] : 0;
    const db = Math.abs(diff) >= MATCH.minDb ? r2(clamp(diff, MATCH.db)) : 0;
    return [f, { gain, du, dv, db }];
  }));
}

/** The lutyuv filter for a take's nudge, or '' when there is none. */
function lutFor(m) {
  if (!m || (m.gain === 1 && !m.du && !m.dv)) return '';
  const parts = [
    ...(m.gain !== 1 ? [`y='clip(16+(val-16)*${m.gain},16,235)'`] : []),
    ...(m.du ? [`u='clip(val+${m.du},16,240)'`] : []),
    ...(m.dv ? [`v='clip(val+${m.dv},16,240)'`] : []),
  ];
  return `,lutyuv=${parts.join(':')}`;
}

/**
 * The FFmpeg arguments that join `segments` ([{ file, in, out }], seconds on each file's clock) into
 * `out`. `facts`: takeFacts() of the files; `match`: matchTakes() for them. Exposed for the tests.
 */
export function joinArgs(segments, facts, out, { preset = 'veryfast', match = {} } = {}) {
  const inputs = segments.flatMap((s) => ['-ss', s.in.toFixed(3), '-t', partSeconds(s).toFixed(3), '-i', s.file]);
  const chains = segments.flatMap((s, k) => {
    const d = partSeconds(s);
    const f = facts[s.file];
    const m = match[s.file];
    const picture = `[${k}:v]setpts=PTS-STARTPTS,${f.hdr ? `${TONEMAP},` : ''}scale=${JOIN.w}:${JOIN.h}:force_original_aspect_ratio=increase:out_range=tv,crop=${JOIN.w}:${JOIN.h},fps=${JOIN.fps},setsar=1,format=yuv420p${lutFor(m)}[v${k}]`;
    const sound = f.audio
      ? `[${k}:a]asetpts=PTS-STARTPTS,aresample=48000:async=1,aformat=sample_rates=48000:channel_layouts=stereo,apad=whole_dur=${d.toFixed(3)},atrim=0:${d.toFixed(3)},${m?.db ? `volume=${m.db}dB,` : ''}afade=t=in:d=${JOIN.fade},afade=t=out:st=${Math.max(0, d - JOIN.fade).toFixed(3)}:d=${JOIN.fade}[a${k}]`
      : `anullsrc=r=48000:cl=stereo,atrim=0:${d.toFixed(3)}[a${k}]`;
    return [picture, sound];
  });
  const joined = `${segments.map((_, k) => `[v${k}][a${k}]`).join('')}concat=n=${segments.length}:v=1:a=1[v][a]`;
  return [...inputs, '-filter_complex', [...chains, joined].join(';'), '-map', '[v]', '-map', '[a]',
    '-c:v', 'libx264', '-preset', preset, '-crf', String(JOIN.crf), '-pix_fmt', 'yuv420p', '-color_range', 'tv', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709',
    '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', out];
}

/** Each take's tone over the parts it gives (the middles of its longest ones), and the nudges: matchTakes(). */
async function measureMatch(segments, facts, levels) {
  const seconds = {};
  for (const s of segments) seconds[s.file] = (seconds[s.file] ?? 0) + partSeconds(s);
  if (Object.keys(seconds).length < 2) return {};
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-tone-'));
  try {
    const tones = {};
    let k = 0;
    for (const file of Object.keys(seconds)) {
      const parts = segments.filter((s) => s.file === file).sort((a, b) => (b.out - b.in) - (a.out - a.in)).slice(0, TONE.samples);
      const got = [];
      for (const p of parts) {
        const t = await toneAt(work, file, (p.in + p.out) / 2, facts[file].hdr, k);
        k += 1;
        if (t) got.push(t);
      }
      tones[file] = got.length ? { y: got.reduce((a, t) => a + t.y, 0) / got.length, u: got.reduce((a, t) => a + t.u, 0) / got.length, v: got.reduce((a, t) => a + t.v, 0) / got.length } : null;
    }
    return matchTakes(tones, seconds, levels);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/**
 * Join the segments into `out` (written next to it first, so a stopped join leaves no half file).
 * segments: [{ file, in, out }]; levels: { [file]: integrated LUFS } of the takes, for their sound
 * levels. Returns { file, seconds, matched: matchTakes() }.
 */
export async function joinTakes({ segments, out, preset = 'veryfast', levels = {} }) {
  if (!segments.length) throw new AppError('invalid', 'Nothing to join: no part of any take was chosen');
  if (segments.length > MAX_SEGMENTS) throw new AppError('invalid', `Too many parts to join (${segments.length})`);
  if (segments.some((s) => !(s.out > s.in) || s.in < 0)) throw new AppError('invalid', 'A part to join has no length');
  const facts = await takeFacts(segments.map((s) => s.file));
  const match = await measureMatch(segments, facts, levels);
  const seconds = segments.reduce((t, s) => t + partSeconds(s), 0);
  const tmp = `${out}.part.mp4`;
  try {
    await ffmpeg(joinArgs(segments, facts, tmp, { preset, match }), { timeoutMs: Math.round((120 + seconds * 12) * 1000) });
    fs.renameSync(tmp, out);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  return { file: out, seconds: Math.round(seconds * 1000) / 1000, matched: match };
}
