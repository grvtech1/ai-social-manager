// The chosen parts of his takes joined into one camera clip (AI Edit plan, stage 4). Each segment
// is read from its take with an exact seek (the picture is re-encoded, so a cut lands on its frame),
// turned upright, filled to 1080×1920 at 30 fps in TV range (an HDR phone take is tone-mapped to
// SDR), its sound faded in and out over 12 ms so a cut never clicks, then all are joined. The phone
// sets light, colour and sound level afresh for every take: the takes that give the video fewer
// seconds are nudged towards the one it shows most (brightness, white balance, loudness — never a
// regrade). The result is an ordinary camera clip: the render treats it like one recording (jump
// cuts, captions, studio background). A long edit (review 104 had 50 parts) is joined in batches with lossless
// sound in between and one sound encode at the end, so the PC never opens dozens of decoders at once and no
// cut between batches gets the encoder's gap. His pace may be set a touch faster (up to 1.05: his voice keeps its
// pitch, every part keeps an exact count of frames, so sound and picture never drift).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BT709, joinArgs as encoderArgs, TO_BT709, withEncoder } from './encoder.js';
import { ffmpeg, probe, probeMp4 } from './ffmpeg.js';
import { withX264Threads, x264Threads } from './memory.js';
import { AppError } from '../core/errors.js';
import { paths } from '../config.js';
import { checkedRangeSpeed } from '../edit/speed-ranges.js';

export const JOIN = Object.freeze({ w: 1080, h: 1920, fps: 30, fade: 0.012, crf: 17 });
export const HDR = new Set(['arib-std-b67', 'smpte2084']);
const MAX_SEGMENTS = 60; // in one pass
const MAX_BATCHED = 400; // in batches
const BATCH = 12; // parts per batch: the decoders one FFmpeg holds open
// Threads per decoder. Left to FFmpeg, each 1080x1920 decoder took one per CPU with its own frames: on 19 Oct the 7th
// of 12 could not start on his real takes with 2 GB free. Two each decode a part faster than x264 encodes it.
const DECODE_THREADS = 2;
const MAX_SPEED = 1.05;
// How far a take's picture may be moved towards the main one: a nudge for the phone's own drift in
// exposure and white balance. A bigger difference is another set-up (a room, a light, a shirt) and
// is left as it is; smaller ones are not worth a change. Sound levels are evened out up to 12 dB.
export const MATCH = Object.freeze({ gain: 0.12, minGain: 0.03, chroma: 8, minChroma: 1.5, db: 12, minDb: 1 });
const TONE = Object.freeze({ w: 64, h: 114, samples: 3 });
// Scratch folders go in the app's own tmp folder: housekeeping sweeps it, so a join stopped by a crash leaves nothing.
const scratchDir = (prefix) => { fs.mkdirSync(paths.tmp, { recursive: true }); return fs.mkdtempSync(path.join(paths.tmp, prefix)); };
// A part lasts whole frames: its picture and its sound are then the same length, and many parts never drift. A part
// planned on frames (f0, f1) reads exactly those; at a faster pace it lasts `frames` (or its frames over the pace).
const sourceFrames = (s) => (Number.isInteger(s.f0) && Number.isInteger(s.f1) && s.f1 > s.f0 ? s.f1 - s.f0 : Math.max(1, Math.round((s.out - s.in) * JOIN.fps)));
// Where an exact seek starts: rounded DOWN to the millisecond (0.0667 s is frame 2: 0.067 would pass its time and drop it).
const seekSeconds = (t) => (Math.floor(t * 1000 + 1e-6) / 1000).toFixed(3);
const sourceSeconds = (s) => sourceFrames(s) / JOIN.fps;
const outFrames = (s, speed = 1) => (Number.isInteger(s.frames) && s.frames > 0 ? s.frames : Math.max(1, Math.round(sourceFrames(s) / speed)));
const partSeconds = (s, speed = 1) => outFrames(s, speed) / JOIN.fps;
// A part he chose to play faster (speed-ranges.js) plays at its own speed instead of the pace: never both.
const rateOf = (s, pace) => (s.speed === undefined || s.speed === null ? pace : Number(s.speed));
// HLG or PQ → SDR BT.709 (the studio compositor and the platforms expect SDR).
export const TONEMAP = 'zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv';

// A video that came from outside the app (an imported or finished render) is read as a local MP4 and nothing else: a
// manifest named .mp4 would otherwise make FFmpeg fetch the addresses inside it. Input options, before each `-i`.
const OUTSIDE_INPUT = Object.freeze(['-protocol_whitelist', 'file', '-f', 'mp4']);

/** How a take's picture is brought to the app's own size (an HDR one into its light too): the filters of every join. */
export const takePicture = (hdr) => `${hdr ? `${TONEMAP},` : ''}scale=${JOIN.w}:${JOIN.h}:force_original_aspect_ratio=increase:out_range=tv,crop=${JOIN.w}:${JOIN.h}`;

/** Each take's picture facts: { [path]: { hdr, audio } } (probed once per file; outsideSource: probed as a local MP4 only). */
export async function takeFacts(paths, outsideSource = false) {
  const out = {};
  for (const p of new Set(paths)) {
    const info = await (outsideSource ? probeMp4(p) : probe(p));
    const v = info.streams.find((s) => s.codec_type === 'video');
    if (!v) throw new AppError('invalid', 'A take has no picture');
    out[p] = { hdr: HDR.has(v.color_transfer), audio: info.streams.some((s) => s.codec_type === 'audio') };
  }
  return out;
}

/** Where the parts meet in the joined clip (seconds): the picture cuts there, from one take or part to the next. */
export function joinedCuts(segments = [], speed = 1) {
  const out = [];
  let t = 0;
  for (const s of segments.slice(0, -1)) {
    t += partSeconds(s, speed);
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
async function toneAt(work, file, t, hdr, k, outsideSource = false) {
  const raw = path.join(work, `tone${k}.yuv`);
  try {
    await ffmpeg(['-y', '-v', 'error', '-ss', Math.max(0, t).toFixed(3), ...(outsideSource ? OUTSIDE_INPUT : []), '-i', file, '-frames:v', '1', '-vf', `${hdr ? `${TONEMAP},` : ''}scale=${TONE.w}:${TONE.h}:force_original_aspect_ratio=increase:out_range=tv,crop=${TONE.w}:${TONE.h},format=yuv420p`, '-f', 'rawvideo', raw], { timeoutMs: 60_000 });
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

/** The 12 ms fades that keep a cut from clicking; none on the side of a speed seam (the sound runs straight on there). */
const fades = (d, seamIn, seamOut) => [
  ...(seamIn ? [] : [`afade=t=in:d=${JOIN.fade}`]),
  ...(seamOut ? [] : [`afade=t=out:st=${Math.max(0, d - JOIN.fade).toFixed(3)}:d=${JOIN.fade}`]),
];

/**
 * The FFmpeg arguments that join `segments` ([{ file, in, out, f0?, f1?, frames? }], seconds on each file's clock)
 * into `out`. `facts`: takeFacts() of the files; `match`: matchTakes() for them; `speed`: his pace (1–1.05);
 * `seamBefore` / `seamAfter`: the part before / after these parts is the same
 * take carried straight on (a speed seam), so no fade there; `batch`: a part of a batched join (Matroska with lossless
 * sound and no B-frames, joined later without re-encoding the picture); `outsideSource`: the files came from outside the app, so each is read as a local MP4 only. Exposed for the tests.
 */
export function joinArgs(segments, facts, out, { preset = 'veryfast', match = {}, speed = 1, batch = false, outsideSource = false, seamBefore = false, seamAfter = false, encoder = 'x264' } = {}) {
  const pace = Math.min(MAX_SPEED, Math.max(1, Number(speed) || 1));
  const inputs = segments.flatMap((s) => ['-threads', String(DECODE_THREADS), '-ss', seekSeconds(s.in), '-t', sourceSeconds(s).toFixed(3), ...(outsideSource ? OUTSIDE_INPUT : []), '-i', s.file]);
  const chains = segments.flatMap((s, k) => {
    const rate = rateOf(s, pace);
    const frames = outFrames(s, rate);
    const d = frames / JOIN.fps;
    const f = facts[s.file];
    const m = match[s.file];
    // A part planned on frames is held to exactly those frames: read with a rounded -t, a 1x part can take one frame more
    // (29 planned frames from 0.967 s gave 30), which would move every later word by a frame.
    // Faster (his pace, or a part's own speed): the picture is retimed and held to exactly `frames`; the sound is sped
    // up with atempo, which keeps his pitch (never a pitch change).
    const retime = rate !== 1 ? `setpts=(PTS-STARTPTS)/${rate},` : 'setpts=PTS-STARTPTS,';
    const exact = rate !== 1 || batch || Number.isInteger(s.frames) ? `,tpad=stop_mode=clone:stop=2,trim=end_frame=${frames},setpts=PTS-STARTPTS` : '';
    const picture = `[${k}:v]${retime}${takePicture(f.hdr)},fps=${JOIN.fps}${exact},setsar=1,format=yuv420p${lutFor(m)}[v${k}]`;
    const tempo = rate !== 1 ? `atempo=${rate}` : '';
    const sound = f.audio
      ? `[${k}:a]${['asetpts=PTS-STARTPTS', 'aresample=48000:async=1', 'aformat=sample_rates=48000:channel_layouts=stereo', ...(tempo ? [tempo] : []), `apad=whole_dur=${d.toFixed(3)}`, `atrim=0:${d.toFixed(3)}`, ...(m?.db ? [`volume=${m.db}dB`] : []), ...fades(d, k > 0 ? s.speedSeam : seamBefore, k < segments.length - 1 ? segments[k + 1].speedSeam : seamAfter)].join(',')}[a${k}]`
      : `anullsrc=r=48000:cl=stereo,atrim=0:${d.toFixed(3)}[a${k}]`;
    return [picture, sound];
  });
  const joined = `${segments.map((_, k) => `[v${k}][a${k}]`).join('')}concat=n=${segments.length}:v=1:a=1[all][a];[all]${TO_BT709},${BT709}[v]`;
  const picture = [...encoderArgs(encoder, { preset, crf: JOIN.crf, extra: batch ? ['-bf', '0'] : [] }), '-color_range', 'tv', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709'];
  const sound = batch ? ['-c:a', 'pcm_s16le'] : ['-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart'];
  return [...inputs, '-filter_complex', [...chains, joined].join(';'), '-map', '[v]', '-map', '[a]', ...picture, ...sound, out];
}

/** The FFmpeg arguments that join batch files (listed in `list`) into `out`: the picture copied, the sound encoded once. */
export const concatArgs = (list, out) => ['-f', 'concat', '-safe', '0', '-i', list, '-map', '0:v:0', '-map', '0:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', out];

/** The concat demuxer's list for `files` (paths quoted for it). */
export const concatList = (files) => `${files.map((f) => `file '${f.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n')}\n`;

/** Each take's tone over the parts it gives (the middles of its longest ones), and the nudges: matchTakes(). */
async function measureMatch(segments, facts, levels, outsideSource = false) {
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
        const t = await toneAt(work, file, (p.in + p.out) / 2, facts[file].hdr, k, outsideSource);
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
 * The nudges a join of `segments` would measure (matchTakes()), without joining: a section of a longer join is then
 * matched as the whole join is (joinTakes({ match })).
 */
export async function matchFor({ segments, levels = {}, outsideSource = false }) {
  const facts = await takeFacts(segments.map((s) => s.file), outsideSource);
  return measureMatch(segments, facts, levels, outsideSource);
}

/** A plain refusal for a part whose own speed is outside 1x to 1.25x (before any FFmpeg runs). */
function checkPartSpeeds(segments) {
  for (const s of segments) {
    if (s.speed === undefined || s.speed === null) continue;
    checkedRangeSpeed(s.speed);
  }
}

/** One try of the join into `tmp` with at most `size` parts per FFmpeg (in batches when there are more). */
async function joinInto({ segments, facts, tmp, size, preset, match, pace, run, outsideSource, encoder }) {
  const timeoutMs = (secs) => Math.round((120 + secs * 12) * 1000);
  const seconds = segments.reduce((t, s) => t + partSeconds(s, rateOf(s, pace)), 0);
  if (segments.length <= size) {
    await run(joinArgs(segments, facts, tmp, { preset, match, speed: pace, outsideSource, encoder }), { timeoutMs: timeoutMs(seconds) });
    return 1;
  }
  const work = scratchDir('asm-join-');
  try {
    const files = [];
    for (let k = 0; k < segments.length; k += size) {
      const part = segments.slice(k, k + size);
      const file = path.join(work, `b${String(files.length).padStart(3, '0')}.mkv`);
      await run(joinArgs(part, facts, file, { preset, match, speed: pace, batch: true, outsideSource, encoder, seamBefore: k > 0 && Boolean(segments[k]?.speedSeam), seamAfter: Boolean(segments[k + size]?.speedSeam) }), { timeoutMs: timeoutMs(part.reduce((t, s) => t + partSeconds(s, rateOf(s, pace)), 0)) });
      files.push(file);
    }
    const list = path.join(work, 'list.txt');
    fs.writeFileSync(list, concatList(files));
    await run(concatArgs(list, tmp), { timeoutMs: timeoutMs(seconds / 4) });
    return files.length;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/**
 * Join the segments into `out` (written next to it first, so a stopped join leaves no half file).
 * segments: [{ file, in, out, f0?, f1?, frames? }]; levels: { [file]: integrated LUFS } of the takes, for their sound
 * levels; speed: his pace (1–1.05); batch: parts per FFmpeg (more parts than that are joined in batches). When FFmpeg
 * runs out of memory (a decoder that cannot start), the join is tried again with half as many parts per FFmpeg, down
 * to one: the same clip, only slower. `run`: FFmpeg (the tests' stand-in). `outsideSource`: see joinArgs. `match`:
 * nudges measured already (matchFor() of a longer join this is a section of); null measures these parts.
 * Returns { file, seconds, matched: matchTakes(), batches }.
 */
export async function joinTakes({ segments, out, preset = 'veryfast', levels = {}, speed = 1, batch = BATCH, run = ffmpeg, log = () => {}, outsideSource = false, match: given = null, encoder = 'x264' }) {
  if (!segments.length) throw new AppError('invalid', 'Nothing to join: no part of any take was chosen');
  if (segments.length > (segments.length > batch ? MAX_BATCHED : MAX_SEGMENTS)) throw new AppError('invalid', `Too many parts to join (${segments.length})`);
  if (segments.some((s) => !(s.out > s.in) || s.in < 0)) throw new AppError('invalid', 'A part to join has no length');
  checkPartSpeeds(segments);
  const pace = Math.min(MAX_SPEED, Math.max(1, Number(speed) || 1));
  const facts = await takeFacts(segments.map((s) => s.file), outsideSource);
  const match = given ?? await measureMatch(segments, facts, levels, outsideSource);
  const seconds = segments.reduce((t, s) => t + partSeconds(s, rateOf(s, pace)), 0);
  const tmp = `${out}.part.mp4`;
  let batches = 0;
  try {
    // The whole join on the CPUs it has (x264 not oversubscribed), the decoders on two threads each.
    for (let size = Math.max(1, Math.min(batch, segments.length)); ; size = Math.max(1, Math.floor(size / 2))) {
      try {
        // all the pieces of one join come from one encoder
        batches = await withEncoder(encoder, (used) => {
          fs.rmSync(tmp, { force: true });
          return withX264Threads(x264Threads(1), () => joinInto({ segments, facts, tmp, size, preset, match, pace, run, outsideSource, encoder: used }));
        }, { log });
        break;
      } catch (err) {
        if (!err?.outOfMemory || size === 1) throw err;
        log(`joining ran out of memory with ${size} parts at once: trying ${Math.max(1, Math.floor(size / 2))}`, null, 'warn');
        fs.rmSync(tmp, { force: true });
      }
    }
    fs.renameSync(tmp, out);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  return { file: out, seconds: Math.round(seconds * 1000) / 1000, matched: match, batches };
}
