// Optional offline CTranslate2 ASR. Executable/model paths are local-file configuration only.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { paths } from '../config.js';
import { IntegrationError, MissingRequirementError } from '../core/errors.js';
import { takeLevels } from '../edit/levels.js';
import { HINDI, hearingWindows, withoutEcho } from './asr-recipe.js';
import { jobSignal } from '../core/job-context.js';
import { probe, runBinary } from './ffmpeg.js';
import { freeCommitMb, memoryFree } from './memory.js';

const worker = fileURLToPath(new URL('./faster-whisper-worker.py', import.meta.url));
const MODEL_FILES = ['model.bin', 'config.json', 'tokenizer.json'];

export function fasterWhisperTools() {
  let config = {};
  try { config = JSON.parse(fs.readFileSync(path.join(paths.data, 'local-tools.json'), 'utf8')); } catch { /* unconfigured */ }
  const pick = (name) => typeof config?.[name] === 'string' ? config[name].trim() : '';
  return { python: pick('fasterWhisperPython'), modelDir: pick('fasterWhisperModelDir') };
}

export function fasterWhisperFiles(tools = fasterWhisperTools()) {
  const file = (p) => { try { return path.isAbsolute(p) && fs.statSync(p).isFile(); } catch { return false; } };
  return Boolean(file(tools.python) && path.isAbsolute(tools.modelDir) && MODEL_FILES.every((name) => file(path.join(tools.modelDir, name)))
    && ['vocabulary.json', 'vocabulary.txt'].some((name) => file(path.join(tools.modelDir, name))));
}

/** No model load, downloads, inference or network. */
export async function fasterWhisperStatus({ tools = fasterWhisperTools(), run = runBinary } = {}) {
  if (!fasterWhisperFiles(tools)) return { ready: false, note: 'Offline Whisper is not configured. Name its Python and complete local model folder in data/local-tools.json after approving installation.' };
  try {
    const { stdout } = await run(tools.python, ['-I', '-X', 'utf8', worker], { input: JSON.stringify({ check: true }), timeoutMs: 5000 });
    const out = JSON.parse(stdout);
    if (!out.ready) throw new Error('missing package');
    return { ready: true, note: 'faster-whisper and local model files are present. CPU int8, two threads; no download or upload. Recognition quality still needs a listening check.' };
  } catch { return { ready: false, note: 'The configured Python cannot find faster-whisper. Install it in that environment after approving the download.' }; }
}

/**
 * Validate and clean a raw word-timestamp result from the Python worker.
 *
 * Clamping policy (see docs/FREE-PRODUCTION.md review, finding 2):
 * - Words with non-string / empty text, a broken character (U+FFFD: the model stopped inside
 *   a letter), non-finite timestamps, or end > seconds+0.1
 *   are DROPPED and counted toward the invalid total. The text is made of the words that stay.
 * - Zero-length words (end ≤ start, after any clamping) are DROPPED.
 * - Overlapping words (start < previous end) have their start CLAMPED to previous end;
 *   if clamping makes them zero-length they are then dropped.
 * - The whole result is rejected only when > 20 % of the input words are dropped
 *   (INVALID_WORD_THRESHOLD).  Clamped-but-kept words are not counted as invalid.
 */
const INVALID_WORD_THRESHOLD = 0.20;
const ENGINE = 'faster-whisper-cpu-int8';
const noWords = (message) => new IntegrationError(message, { details: { silent: true } }); // it ran, and there were none
const BROKEN = '\uFFFD';

export function checkedWhisperResult(out) {
  assertAnswer(out);
  const total = out.words.length;
  const kept = timedWords(out);
  const dropped = total - kept.length;
  if (dropped / total > INVALID_WORD_THRESHOLD) {
    throw new IntegrationError(`Offline Whisper returned too many invalid timestamps: ${dropped} of ${total} words dropped (threshold ${Math.round(INVALID_WORD_THRESHOLD * 100)}%)`);
  }
  if (!kept.length) throw new IntegrationError('Offline Whisper returned no valid word timestamps after filtering');
  return { text: kept.map((w) => w.text).join(' '), words: kept, engine: ENGINE, clock: 'file' };
}

/** The worker's answer has the shape of one, and words. */
function assertAnswer(out) {
  if (Array.isArray(out?.words) && !out.words.length) throw noWords('Offline Whisper returned no usable word timestamps: no words were heard');
  if (!out || typeof out.text !== 'string' || out.text.length > 300000 || !Array.isArray(out.words) || out.words.length > 12000
    || !Number.isFinite(out.seconds) || out.seconds <= 0 || out.seconds > 3600) throw new IntegrationError('Offline Whisper returned no usable word timestamps');
}

/** The words with a usable time, none before the one it follows. */
function timedWords(out) {
  let previous = 0;
  const kept = [];
  for (const word of out.words) {
    // Truly invalid: bad text, non-finite timestamps, or end beyond the audio duration.
    if (typeof word.text !== 'string' || !word.text.trim() || word.text.length > 500 || word.text.includes(BROKEN)
      || !Number.isFinite(word.start) || !Number.isFinite(word.end)
      || word.end > out.seconds + 0.1) continue;
    // Clamp an overlapping start to the previous word's end (a small overlap is a rounding
    // artefact, not a sign that the audio is wrong; never move the clock backwards).
    const start = Math.max(word.start, previous);
    // Zero-length after clamping (or originally zero-length) → drop.
    if (word.end <= start) continue;
    kept.push({ text: word.text.trim(), start, end: word.end, ...(typeof word.p === 'number' ? { p: word.p } : {}) });
    previous = word.end;
  }
  return kept;
}

/**
 * The words of a Hindi hearing. The hint coming back and a circle go first: a circle's words often stand at one moment, and counted as
 * bad times they cost him the whole take (28 Dec 2026: 59 of 199). Then the words without a usable time go, however many: speech that is
 * left without words is found and heard again (src/edit/unheard.js).
 */
function hindiWords(out, levels) {
  assertAnswer(out);
  const words = withoutEcho(out.words.filter((w) => typeof w?.text === 'string' && Number.isFinite(w.start) && Number.isFinite(w.end)), levels);
  return timedWords({ ...out, words });
}

const MIN_TIMEOUT_MS = 15 * 60_000; // 15 minutes
// 1.1 to 2.8 minutes for a minute of sound were measured with four threads (28 Dec 2026); the app gives the model two.
const PACE = 5;
const LOADING_MS = 3 * 60_000; // the model itself, read from the disk of a busy laptop
// A part that is heard again has six times its length, at least a minute: one bad cut had no answer after six minutes.
const PART_PACE = 6;
const PART_LEAST = 60;
// What Windows must be able to give out (MB). Measured on 28 Dec 2026: 4,300 with the model loaded and up to 5,900 while it hears, 3,400 of
// it copies of the model laid out for speed (CT2_PACKED_GEMM); without them 850 with the model loaded.
const FAST_MB = 7000;
const SMALL_MB = 3500;
const LANGUAGES = { hindi: 'hi', hinglish: 'hi', hi: 'hi', english: 'en', en: 'en' };

/**
 * Transcribe an audio file with the offline faster-whisper worker.
 *
 * Hindi and Hinglish are asked with the recipe of asr-recipe.js; every other language plainly.
 * Timeout: `timeoutMs` is a lower bound; when the length of the sound is known it is at least
 * five times that and the loading of the model.
 * `probeAudio` and `levels` are injectable so tests need no FFmpeg.
 */
export async function transcribeFasterWhisper(audioFile, { language = null, timeoutMs = MIN_TIMEOUT_MS, tools = fasterWhisperTools(), run = runWithRoom, probeAudio = probe, levels = takeLevels } = {}) {
  assertReady(audioFile, tools);
  // Scale timeout with media duration so a long recording does not hit the fixed 15-min cap.
  let durationS = 0;
  try {
    durationS = Number((await probeAudio(audioFile))?.format?.duration ?? 0);
  } catch { /* ffprobe unavailable or not a recognised media file: keep the caller's timeout */ }
  const resolvedTimeout = durationS > 0 ? Math.max(timeoutMs, Math.ceil(PACE * durationS * 1000) + LOADING_MS) : timeoutMs;
  const languageCode = LANGUAGES[language] ?? null;
  const sound = languageCode === 'hi' ? await levels(audioFile, { seconds: durationS || null }) : null;
  const windows = sound && hearingWindows(sound);
  if (windows && !windows.length) throw noWords('Offline Whisper was not started: there is no voice in this sound');
  const out = await askWorker(tools, run, resolvedTimeout, { audioFile, modelDir: tools.modelDir, language: languageCode, threads: 2, ...(windows ? { ...HINDI, clips: windows.flat() } : {}) });
  if (!sound) return checkedWhisperResult(out);
  let words = hindiWords(out, sound);
  // It wrote only its hint, or went in a circle: there may be speech under it, so each window is heard once more, alone.
  if (!words.length) words = await hearParts(audioFile, windows.map(([from, to]) => ({ from, to })), { language, levels: sound, tools, run });
  if (!words.length) throw new IntegrationError('Offline Whisper wrote only its own hint, twice: nothing of what he says');
  return { text: words.map((w) => w.text).join(' '), words, engine: ENGINE, clock: 'file' };
}

/** The parts of a sound as the worker hears them, [from, to, time limit] seconds: a long one in windows, one without his voice not at all. */
function partRequests(parts, levels) {
  const windows = parts.flatMap(({ from, to }) => hearingWindows(levels.subarray(Math.round(from * 100), Math.round(to * 100))).map((w) => w.map((x) => Math.round((from + x) * 100) / 100)));
  return windows.map(([from, to]) => [from, to, Math.max(PART_LEAST, Math.ceil(PART_PACE * (to - from)))]);
}

/**
 * Some parts of a sound, [{ from, to }] seconds, each heard alone in one start of the model: their words, on the clock of the sound.
 * A part that takes longer than its time is given up, and the model starts again with those behind it. What was heard is never lost
 * to a later failure. `levels`: the 10 ms levels of the same sound.
 */
export async function hearParts(audioFile, parts, { language = null, levels, tools = fasterWhisperTools(), run = runWithRoom, log = () => {} }) {
  assertReady(audioFile, tools);
  const languageCode = LANGUAGES[language] ?? null;
  const recipe = languageCode === 'hi' ? HINDI : { temperature: HINDI.temperature };
  const words = [];
  for (let left = partRequests(parts, levels); left.length;) {
    let out;
    try {
      const limit = LOADING_MS + 1000 * left.reduce((sum, part) => sum + part[2], 0);
      out = await askWorker(tools, run, limit, { audioFile, modelDir: tools.modelDir, language: languageCode, threads: 2, ...recipe, parts: left });
      if (out.words?.length) words.push(...(languageCode === 'hi' ? hindiWords(out, levels) : checkedWhisperResult(out).words));
    } catch (err) {
      if (!words.length) throw err;
      log(`hearing the missed parts again broke off (${err.message}); what was heard is kept`, null, 'warn');
      break;
    }
    if (!(out.gaveUp >= 0)) break;
    log(`the part from ${left[out.gaveUp]?.[0]} s on took too long and was given up`, null, 'warn');
    left = left.slice(out.gaveUp + 1);
  }
  return words;
}

/**
 * The model's program, started as his laptop has room for it: the fast way, or the small one, which needs a fifth of the memory and
 * about a quarter more time. When the fast one runs out of memory all the same, the small one goes on in its place.
 */
export async function runWithRoom(bin, args, options, { run = runBinary, freeMb = freeCommitMb, room = memoryFree } = {}) {
  if ((await freeMb()) >= FAST_MB) {
    try {
      return await run(bin, args, options);
    } catch (err) {
      if (!err?.outOfMemory) throw err;
    }
  }
  await room(SMALL_MB, { signal: jobSignal() }); // up to three minutes; then it is tried with what there is
  return run(bin, args, { ...options, input: JSON.stringify({ ...JSON.parse(options.input), small: true }) });
}

function assertReady(audioFile, tools) {
  if (!fasterWhisperFiles(tools)) throw new MissingRequirementError('Offline Whisper needs its Python and local model files', 'See docs/FREE-PRODUCTION.md. Nothing is downloaded automatically.');
  if (!path.isAbsolute(audioFile) || !fs.statSync(audioFile).isFile()) throw new IntegrationError('Offline Whisper needs a local audio file');
}

/** The worker's answer to one request, as it said it. */
async function askWorker(tools, run, timeoutMs, request) {
  const { stdout } = await run(tools.python, ['-I', '-X', 'utf8', worker], { timeoutMs, input: JSON.stringify(request) });
  // The worker writes ASCII only (other letters as escapes), so a broken character in what came through means that the pipe cut one in two.
  if (stdout.includes(BROKEN)) throw new IntegrationError('Offline Whisper transcript contains corrupted characters (U+FFFD): the JSON was decoded with a split multi-byte sequence; check that runBinary uses setEncoding(\'utf8\')');
  try { return JSON.parse(stdout); } catch { throw new IntegrationError('Offline Whisper did not return usable transcription'); }
}
