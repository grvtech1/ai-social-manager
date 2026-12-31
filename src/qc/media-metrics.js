// Media metrics as QC rows (V-P1). The motion and change detector of tools/qc/muse-eval.py, ported (same chain, same
// numbers), plus black frames, the loudest peak and the first change of the hook. Every row is a hint: pass, warn or
// skipped, never a fail, so no row here can stop a video (warn-only while the numbers are being tried out).
//
// The picture is read once: 10 frames a second, scaled to 90x160, the Y plane only (what muse-eval measures). From that:
//   m[i]  = mean |Y(i+1) - Y(i)|, 0-255 scale (muse-eval's "motion")
//   mz[i] = the same step after each frame is normalised to its own mean and spread (runner/lib/series.mjs): a dim or a
//           flash of the WHOLE frame gives about 0, a new picture gives more. A change must move the picture, not its light.
// Immutable: nothing is changed in place, every function returns new objects.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ffmpeg } from '../media/ffmpeg.js';
import { jobSignal } from '../core/job-context.js';
import { ownRecordedVoice } from './human-policy.js';

const FPS = 10;
const WIDTH = 90;
const HEIGHT = 160;
const FRAME_BYTES = WIDTH * HEIGHT;
const TIMEOUT_MS = 5 * 60_000;

/** The detector's numbers, each with where it comes from. */
const DETECTOR = Object.freeze({
  stillBelow: 0.5, // muse-eval.py L99: a step under 0.5 is "still"
  windowSamples: 20, // L114: the lowest 2 s window = 20 samples at 10 fps
  neighbours: 6, // L106: a step is compared with the 6 either side of it
  spikeFloor: 6.0, // L109: and must be over 6 ...
  spikeRatio: 2.2, // L109: ... and over 2.2 x the median of its neighbours
  spikeGapS: 0.6, // L109 (runner bar.mjs spikeGapS): changes closer than this count once
  contentRatioMax: 300, // runner bar.mjs: a step with m / mz over 300 is light only (dim, flash), not a change
  blackBelow: 0.02, // runner bar.mjs blank.meanBelow: mean luma (0-1) under this is black
  blackShare: 0.95, // a frame is also black when this share of its pixels is under that line (a lone bright caption lifts the mean)
});
const TV_BLACK = 16; // video black is Y 16 and white is Y 235
const TV_RANGE = 219;
const DARK_BELOW_Y = TV_BLACK + DETECTOR.blackBelow * TV_RANGE;
export const MAX_SECONDS = 600; // longer videos are refused: the raw frames are 144 KB a second

/** Per lane (A: 3D reels, B: totally-AI videos, C: his own recordings). A and B are runner/BAR.md; C is the face-video bar. */
export const LANE_LIMITS = Object.freeze({
  A: Object.freeze({ motionMean: 6, motionLow2s: 3, stillRunS: 1, cutsPerMin: 40 }),
  B: Object.freeze({ motionMean: 6, motionLow2s: 3, stillRunS: 1, cutsPerMin: 40 }),
  C: Object.freeze({ motionMean: 4, motionLow2s: null, stillRunS: 1.5, cutsPerMin: 15 }),
});
const TRUE_PEAK_MAX_DB = -1.5; // BAR.md: true peak <= -1.5
const FIRST_CHANGE_MAX_S = 0.5;

const sum = (xs) => xs.reduce((a, b) => a + b, 0);

// ── the numbers ───────────────────────────────────────────────────────────────────────────────────

function planeStats(buf, off) {
  let s = 0;
  let s2 = 0;
  let dark = 0;
  for (let i = 0; i < FRAME_BYTES; i++) {
    const v = buf[off + i];
    s += v;
    s2 += v * v;
    if (v < DARK_BELOW_Y) dark++;
  }
  const mean = s / FRAME_BYTES;
  return { mean, dark: dark / FRAME_BYTES, std: Math.max(1, Math.sqrt(Math.max(0, s2 / FRAME_BYTES - mean * mean))) };
}

function stepBetween(buf, a, b, sa, sb) {
  let d = 0;
  let dz = 0;
  for (let i = 0; i < FRAME_BYTES; i++) {
    const ya = buf[a + i];
    const yb = buf[b + i];
    d += Math.abs(yb - ya);
    dz += Math.abs((yb - sb.mean) / sb.std - (ya - sa.mean) / sa.std);
  }
  return { m: d / FRAME_BYTES, mz: dz / FRAME_BYTES };
}

/** Raw 90x160 gray frames (one byte a pixel) -> { m, mz, lumaMeans, darkShares }. A stray tail that is not a whole frame is ignored. */
export function seriesFromRaw(buf) {
  const frames = Math.floor(buf.length / FRAME_BYTES);
  const m = [];
  const mz = [];
  const lumaMeans = [];
  const darkShares = [];
  let prev = null;
  for (let k = 0; k < frames; k++) {
    const cur = planeStats(buf, k * FRAME_BYTES);
    lumaMeans.push(Math.min(1, Math.max(0, (cur.mean - TV_BLACK) / TV_RANGE)));
    darkShares.push(cur.dark);
    if (prev) {
      const s = stepBetween(buf, (k - 1) * FRAME_BYTES, k * FRAME_BYTES, prev, cur);
      m.push(s.m);
      mz.push(s.mz);
    }
    prev = cur;
  }
  return { m, mz, lumaMeans, darkShares };
}

/** Mean motion, the lowest 2 s window (mean of 20 steps) and the longest run of still steps, in seconds, and where each of the two begins. */
export function motionStats(m) {
  if (m.length === 0) return { mean: 0, low2s: 0, lowAt: null, stillRunS: 0, stillAt: null };
  // muse-eval divides a window by 20 even when the clip is shorter than 2 s; here a short clip is averaged over what it has
  let low = Infinity;
  let lowAt = null;
  const windows = Math.max(1, m.length - (DETECTOR.windowSamples - 1));
  for (let i = 0; i < windows; i++) {
    const w = m.slice(i, i + DETECTOR.windowSamples);
    const mean = sum(w) / w.length;
    if (mean < low) [low, lowAt] = [mean, i / FPS];
  }
  let run = 0;
  let best = 0;
  let stillAt = null;
  for (const [i, x] of m.entries()) {
    run = x < DETECTOR.stillBelow ? run + 1 : 0;
    if (run > best) [best, stillAt] = [run, (i + 1 - run) / FPS];
  }
  return { mean: sum(m) / m.length, low2s: low, lowAt, stillRunS: best / FPS, stillAt };
}

// numpy's median: the mean of the two middle values for an even count (the 12 neighbours of a step)
function medianOf(values) {
  const s = [...values].sort((x, y) => x - y);
  const n = s.length;
  return n === 0 ? 0 : n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

/** Times (seconds) where the picture changed: a step well above its own neighbourhood, once per 0.6 s, and not light alone. */
export function changeSpikes(m, mz = null) {
  const out = [];
  let last = -9;
  for (let i = 0; i < m.length; i++) {
    const lo = Math.max(0, i - DETECTOR.neighbours);
    const hi = Math.min(m.length, i + DETECTOR.neighbours + 1);
    const near = [];
    for (let k = lo; k < hi; k++) if (k !== i) near.push(m[k]);
    const t = i / FPS + 0.1;
    if (!(m[i] > Math.max(DETECTOR.spikeFloor, DETECTOR.spikeRatio * medianOf(near)) && t - last > DETECTOR.spikeGapS)) continue;
    if (mz && m[i] > DETECTOR.contentRatioMax * Math.max(mz[i], 1e-3)) continue; // a global dim or flash: not a change, and it hides nothing
    out.push(+t.toFixed(1));
    last = t;
  }
  return out;
}

/**
 * Samples (0.1 s each) that are black: mean luma under 0.02, or (when the shares are given) 95% of the pixels that dark.
 * share = the part of the video that is black, 0-1.
 */
export function blackFrames(lumaMeans, darkShares = []) {
  const at = lumaMeans.flatMap((v, k) => (v < DETECTOR.blackBelow || (darkShares[k] ?? 0) >= DETECTOR.blackShare ? [k] : []));
  return { count: at.length, seconds: at.length / FPS, firstAt: at.length ? at[0] / FPS : null, share: lumaMeans.length ? at.length / lumaMeans.length : 0 };
}

/** Everything the rows need, from the series of one video. */
export function measuresOf(series) {
  const stats = motionStats(series.m);
  const changeTimes = changeSpikes(series.m, series.mz);
  const black = blackFrames(series.lumaMeans, series.darkShares);
  const durationS = (series.m.length + 1) / FPS;
  return {
    motionMean: stats.mean,
    motionLow2s: stats.low2s,
    lowAt: stats.lowAt,
    stillRunS: stats.stillRunS,
    stillAt: stats.stillAt,
    cutsPerMin: +((changeTimes.length * 60) / durationS).toFixed(1),
    changeTimes,
    firstChangeS: changeTimes.length ? changeTimes[0] : null,
    blackSeconds: black.seconds,
    blackFirstAt: black.firstAt,
    blackShare: black.share,
  };
}

// ── reading the file (ffmpeg through src/media/ffmpeg.js only) ────────────────────────────────────

const MISSING = 'The video file is missing.';

/** A cancelled job (or one that lost its place) must stop QC, not become a skipped row. */
const isAbort = (err) => err?.name === 'AbortError' || err?.code === 'job_obsolete' || Boolean(jobSignal()?.aborted);

/** The 10 fps, 90x160 gray series of a video: { ok: true, series } or { ok: false, reason }. Only a cancelled job throws. */
export async function readSeries(file, { maxSeconds = MAX_SECONDS } = {}) {
  if (!file || !fs.existsSync(file)) return { ok: false, reason: MISSING };
  let tmp = null;
  try {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-mm-'));
    const raw = path.join(tmp, 'y.raw');
    // extractplanes keeps the Y values as they are (a plain gray conversion would stretch the video range); it needs yuv420p named.
    // -t stops the file at one second past the cap, so a very long video can never fill the disk.
    await ffmpeg(['-protocol_whitelist', 'file', '-i', file, '-vf', `fps=${FPS},scale=${WIDTH}:${HEIGHT},format=yuv420p,extractplanes=y`, '-an', '-t', String(maxSeconds + 1), '-f', 'rawvideo', '-pix_fmt', 'gray', raw], { timeoutMs: TIMEOUT_MS });
    if (fs.statSync(raw).size > (maxSeconds * FPS + 1) * FRAME_BYTES) return { ok: false, reason: `The video is longer than ${maxSeconds} seconds, so its numbers were not measured.` };
    const series = seriesFromRaw(fs.readFileSync(raw));
    return series.m.length ? { ok: true, series } : { ok: false, reason: 'The video is too short to measure.' };
  } catch (err) {
    if (isAbort(err)) throw err;
    return { ok: false, reason: 'The video could not be read, so its motion was not measured.', error: String(err?.message ?? err).slice(0, 200) };
  } finally {
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

/** The loudest true peak (dBFS) of the sound: { ok: true, truePeak } or { ok: false, reason }. Only a cancelled job throws. */
export async function measureAudio(file) {
  if (!file || !fs.existsSync(file)) return { ok: false, reason: MISSING };
  try {
    const { stderr } = await ffmpeg(['-protocol_whitelist', 'file', '-i', file, '-vn', '-af', 'ebur128=peak=true', '-f', 'null', '-'], { timeoutMs: TIMEOUT_MS });
    const peak = [...stderr.matchAll(/Peak:\s+(-?[\d.]+) dBFS/g)].pop();
    return peak ? { ok: true, truePeak: Number(peak[1]) } : { ok: false, reason: 'No sound could be measured (the sound is silent).' };
  } catch (err) {
    if (isAbort(err)) throw err;
    const msg = String(err?.message ?? err);
    const none = /does not contain any stream|matches no streams|no audio/i.test(msg);
    return { ok: false, reason: none ? 'This video has no sound.' : 'The sound could not be measured.', error: msg.slice(0, 200) };
  }
}

// ── the rows ──────────────────────────────────────────────────────────────────────────────────────

const one = (x) => Number(x).toFixed(1);
// The review page makes a button of a number after "at" (public/v5/features/review/jump.model.js).
const where = (t) => (Number.isFinite(t) ? `, at ${one(t)} s` : '');
// id -> [group, label]: the words of each row, used by the judged rows and by the skipped ones
const LABELS = Object.freeze({
  'motion.mean': ['Video', 'The picture keeps moving'],
  'motion.low2s': ['Video', 'No dull 2 seconds'],
  'motion.still_run': ['Video', 'No frozen stretch'],
  'cuts.per_min': ['Video', 'The picture changes often enough'],
  'video.black_frames': ['Video', 'No black frames'],
  'audio.true_peak': ['Audio', 'Sound peaks stay under the limit'],
  'hook.first_change': ['Video', 'Something changes in the first half second'],
});
const PICTURE_IDS = ['motion.mean', 'motion.low2s', 'motion.still_run', 'cuts.per_min', 'video.black_frames'];
const row = (id, status, detail, fix = null) => ({ id, group: LABELS[id][0], label: LABELS[id][1], status, detail, fix });
const judged = (id, ok, detail, fix) => row(id, ok ? 'pass' : 'warn', detail, ok ? null : fix);
const skipped = (id, reason) => row(id, 'skipped', `Not checked. ${reason}`);

const stillRow = (m, most) => judged('motion.still_run', m.stillRunS <= most,
  `The longest frozen stretch is ${one(m.stillRunS)} s${where(m.stillAt)} (wanted: ${most} s or less).`, 'Change the picture sooner: cut, zoom or move something.');
const blackRow = (m, most) => judged('video.black_frames', m.blackSeconds <= most,
  m.blackSeconds === 0 ? 'No black frames found.' : `${one(m.blackSeconds)} s of black picture, the first at ${one(m.blackFirstAt)} s (${Math.round(m.blackShare * 100)}% of the video).`, 'Cut the black part out, or cover it with a picture.');

function pictureRows(m, lim) {
  const noLow = lim.motionLow2s === null;
  return [
    judged('motion.mean', m.motionMean >= lim.motionMean,
      `Average motion is ${one(m.motionMean)} (wanted: ${lim.motionMean} or more).`, 'Add more movement: faster cuts, zooms or moving graphics.'),
    judged('motion.low2s', noLow || m.motionLow2s >= lim.motionLow2s,
      `The quietest 2 seconds${where(m.lowAt)}${Number.isFinite(m.lowAt) ? ',' : ''} move ${one(m.motionLow2s)} (${noLow ? 'no limit is set for this kind of video' : `wanted: ${lim.motionLow2s} or more`}).`,
      'Find the quiet stretch and add a cut, a zoom or a moving graphic there.'),
    stillRow(m, lim.stillRunS),
    judged('cuts.per_min', m.cutsPerMin >= lim.cutsPerMin,
      `${one(m.cutsPerMin)} changes a minute (wanted: ${lim.cutsPerMin} or more).`, 'Add more cuts or new pictures.'),
    blackRow(m, 0),
  ];
}

const peakRow = (tp) => judged('audio.true_peak', tp <= TRUE_PEAK_MAX_DB,
  `The loudest peak is ${one(tp)} dB (wanted: ${TRUE_PEAK_MAX_DB} dB or lower).`, 'Turn the volume down a little so the peaks stay under the limit, then render again.');

const hookRow = (t) => judged('hook.first_change', t !== null && t <= FIRST_CHANGE_MAX_S,
  t === null ? 'No change of picture was found in the whole video.' : `The first change is at ${one(t)} s (wanted: within ${FIRST_CHANGE_MAX_S} s).`,
  'Start with a cut, a zoom or moving words in the first half second.');

/**
 * The seven rows, in a fixed order. video: { ok: true, measures } or { ok: false, reason }; audio: { ok: true, truePeak } or
 * { ok: false, reason }; lane: 'A' | 'B' | 'C'. A part that could not be measured gives skipped rows that say why.
 */
export function metricRows({ video, audio, lane }) {
  if (!Object.hasOwn(LANE_LIMITS, lane)) throw new RangeError(`Unknown lane: ${String(lane)}`);
  const picture = video.ok ? pictureRows(video.measures, LANE_LIMITS[lane]) : PICTURE_IDS.map((id) => skipped(id, video.reason));
  const sound = audio.ok ? peakRow(audio.truePeak) : skipped('audio.true_peak', audio.reason);
  const hook = video.ok ? hookRow(video.measures.firstChangeS) : skipped('hook.first_change', video.reason);
  return [...picture, sound, hook];
}

/** 'A' | 'B' | 'C' for a render, or null when its lane is not known (a finished film from outside the app). */
export function laneOf({ timings = null, recorded = false } = {}) {
  const marked = String(timings?.lane ?? '').toUpperCase();
  if (Object.hasOwn(LANE_LIMITS, marked)) return marked;
  return recorded ? 'C' : null;
}

/**
 * The lane a render is filed under, written to timings.lane when the render is made: C when the narration is his own
 * recording, B for everything else made in the app (AI voice, the animated presenter, an AI twin). Lane A (the full-AI
 * engine reel) is written by the reels.render job itself.
 */
export const laneForRender = (render, pkg) => (pkg?.presenter?.mode !== 'animated' && ownRecordedVoice(render, pkg) ? 'C' : 'B');

/**
 * The seven numbers as ONE row, so a video never needs more than one tick for them: warn when any number misses its
 * lane's limit (every number is listed, one per line, and the fix names only the misses), pass when all are fine,
 * skipped (no tick) when nothing could be measured. `metrics` keeps each number's own status by id.
 */
export function qualityRow(input) {
  const rows = metricRows(input);
  const missed = rows.filter((r) => r.status === 'warn');
  const measured = rows.some((r) => r.status !== 'skipped');
  const reasons = [...new Set(rows.map((r) => r.detail.replace(/^Not checked\. /, '')))];
  const lines = rows.map((r) => (r.status === 'skipped' ? r.detail : `${r.status === 'warn' ? 'Needs work' : 'OK'}: ${r.detail}`));
  return {
    id: 'quality.numbers',
    group: 'Video',
    label: 'Video quality numbers',
    status: missed.length ? 'warn' : measured ? 'pass' : 'skipped',
    detail: measured ? lines.join('\n') : `Not checked. ${reasons.join(' ')}`,
    fix: missed.length ? missed.map((r) => r.fix).join('\n') : null,
    metrics: Object.fromEntries(rows.map((r) => [r.id, r.status])),
  };
}

/**
 * A finished film from outside the app has no lane, so how lively it is stays its maker's business. Black or frozen picture
 * is a fault in any film. The limits come from his 62 posted films, measured on 1 Jan 2027: at most 0.2 s of black, and
 * a still picture of up to 4.8 s (one film: 7.1 s at its very start).
 */
export const FILM_LIMITS = Object.freeze({ blackS: 0.5, stillRunS: 6 });
const filmsSeen = new Map(); // hash of the file -> its measures: a tick runs the checks again, the film is the same

async function filmRows(render, log) {
  const key = render?.video_sha256 ?? null;
  const seen = filmsSeen.get(key) ?? await readSeries(render?.video_path ?? null).then((s) => (s.ok ? { ok: true, measures: measuresOf(s.series) } : s));
  if (!seen.ok) {
    if (seen.error) log(`media metrics: ${seen.reason} (${seen.error})`, null, 'warn');
    return [skipped('video.black_frames', seen.reason)];
  }
  if (key) filmsSeen.set(key, seen);
  if (filmsSeen.size > 20) filmsSeen.delete(filmsSeen.keys().next().value);
  return [blackRow(seen.measures, FILM_LIMITS.blackS), stillRow(seen.measures, FILM_LIMITS.stillRunS)];
}

/** The one numbers row for a render of a known lane; for a finished film (no lane) black and frozen picture only. A video that cannot be read gives a skipped row; only a cancelled job throws. */
export async function mediaMetricChecks({ render, lane, log = () => {} }) {
  if (!Object.hasOwn(LANE_LIMITS, lane)) return filmRows(render, log);
  const file = render?.video_path ?? null;
  const seen = await readSeries(file);
  const audio = await measureAudio(file);
  const video = seen.ok ? { ok: true, measures: measuresOf(seen.series) } : seen;
  for (const part of [seen, audio]) if (!part.ok && part.error) log(`media metrics: ${part.reason} (${part.error})`, null, 'warn');
  const row = qualityRow({ video, audio, lane });
  log(`media metrics (lane ${lane}): ${Object.entries(row.metrics).map(([id, st]) => `${id} ${st}`).join(', ')}`);
  return [row];
}
