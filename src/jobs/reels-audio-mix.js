// Original score + SFX mixed under the narration (C3 port, 3 Nov 2026).
//
// Outside trick: AI-PopUp-work/reels/engine/audio_reel.py makes a reel's soundtrack from the stage events
// (audio/music.wav, audio/sfx.wav) and mixes it with numpy. The app does NOT depend on Python for this:
//   * stays outside: generating the score and the sound effects (the synth) — a reel project hands the job
//     its finished files: a score WAV and an SFX events JSON (+ the sample WAVs the events point at);
//   * ported here: the mixing — music ducked under the voice (ffmpeg sidechaincompress), every SFX placed at
//     its time (adelay), then a two-pass loudnorm master (-14 LUFS, true peak <= -1 dBTP, stereo).
//
// His voice is never sped up, re-pitched or stretched: it only gets a pan (the same one finalizeHfAudio uses),
// a resample to 48 kHz and padding with silence to the video length.
//
// DOUBLE DUCKING: audio_reel.py ALREADY ducks its music stem under the speech (about 6.9 dB, it multiplies the
// score by 1 - 0.55 x the speech envelope) and its SFX stem by about 6 dB. A score that comes from that script must
// therefore be sent with `alreadyDucked: true`: the app then applies NO sidechain duck (same as duckDb 0) and only
// places, levels and masters the stems. Without the flag (default false) the app ducks the score itself, about
// duckDb (default 9) under the voice, which is right for a plain, un-ducked music file.
//
// SFX events JSON (all paths are relative to the project folder):
//   { "version": 1, "events": [ { "file": "audio/sfx/hit.wav", "t": 12.5, "db": -6 }, ... ] }
//
// Everything is optional and OFF unless reelsRenderJob is given `audioMix`; nothing here runs otherwise.
import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '../core/errors.js';
import { durationOf, ffmpeg as realFfmpeg } from '../media/ffmpeg.js';
import { PAN_FACTOR, DEFAULT_TARGET_LUFS } from '../media/hf-loudness.js';
import { stripAbsPaths } from '../core/strip-paths.js';
import { VOICE_OVER_MUSIC_DB } from '../media/audio-mix.js';

export const AUDIO_MIX_LIMITS = Object.freeze({
  maxWavBytes: 150 * 1024 * 1024,
  maxJsonBytes: 256 * 1024,
  maxEvents: 64,
  maxDurationS: 900,
  maxRelPathChars: 260,
});

const TARGET_LUFS_RANGE = [-20, -10];
// Ceiling for the master. -1.5 leaves room for the AAC encode that follows, which can add a few tenths of a dB;
// the file the user gets is then measured by finalizeHfAudio and the acceptance script (<= -1 dBTP).
export const TRUE_PEAK_DB = -1.5;
export const LRA = 11;
const DUCK_DB_DEFAULT = 9;
const DUCK_DB_RANGE = [0, 24];
const MUSIC_DB_RANGE = [-30, 6];
const SFX_DB_RANGE = [-40, 6];
// The duck the cap on a loud score counts on: audio_reel.py's own (about 6.9) for a stem ducked outside the app, else
// this mix's duckDb (steady, the key is levelled), never more than the ducker was measured to give.
const ALREADY_DUCKED_CREDIT_DB = 6;
const MAX_DUCK_CREDIT_DB = 18;
const SAMPLE_RATE = 48000;
// The pan is finalizeHfAudio's own (PAN_FACTOR, imported): -3.01 dB per channel, mono voice into both channels.
// Each ffmpeg pass of the mix gets the same generous limit (a long reel on this laptop can take minutes).
const FFMPEG_PASS_TIMEOUT_MS = 5 * 60_000;

// Ducker. The voice is first levelled by a compander so the detector sees the same level whenever he speaks
// (quiet or loud words alike) and the gain reduction is a steady ~duckDb, not a function of how loud a word is.
// Compression ratio 20: gain reduction = (level - threshold) * (1 - 1/20).
const SC_RATIO = 20;
const SC_LEVEL_DB = -15.1;
const SC_COMPAND = 'compand=attacks=0.02:decays=0.3:points=-80/-80|-50/-80|-40/-14|0/-14:soft-knee=3';
const SC_ATTACK_MS = 20;
const SC_RELEASE_MS = 400;
const MIN_THRESHOLD = 0.000976563;   // ffmpeg's sidechaincompress lower bound

// Before every WAV input of the mix command: read the file as a plain wav from disk, never guess the format from its
// content and never open another protocol (http, subfile, concat...) that a playlist hidden in a .wav could name.
export const WAV_INPUT_FLAGS = Object.freeze(['-protocol_whitelist', 'file', '-f', 'wav']);

const inputError = (message) => new AppError('reels_audio_input', message, { status: 422, retryable: false });
/**
 * `cause` is the ffmpeg error being wrapped: its retry flags travel on, because the job worker retries only a
 * retryable error (ffmpeg marks out-of-memory and timeout as retryable; assemble/memory.js reads `outOfMemory`).
 */
const mixError = (message, cause = null) => {
  const err = new AppError('reels_audio_mix_failed', message, { retryable: Boolean(cause?.retryable) });
  if (cause?.outOfMemory) err.outOfMemory = true;
  return err;
};

const fmt = (n) => String(Number(Number(n).toFixed(3)));
const inRange = (n, [lo, hi]) => typeof n === 'number' && Number.isFinite(n) && n >= lo && n <= hi;
const isSafeNumber = (n) => typeof n === 'number' && Number.isFinite(n);

/** Threshold (linear, as sidechaincompress wants it) that gives about duckDb dB of reduction on levelled speech. */
function duckThreshold(duckDb) {
  const db = SC_LEVEL_DB - duckDb / (1 - 1 / SC_RATIO);
  return Math.min(1, Math.max(MIN_THRESHOLD, 10 ** (db / 20)));
}

function checkRelative(rel, label) {
  if (typeof rel !== 'string' || rel.length === 0) throw inputError(`${label} must be a non-empty relative path`);
  if (rel.length > AUDIO_MIX_LIMITS.maxRelPathChars) throw inputError(`${label} is too long`);
  if (rel.includes('\0')) throw inputError(`${label} contains an invalid character`);
  // Absolute, drive-letter, URL, UNC, alternate-data-stream forms all contain ':' or start with a separator.
  if (rel.includes(':') || /^[\\/]/.test(rel) || path.win32.isAbsolute(rel) || path.posix.isAbsolute(rel)) {
    throw inputError(`${label} must be a relative path inside the project`);
  }
  if (rel.split(/[\\/]+/).includes('..')) throw inputError(`${label} must stay inside the project`);
}

/**
 * ffmpeg chooses a demuxer by CONTENT, so a file called .wav that is really a DASH/HLS/ffconcat playlist would make it
 * open whatever the playlist names, outside the project. A real WAV starts with RIFF....WAVE (RF64 for long ones).
 */
function hasWaveHeader(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const head = Buffer.alloc(12);
    if (fs.readSync(fd, head, 0, 12, 0) < 12) return false;
    const magic = head.toString('latin1', 0, 4);
    return (magic === 'RIFF' || magic === 'RF64') && head.toString('latin1', 8, 12) === 'WAVE';
  } catch {
    return false;
  } finally {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* best effort */ } }
  }
}

function insideDir(file, dir) {
  const prefix = dir.endsWith(path.sep) ? dir : dir + path.sep;
  return file.startsWith(prefix);
}

/**
 * Resolve a file to its real path, require it to be a plain file inside the project, check extension and size.
 * Messages carry only the label — never a path.
 */
function resolveFile(file, { realProject, ext, label, maxBytes, realpath, wave = false }) {
  if (path.extname(file).toLowerCase() !== ext) throw inputError(`${label} must be a ${ext} file`);
  let real;
  let st;
  try {
    real = realpath(file);
    st = fs.statSync(real);
  } catch {
    throw inputError(`${label} was not found`);
  }
  if (!insideDir(real, realProject)) throw inputError(`${label} must be inside the project`);
  if (!st.isFile()) throw inputError(`${label} must be a plain file`);
  if (st.size > maxBytes) throw inputError(`${label} is too large (limit ${Math.round(maxBytes / 1048576)} MB)`);
  if (st.size === 0) throw inputError(`${label} is empty`);
  if (wave && !hasWaveHeader(real)) throw inputError(`${label} is not a WAV file`);
  return real;
}

function resolveRelative(projectDir, rel, opts) {
  checkRelative(rel, opts.label);
  return resolveFile(path.resolve(projectDir, rel), opts);
}

function readEvents(jsonFile, { limits, label }) {
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(jsonFile, 'utf8'));
  } catch {
    throw inputError(`${label} is not valid JSON`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw inputError(`${label} must be a JSON object`);
  if (parsed.version !== 1) throw inputError(`${label} has an unsupported version (want 1)`);
  if (!Array.isArray(parsed.events)) throw inputError(`${label} needs an "events" array`);
  if (parsed.events.length > limits.maxEvents) throw inputError(`${label} has too many events (limit ${limits.maxEvents})`);
  return parsed.events;
}

/**
 * Validate the whole request; returns a frozen plan. No ffmpeg, no writes.
 * @returns {{music: string|null, sfx: {file:string, ms:number, db:number}[], duckDb:number, musicDb:number, targetLufs:number}}
 */
function planMix({ audioMix, projectDir, voiceFile, durationS, limits, realpath }) {
  if (!audioMix || typeof audioMix !== 'object' || Array.isArray(audioMix)) throw inputError('audioMix must be an object');
  const {
    music, sfx, duckDb = DUCK_DB_DEFAULT, musicDb = 0, targetLufs = DEFAULT_TARGET_LUFS, alreadyDucked = false,
  } = audioMix;
  if (music == null && sfx == null) throw inputError('audioMix needs a music file, an sfx events file, or both');
  if (typeof alreadyDucked !== 'boolean') throw inputError('audioMix.alreadyDucked must be true or false');
  if (!inRange(duckDb, DUCK_DB_RANGE)) throw inputError(`audioMix.duckDb must be between ${DUCK_DB_RANGE[0]} and ${DUCK_DB_RANGE[1]}`);
  if (!inRange(musicDb, MUSIC_DB_RANGE)) throw inputError(`audioMix.musicDb must be between ${MUSIC_DB_RANGE[0]} and ${MUSIC_DB_RANGE[1]}`);
  if (!inRange(targetLufs, TARGET_LUFS_RANGE)) throw inputError(`audioMix.targetLufs must be between ${TARGET_LUFS_RANGE[0]} and ${TARGET_LUFS_RANGE[1]}`);

  let realProject;
  try { realProject = fs.realpathSync.native(projectDir); } catch { throw inputError('The project folder was not found'); }

  const wav = (label) => ({ realProject, ext: '.wav', label, maxBytes: limits.maxWavBytes, realpath, wave: true });
  const voice = resolveFile(voiceFile, wav('voice file'));
  const musicFile = music == null ? null : resolveRelative(realProject, music, wav('audioMix.music'));

  const events = [];
  if (sfx != null) {
    const jsonFile = resolveRelative(realProject, sfx, {
      realProject, ext: '.json', label: 'audioMix.sfx', maxBytes: limits.maxJsonBytes, realpath,
    });
    readEvents(jsonFile, { limits, label: 'audioMix.sfx' }).forEach((ev, i) => {
      const where = `sfx event ${i}`;
      if (!ev || typeof ev !== 'object' || Array.isArray(ev)) throw inputError(`${where} must be an object`);
      if (!isSafeNumber(ev.t) || ev.t < 0 || ev.t > durationS) {
        throw inputError(`${where}: time must be between 0 and the video length (${fmt(durationS)} s)`);
      }
      const db = ev.db ?? 0;
      if (!inRange(db, SFX_DB_RANGE)) throw inputError(`${where}: db must be between ${SFX_DB_RANGE[0]} and ${SFX_DB_RANGE[1]}`);
      const file = resolveRelative(realProject, ev.file, wav(`${where} file`));
      events.push(Object.freeze({ file, ms: Math.round(ev.t * 1000), db }));
    });
  }
  return Object.freeze({
    voice, music: musicFile, sfx: Object.freeze(events), musicDb, targetLufs, alreadyDucked,
    // The duck that is really applied: none when the score was already ducked under the speech outside the app.
    duckDb: alreadyDucked ? 0 : duckDb,
  });
}

// What the voice and the score go through before their levels meet: each is measured through the same (wavLufs).
const VOICE_CHAIN = `aresample=${SAMPLE_RATE},pan=stereo|c0=${PAN_FACTOR}*c0|c1=${PAN_FACTOR}*c0`;
const SCORE_CHAIN = `aresample=${SAMPLE_RATE},aformat=channel_layouts=stereo`;

/** The ffmpeg filter graph: voice (+ ducker detector), music, SFX at their ms -> one stereo float stream. */
function buildGraph(plan, durationS) {
  const d = fmt(durationS);
  const chains = [];
  const labels = [];
  const ducking = plan.music !== null && plan.duckDb > 0;
  // input 0 = voice, then music, then the SFX files in event order
  chains.push(`[0:a]${VOICE_CHAIN}${ducking ? ',asplit=2[vo_a][vo_b]' : '[vo_a]'}`);
  chains.push(`[vo_a]apad=whole_dur=${d}[vo]`);
  labels.push('[vo]');
  let next = 1;
  if (plan.music !== null) {
    chains.push(`[${next}:a]${SCORE_CHAIN},volume=${fmt(plan.musicDb)}dB[mus]`);
    if (ducking) {
      // The detector is padded to the video length too: sidechaincompress ends when its sidechain input ends, so a
      // voice shorter than the video would otherwise cut the score dead at the end of the voice.
      chains.push(`[vo_b]apad=whole_dur=${d},aformat=channel_layouts=mono,${SC_COMPAND}[sc]`);
      chains.push(`[mus][sc]sidechaincompress=threshold=${duckThreshold(plan.duckDb).toFixed(6)}:ratio=${SC_RATIO}`
        + `:attack=${SC_ATTACK_MS}:release=${SC_RELEASE_MS}:makeup=1[musd]`);
      labels.push('[musd]');
    } else {
      labels.push('[mus]');
    }
    next += 1;
  }
  plan.sfx.forEach((ev, i) => {
    chains.push(`[${next}:a]aresample=${SAMPLE_RATE},aformat=channel_layouts=stereo,volume=${fmt(ev.db)}dB,adelay=${ev.ms}|${ev.ms}[s${i}]`);
    labels.push(`[s${i}]`);
    next += 1;
  });
  chains.push(`${labels.join('')}amix=inputs=${labels.length}:duration=longest:normalize=0:dropout_transition=0,`
    + `atrim=end=${d},asetpts=PTS-STARTPTS[mixout]`);
  return chains.join(';');
}

export function parseLoudnorm(stderr) {
  const start = stderr.lastIndexOf('{');
  const end = stderr.lastIndexOf('}');
  if (start < 0 || end < start) throw mixError('Could not measure the mix loudness');
  let json;
  try { json = JSON.parse(stderr.slice(start, end + 1)); } catch { throw mixError('Could not read the loudness measurement'); }
  const num = (k) => Number(json[k]);
  const m = {
    input_i: num('input_i'), input_tp: num('input_tp'), input_lra: num('input_lra'),
    input_thresh: num('input_thresh'), target_offset: num('target_offset'),
  };
  if (!Object.values(m).every(Number.isFinite)) throw mixError('The mix is silent or could not be measured');
  return m;
}

/** Integrated loudness of a checked WAV as the mix hears it: its first `seconds`, through `chain`; NaN when it cannot be measured. */
async function wavLufs(file, chain, seconds, signal) {
  try {
    const { stderr } = await realFfmpeg([...WAV_INPUT_FLAGS, '-t', fmt(seconds), '-i', file, '-af', `${chain},ebur128`, '-f', 'null', '-'], { signal, timeoutMs: FFMPEG_PASS_TIMEOUT_MS });
    return Number(stderr.slice(stderr.lastIndexOf('Summary:')).match(/I:\s*(-?[\d.]+) LUFS/)?.[1] ?? NaN);
  } catch (err) {
    if (signal?.aborted) throw signal.reason ?? err;
    return Number.NaN; // the mix itself reports a file it cannot read
  }
}

/**
 * The plan with a score that would cover the voice turned down: under speech it stays 6 dB below it at any musicDb or
 * duckDb. A score already that low, or a silent or unmeasured one, is left as given.
 */
async function holdUnderVoice(plan, seconds, signal) {
  if (plan.music === null) return plan;
  const [voice, music] = [await wavLufs(plan.voice, VOICE_CHAIN, seconds, signal), await wavLufs(plan.music, SCORE_CHAIN, seconds, signal)];
  if (!(voice > -60 && music > -60)) return plan;
  const credit = plan.alreadyDucked ? ALREADY_DUCKED_CREDIT_DB : Math.min(plan.duckDb, MAX_DUCK_CREDIT_DB);
  const cap = Math.round((voice - VOICE_OVER_MUSIC_DB - music + credit) * 100) / 100;
  return cap < plan.musicDb ? Object.freeze({ ...plan, musicDb: cap, heldDb: Math.round((plan.musicDb - cap) * 10) / 10 }) : plan;
}

/**
 * Mix the score and the SFX under the narration and master the result.
 *
 * @param {object} o
 * @param {string} o.projectDir   - Project (snapshot) folder; every input must live inside it.
 * @param {string} o.voiceFile    - Mono/stereo voice WAV inside projectDir.
 * @param {{music?: string, sfx?: string, duckDb?: number, musicDb?: number, targetLufs?: number, alreadyDucked?: boolean}} o.audioMix
 *   music/sfx are paths relative to projectDir. duckDb default 9; musicDb default 0 (dB on the score as given).
 *   alreadyDucked (boolean, default false): true when the stems were already ducked under the speech outside the app
 *   (audio_reel.py does, about 6.9 dB). The app then applies NO sidechain duck (equivalent to duckDb 0), whatever
 *   duckDb says, so the score is not ducked twice. Anything but a boolean is refused.
 * @param {string} o.outWav       - Where the stereo 48 kHz 16-bit master is written.
 * @param {number} [o.durationS]  - Output length (the video's). Read from o.videoFile when absent.
 * @param {string} [o.videoFile]
 * @param {AbortSignal} [o.signal]
 * @param {Function} [o._ffmpeg] [o._durationOf] [o._realpath] [o.limits]  injectable for tests
 * @returns {Promise<{outWav:string, durationS:number, targetLufs:number, sfxCount:number, plan:object}>}
 */
export async function mixReelAudio({
  projectDir, voiceFile, audioMix, outWav, durationS, videoFile, signal, limits: limitOverrides,
  _ffmpeg = realFfmpeg, _durationOf = durationOf, _realpath = fs.realpathSync.native,
} = {}) {
  const limits = { ...AUDIO_MIX_LIMITS, ...limitOverrides };
  const seconds = durationS ?? await _durationOf(videoFile);
  if (!isSafeNumber(seconds) || seconds <= 0 || seconds > limits.maxDurationS) {
    throw inputError(`The video length must be between 0 and ${limits.maxDurationS} s`);
  }
  const asked = planMix({ audioMix, projectDir, voiceFile, durationS: seconds, limits, realpath: _realpath });
  const plan = await holdUnderVoice(asked, seconds, signal);

  const rawWav = path.join(path.dirname(outWav), `${path.basename(outWav, path.extname(outWav))}.raw.wav`);
  const inputs = [plan.voice, ...(plan.music ? [plan.music] : []), ...plan.sfx.map((e) => e.file)];
  // Files this mix knows by name are replaced literally first (longest first), so even a file name with a space
  // vanishes whole; stripAbsPaths then catches any other absolute path. The reason after the path stays.
  const knownPaths = [...new Set([...inputs, rawWav, outWav])].sort((a, b) => b.length - a.length);
  const scrub = (text) => stripAbsPaths(knownPaths.reduce((t, p) => t.split(p).join('<path>'), text));
  const run = async (args, timeoutMs) => {
    try {
      return await _ffmpeg(args, { signal, timeoutMs });
    } catch (err) {
      if (signal?.aborted) throw signal.reason ?? err;
      throw mixError(`Audio mix failed: ${scrub(String(err?.message ?? err)).slice(0, 400)}`, err);
    }
  };
  const target = plan.targetLufs;
  const base = `loudnorm=I=${fmt(target)}:TP=${TRUE_PEAK_DB}:LRA=${LRA}`;

  try {
    // Pass 1: mix to 32-bit float (no clipping before the master).
    await run([
      '-y', ...inputs.flatMap((f) => [...WAV_INPUT_FLAGS, '-i', f]),
      '-filter_complex', buildGraph(plan, seconds),
      '-map', '[mixout]', '-ac', '2', '-ar', String(SAMPLE_RATE), '-c:a', 'pcm_f32le', rawWav,
    ], FFMPEG_PASS_TIMEOUT_MS);
    // Pass 2: measure.
    const { stderr } = await run([
      '-y', '-i', rawWav, '-af', `${base}:print_format=json`, '-f', 'null', '-',
    ], FFMPEG_PASS_TIMEOUT_MS);
    const m = parseLoudnorm(String(stderr ?? ''));
    // Pass 3: apply the measured values linearly (no pumping). When the peak cannot take the gain the
    // linear mode cannot reach the target, so let loudnorm limit dynamically instead.
    const linear = (target - m.input_i) <= (TRUE_PEAK_DB - m.input_tp);
    const measuredArgs = linear
      ? `:measured_I=${fmt(m.input_i)}:measured_TP=${fmt(m.input_tp)}:measured_LRA=${fmt(m.input_lra)}`
        + `:measured_thresh=${fmt(m.input_thresh)}:offset=${fmt(m.target_offset)}:linear=true`
      : ':linear=false';
    await run([
      '-y', '-i', rawWav, '-af', `${base}${measuredArgs},aresample=${SAMPLE_RATE}`,
      '-ac', '2', '-ar', String(SAMPLE_RATE), '-c:a', 'pcm_s16le', outWav,
    ], FFMPEG_PASS_TIMEOUT_MS);
    if (!fs.existsSync(outWav)) throw mixError('The audio mix wrote nothing');
  } catch (err) {
    try { fs.rmSync(outWav, { force: true }); } catch { /* best effort */ }
    throw err;
  } finally {
    try { fs.rmSync(rawWav, { force: true }); } catch { /* best effort */ }
  }
  return Object.freeze({
    outWav, durationS: seconds, targetLufs: target, sfxCount: plan.sfx.length, plan: Object.freeze(planSummary(plan)),
  });
}

// Plan summary for logs (no paths).
function planSummary(plan) {
  return {
    duckDb: plan.duckDb, alreadyDucked: plan.alreadyDucked, musicDb: plan.musicDb, music: plan.music !== null, sfx: plan.sfx.length,
    ...(plan.heldDb ? { heldDb: plan.heldDb } : {}),
  };
}
