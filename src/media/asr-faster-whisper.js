// Optional offline CTranslate2 ASR. Executable/model paths are local-file configuration only.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { paths } from '../config.js';
import { IntegrationError, MissingRequirementError } from '../core/errors.js';
import { runBinary } from './ffmpeg.js';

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

export function checkedWhisperResult(out) {
  if (!out || typeof out.text !== 'string' || out.text.length > 300000 || !Array.isArray(out.words) || !out.words.length || out.words.length > 12000
    || !Number.isFinite(out.seconds) || out.seconds <= 0 || out.seconds > 3600) throw new IntegrationError('Offline Whisper returned no usable word timestamps');
  let previous = 0;
  for (const word of out.words) {
    if (typeof word.text !== 'string' || !word.text.trim() || word.text.length > 500 || !Number.isFinite(word.start) || !Number.isFinite(word.end)
      || word.start < previous || word.end <= word.start || word.end > out.seconds + 0.1) throw new IntegrationError('Offline Whisper returned invalid word timestamps');
    previous = word.end;
  }
  return { text: out.text, words: out.words.map(({ text, start, end }) => ({ text: text.trim(), start, end })), engine: 'faster-whisper-cpu-int8', clock: 'file' };
}

export async function transcribeFasterWhisper(audioFile, { language = null, timeoutMs = 15 * 60_000, tools = fasterWhisperTools(), run = runBinary } = {}) {
  if (!fasterWhisperFiles(tools)) throw new MissingRequirementError('Offline Whisper needs its Python and local model files', 'See docs/FREE-PRODUCTION.md. Nothing is downloaded automatically.');
  if (!path.isAbsolute(audioFile) || !fs.statSync(audioFile).isFile()) throw new IntegrationError('Offline Whisper needs a local audio file');
  const languageCode = { hindi: 'hi', hinglish: 'hi', hi: 'hi', english: 'en', en: 'en' }[language] ?? null;
  const { stdout } = await run(tools.python, ['-I', '-X', 'utf8', worker], { timeoutMs, input: JSON.stringify({ audioFile, modelDir: tools.modelDir, language: languageCode, threads: 2 }) });
  let out;
  try { out = JSON.parse(stdout); } catch { throw new IntegrationError('Offline Whisper did not return usable transcription'); }
  return checkedWhisperResult(out);
}
