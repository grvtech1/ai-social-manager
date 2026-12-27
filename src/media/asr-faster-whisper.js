// Optional offline CTranslate2 ASR. Executable/model paths are local-file configuration only.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { paths } from '../config.js';
import { IntegrationError, MissingRequirementError } from '../core/errors.js';
import { probe, runBinary } from './ffmpeg.js';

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
const BROKEN = '\uFFFD';

export function checkedWhisperResult(out) {
  if (!out || typeof out.text !== 'string' || out.text.length > 300000 || !Array.isArray(out.words) || !out.words.length || out.words.length > 12000
    || !Number.isFinite(out.seconds) || out.seconds <= 0 || out.seconds > 3600) throw new IntegrationError('Offline Whisper returned no usable word timestamps');
  const total = out.words.length;
  let dropped = 0;
  let previous = 0;
  const kept = [];
  for (const word of out.words) {
    // Truly invalid: bad text, non-finite timestamps, or end beyond the audio duration.
    if (typeof word.text !== 'string' || !word.text.trim() || word.text.length > 500 || word.text.includes(BROKEN)
      || !Number.isFinite(word.start) || !Number.isFinite(word.end)
      || word.end > out.seconds + 0.1) { dropped++; continue; }
    // Clamp an overlapping start to the previous word's end (a small overlap is a rounding
    // artefact, not a sign that the audio is wrong; never move the clock backwards).
    const start = Math.max(word.start, previous);
    // Zero-length after clamping (or originally zero-length) → drop.
    if (word.end <= start) { dropped++; continue; }
    kept.push({ text: word.text.trim(), start, end: word.end });
    previous = word.end;
  }
  if (dropped / total > INVALID_WORD_THRESHOLD) {
    throw new IntegrationError(`Offline Whisper returned too many invalid timestamps: ${dropped} of ${total} words dropped (threshold ${Math.round(INVALID_WORD_THRESHOLD * 100)}%)`);
  }
  if (!kept.length) throw new IntegrationError('Offline Whisper returned no valid word timestamps after filtering');
  return { text: kept.map((w) => w.text).join(' '), words: kept, engine: 'faster-whisper-cpu-int8', clock: 'file' };
}

const MIN_TIMEOUT_MS = 15 * 60_000; // 15 minutes

/**
 * Transcribe an audio file with the offline faster-whisper worker.
 *
 * Timeout: `timeoutMs` is a lower bound; if the audio file can be probed and its
 * duration exceeds what 3× would cover, the timeout is extended to
 * max(timeoutMs, ceil(3 × durationSeconds × 1000)): hearing takes about 1.7 minutes for a
 * minute of sound on his laptop (28 Dec 2026), so 1.5× cut off every take over ten minutes.
 * `probeAudio` is injectable so tests can supply a mock without running ffprobe.
 */
export async function transcribeFasterWhisper(audioFile, { language = null, timeoutMs = MIN_TIMEOUT_MS, tools = fasterWhisperTools(), run = runBinary, probeAudio = probe } = {}) {
  if (!fasterWhisperFiles(tools)) throw new MissingRequirementError('Offline Whisper needs its Python and local model files', 'See docs/FREE-PRODUCTION.md. Nothing is downloaded automatically.');
  if (!path.isAbsolute(audioFile) || !fs.statSync(audioFile).isFile()) throw new IntegrationError('Offline Whisper needs a local audio file');
  // Scale timeout with media duration so a long recording does not hit the fixed 15-min cap.
  let resolvedTimeout = timeoutMs;
  try {
    const info = await probeAudio(audioFile);
    const durationS = Number(info?.format?.duration ?? 0);
    if (durationS > 0) resolvedTimeout = Math.max(timeoutMs, Math.ceil(3 * durationS * 1000));
  } catch { /* ffprobe unavailable or not a recognised media file: keep the caller's timeout */ }
  const languageCode = { hindi: 'hi', hinglish: 'hi', hi: 'hi', english: 'en', en: 'en' }[language] ?? null;
  const { stdout } = await run(tools.python, ['-I', '-X', 'utf8', worker], { timeoutMs: resolvedTimeout, input: JSON.stringify({ audioFile, modelDir: tools.modelDir, language: languageCode, threads: 2 }) });
  // The worker writes ASCII only (other letters as escapes), so a broken character in what came through means that the pipe cut one in two.
  if (stdout.includes(BROKEN)) throw new IntegrationError('Offline Whisper transcript contains corrupted characters (U+FFFD): the JSON was decoded with a split multi-byte sequence; check that runBinary uses setEncoding(\'utf8\')');
  let out;
  try { out = JSON.parse(stdout); } catch { throw new IntegrationError('Offline Whisper did not return usable transcription'); }
  return checkedWhisperResult(out);
}
