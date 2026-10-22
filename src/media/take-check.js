// A test take, checked before the real one. Records of a few seconds are measured straight from
// the file (no cut-out model, no render): lens haze, the light on you against the room behind
// you, your shirt against the wall, how loud your voice is and how quiet the room is, and how the
// phone was set up. The
// thresholds and the advice are the ones QC uses after a render (src/qc/recording.js).
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { invalid } from '../core/errors.js';
import { audioStats, ffmpeg, probe } from './ffmpeg.js';
import { darkLevel } from './haze.js';
import { levelSpread, levelWindows } from './silence.js';
import { displaySize } from './split.js';
import { activeArea } from './active-area.js';
import { recordingAdvice } from '../qc/recording.js';
import { measureShirtWall, shirtWallAdvice } from './shirt-wall.js';
import { faceOver, scanTakeFace } from './take-face.js';

export const TAKE = Object.freeze({ maxLongSide: 1920, minLongSide: 1280, minFps: 24, maxFps: 60, minSeconds: 3, maxSeconds: 120 });
// Every decode stops here even when a file claims to be shorter (a small file can hold hours of sound).
const DECODE_LIMIT = ['-t', String(TAKE.maxSeconds)];
const CLEANUP = { recursive: true, force: true, maxRetries: 5, retryDelay: 200 };

// The light check looks at a small upright picture: you in the middle, the room above and beside you.
const GRID = { w: 36, h: 64 };
const YOU = { x0: 0.3, x1: 0.7, y0: 0.35, y1: 0.8 };
const ROOM = [{ x0: 0, x1: 1, y0: 0, y1: 0.15 }, { x0: 0, x1: 0.12, y0: 0.15, y1: 0.45 }, { x0: 0.88, x1: 1, y0: 0.15, y1: 0.45 }];
const FRAMES = 8;

const median = (xs) => {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : null;
};
const rate = (r) => {
  const [n, d] = String(r ?? '').split('/').map(Number);
  return n > 0 && d > 0 ? n / d : null;
};
// No camera records faster than this; a higher "rate" is a container's time base (WebM: 1000/1).
const MAX_REAL_FPS = 240;

/** The clip's frame rate, or null when the file does not really say (a browser WebM recording). */
export function clipFps(video) {
  const fps = rate(video.avg_frame_rate) ?? rate(video.r_frame_rate);
  return fps && fps <= MAX_REAL_FPS ? fps : null;
}

/** Mean brightness of you and of the room, over a few frames of the clip as it is shown (upright, 9:16 middle). */
async function lightOnYou(file, work) {
  const raw = path.join(work, 'frames.gray');
  await ffmpeg(['-v', 'error', ...DECODE_LIMIT, '-i', file, '-an', '-vf', `fps=1/2,scale=${GRID.w}:${GRID.h}:force_original_aspect_ratio=increase:flags=area,crop=${GRID.w}:${GRID.h},format=gray`, '-frames:v', String(FRAMES), '-f', 'rawvideo', raw], { timeoutMs: 2 * 60_000 });
  const data = fs.readFileSync(raw);
  const size = GRID.w * GRID.h;
  const mean = (frame, boxes) => {
    let sum = 0;
    let n = 0;
    for (const b of boxes) {
      for (let y = Math.floor(b.y0 * GRID.h); y < Math.ceil(b.y1 * GRID.h); y += 1) {
        for (let x = Math.floor(b.x0 * GRID.w); x < Math.ceil(b.x1 * GRID.w); x += 1) {
          sum += data[frame * size + y * GRID.w + x];
          n += 1;
        }
      }
    }
    return sum / n;
  };
  const frames = Math.floor(data.length / size);
  const per = Array.from({ length: frames }, (_, f) => ({ you: mean(f, [YOU]), room: mean(f, ROOM) }));
  return { youLuma: median(per.map((p) => p.you)), roomLuma: median(per.map((p) => p.room)) };
}

/** Your voice: loudness of the take, and the speaking and quiet levels of its 50 ms windows. */
async function voiceLevels(file, work) {
  const wav = path.join(work, 'voice.wav');
  await ffmpeg(['-v', 'error', ...DECODE_LIMIT, '-i', file, '-vn', '-ac', '1', '-ar', '48000', wav], { timeoutMs: 2 * 60_000 });
  const [stats, levels] = await Promise.all([audioStats(wav), levelWindows(wav)]);
  const spread = levelSpread(levels);
  return { rawLufs: Number.isFinite(stats.integratedLufs) ? stats.integratedLufs : null,
    truePeakDbfs: Number.isFinite(stats.truePeakDbfs) ? stats.truePeakDbfs : null,
    speechDb: spread?.speechDb ?? null, floorDb: spread?.floorDb ?? null };
}

/** Everything the verdict needs, measured from a short clip. Working files are removed. */
export async function measureTake(file) {
  const info = await probe(file);
  const video = info.streams.find((s) => s.codec_type === 'video');
  if (!video) throw invalid('This file has no picture: record a short video clip');
  const hasAudio = info.streams.some((s) => s.codec_type === 'audio');
  if (Number(info.format?.duration) > TAKE.maxSeconds) throw invalid('A test take is at most 2 minutes long: record about 5 seconds');
  const { iw: width, ih: height } = await displaySize(file);
  fs.mkdirSync(paths.tmp, { recursive: true });
  const work = fs.mkdtempSync(path.join(paths.tmp, 'take-'));
  try {
    // Every measurement finishes (and lets go of its files) before the working folder is removed.
    const settled = await Promise.allSettled([darkLevel(file), lightOnYou(file, work), hasAudio ? voiceLevels(file, work) : null]);
    const failed = settled.find((s) => s.status === 'rejected');
    if (failed) throw failed.reason;
    const [dark, light, voice] = settled.map((s) => s.value);
    // The shirt against the wall is advice only: a picture it cannot read is not a failed check.
    const shirtWall = await measureShirtWall(file, work).catch(() => null);
    // Black bars (a phone used as a webcam): only the picture inside them counts. Advice only.
    const bars = await activeArea(file).catch(() => null);
    // His eyes through the take (on the lens or reading below it), where this PC can measure a face.
    // Bounded like every other measure here: at most the 2 minutes a test take may last.
    const scan = await scanTakeFace(file, { seconds: Number(info.format?.duration) || null, maxSeconds: TAKE.maxSeconds, timeoutMs: 150_000 }).catch(() => null);
    const eyes = scan ? faceOver(scan, 0, Number(info.format?.duration) || Infinity) : null;
    return {
      width, height, ...(bars ? { bars: { w: bars.w, h: bars.h } } : {}), fps: clipFps(video), seconds: Number(info.format?.duration), codec: video.codec_name ?? null,
      sizeMb: Math.round(fs.statSync(file).size / 1e5) / 10, hasAudio, dark: Number.isFinite(dark) ? dark : null, ...light, shirtWall, eyes,
      ...(voice ?? { rawLufs: null, speechDb: null, floorDb: null }),
    };
  } finally {
    fs.rmSync(work, CLEANUP);
  }
}

/** Leftovers of checks and waveform reads cut short (the app stopped mid-way): removed when the app starts. */
export function clearTakeLeftovers() {
  if (!fs.existsSync(paths.tmp)) return 0;
  const left = fs.readdirSync(paths.tmp).filter((n) => n.startsWith('take') || n.startsWith('wv-'));
  for (const n of left) fs.rmSync(path.join(paths.tmp, n), CLEANUP);
  return left.length;
}

const ORDER = ['bars', 'upright', 'no_sound', 'overload', 'unmeasured', 'haze', 'backlight', 'quiet', 'noise', 'shirt_wall', 'eyes', 'squint', 'size', 'fps', 'low_res', 'short'];

/**
 * Where his eyes were through the test take: most of it away from the lens (reading a script below
 * it, or looking off), or half closed (light in his eyes). Advice only; nothing without a face scan.
 */
export function eyesAdvice(eyes) {
  if (!eyes || eyes.samples < 4) return [];
  const out = [];
  if (eyes.onLens < 0.5) {
    out.push(eyes.down > 0.05
      ? { id: 'eyes', issue: `your eyes were below the lens for most of the take (on the lens ${Math.round(eyes.onLens * 100)}% of the time): reading the script shows`, fix: 'Put the teleprompter right under the phone with its line as close to the lens as it goes (Studio → AI Edit → Teleprompter), and look up into the lens at the start and end of each line.' }
      : { id: 'eyes', issue: `your eyes were away from the lens for most of the take (on it ${Math.round(eyes.onLens * 100)}% of the time)`, fix: 'Look into the lens as if into a friend\'s eyes; keep the script right under it.' });
  }
  if (eyes.shut > 0.3) out.push({ id: 'squint', issue: 'your eyes look half closed for much of the take', fix: 'A light straight in your eyes makes you squint: soften it or move it a little to one side.' });
  return out;
}

/**
 * Good to record, or what to change first: { ok, advice: [{ id, issue, fix }], measured }.
 * `setup: false` (a take from the dashboard recorder, which sets the camera itself and crops the
 * middle) leaves out the phone set-up advice; lens, light and sound are checked either way.
 */
export function takeVerdict(m, { setup = true } = {}) {
  const out = [];
  const long = Math.max(m.width, m.height);
  if (!m.hasAudio) out.push({ id: 'no_sound', issue: 'the take has no sound', fix: 'Check that the camera app may use the microphone, then record again.' });
  if (m.hasAudio && Number.isFinite(m.truePeakDbfs) && m.truePeakDbfs >= -0.1) {
    out.push({ id: 'overload', issue: 'the sound reaches full scale and may distort', fix: 'Lower the microphone input level or move slightly farther away, then record and listen to another test. Turning down distorted audio afterwards cannot restore it.' });
  }
  const missing = [
    ![m.dark, m.youLuma, m.roomLuma].every(Number.isFinite) ? 'light' : null,
    m.hasAudio && ![m.rawLufs, m.truePeakDbfs, m.speechDb, m.floorDb].every(Number.isFinite) ? 'sound' : null,
  ].filter(Boolean);
  if (missing.length) out.push({ id: 'unmeasured', issue: `${missing.join(' and ')} could not be fully checked`, fix: 'Record about 5 seconds, say a line out loud, then pause briefly. Play it back to check focus and sound before recording the full video.' });
  // The picture inside black bars is what you recorded: an upright picture there was held upright.
  const shown = m.bars ? { w: m.bars.w, h: m.bars.h } : { w: m.width, h: m.height };
  if (m.bars) {
    out.push({ id: 'bars', issue: `the video has black bars: your picture is only ${shown.w}×${shown.h} inside ${m.width}×${m.height} (a phone used as a webcam does this)`, fix: 'It still works (the render crops the bars), but it is soft. Record in the phone\'s own camera app at 1080p and upload that file for a sharp video.' });
  }
  if (setup) {
    if (shown.w > shown.h) out.push({ id: 'upright', issue: 'the phone was held sideways', fix: 'Hold the phone upright: the video is vertical.' });
    if (long > TAKE.maxLongSide) out.push({ id: 'size', issue: `it was recorded at ${m.width}×${m.height}${long >= 3840 ? ' (4K)' : ''}`, fix: 'Set the camera to 1080p at 30 fps: bigger files are slow to upload, and a one-minute 4K take passes the 600 MB upload limit.' });
    if (!m.bars && long < TAKE.minLongSide) out.push({ id: 'low_res', issue: `the picture is small (${m.width}×${m.height})`, fix: 'Use the phone\'s main camera at 1080p for a sharp face.' });
    if (Number.isFinite(m.fps) && (m.fps < TAKE.minFps || m.fps > TAKE.maxFps)) out.push({ id: 'fps', issue: `it was recorded at ${Math.round(m.fps)} frames a second`, fix: 'Set the camera to 30 fps.' });
    if (m.seconds < TAKE.minSeconds) out.push({ id: 'short', issue: 'the test take is shorter than 3 seconds', fix: 'Record about 5 seconds and say a line out loud, the way you will in the video.' });
  }
  out.push(...recordingAdvice(m));
  const shirt = shirtWallAdvice(m.shirtWall);
  if (shirt) out.push(shirt);
  out.push(...eyesAdvice(m.eyes));
  const advice = out.sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id));
  const round = (v) => (Number.isFinite(v) ? Math.round(v) : null);
  return {
    ok: advice.length === 0,
    advice,
    measured: { width: m.width, height: m.height, fps: round(m.fps), seconds: Number.isFinite(m.seconds) ? Math.round(m.seconds * 10) / 10 : null, sizeMb: m.sizeMb ?? null, dark: round(m.dark), youLuma: round(m.youLuma), roomLuma: round(m.roomLuma), voiceLufs: round(m.rawLufs), truePeakDbfs: Number.isFinite(m.truePeakDbfs) ? Math.round(m.truePeakDbfs * 10) / 10 : null, voiceOverRoomDb: Number.isFinite(m.speechDb) && Number.isFinite(m.floorDb) ? round(m.speechDb - m.floorDb) : null, shirtWallDe: Number.isFinite(m.shirtWall?.de) ? round(m.shirtWall.de) : null, eyesOnLensPct: Number.isFinite(m.eyes?.onLens) ? round(m.eyes.onLens * 100) : null },
  };
}
