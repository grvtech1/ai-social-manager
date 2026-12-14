// Heard-text check of made ZONOS lines (W0.3 release check): a local speech-to-text listens to each made wav and the result is
// compared with the text that was spoken to the voice. Word error 5% or less passes. Then read the heard text and listen too.
//   node scripts/voice-heard-check.mjs --wavs <folder of .wav files> --lines <text file, one spoken line per wav> [--show] [--aliases <json>]
// The wavs are matched to the lines by sorted file name (line01.wav, line02.wav, ...). Runs on this PC only: nothing is sent anywhere,
// and nothing is downloaded: with no offline speech model ready the check stops and says so. It never runs ZONOS.
import fs from 'node:fs';
import path from 'node:path';
import { transcribeWords, whisperModelReady } from '../src/media/asr.js';
import { fileURLToPath } from 'node:url';
import { fasterWhisperFiles, fasterWhisperTools } from '../src/media/asr-faster-whisper.js';
import { runBinary } from '../src/media/ffmpeg.js';
import { ALIASES, MAX_ERROR_PCT, heardCheck, heardWords, pickEngine, workerText } from './voice-heard-lib.mjs';

const WORKER = fileURLToPath(new URL('../src/media/faster-whisper-worker.py', import.meta.url));

const argOf = (name) => { const at = process.argv.indexOf(name); return at >= 0 ? process.argv[at + 1] ?? null : null; };

function readInputs() {
  const dir = argOf('--wavs');
  const linesFile = argOf('--lines');
  if (!dir || !linesFile || !fs.existsSync(dir) || !fs.existsSync(linesFile)) throw new Error('Name the made lines and their text: --wavs <folder> --lines <text file>');
  const files = fs.readdirSync(dir).filter((f) => /\.wav$/i.test(f)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((f) => path.join(dir, f));
  const lines = fs.readFileSync(linesFile, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const extra = argOf('--aliases');
  const aliases = extra ? [...ALIASES, ...JSON.parse(fs.readFileSync(extra, 'utf8'))] : ALIASES;
  return { files, lines, aliases };
}

async function main() {
  const { files, lines, aliases } = readInputs();
  const engine = pickEngine({ fasterReady: fasterWhisperFiles(), whisperReady: whisperModelReady() });
  if (!engine) {
    console.error('No offline speech model is ready on this PC (faster-whisper in data/local-tools.json, or the app\'s whisper model). Nothing is downloaded here: ask first, then set it up.');
    return 1;
  }
  const heard = new Map();
  const textOf = async (file) => {
    if (engine !== 'faster-whisper') return (await transcribeWords(file, { language: 'hi', engine })).text ?? '';
    const { python, modelDir } = fasterWhisperTools(); // words only: the caption-time cleaner is not part of a word check
    const { stdout } = await runBinary(python, ['-I', '-X', 'utf8', WORKER], { timeoutMs: 10 * 60_000, input: JSON.stringify({ audioFile: path.resolve(file), modelDir, language: 'hi' }) });
    return workerText(stdout);
  };
  const transcribe = async (file) => { const text = await textOf(file); heard.set(file, text); return text; };
  const r = await heardCheck({ files, lines, transcribe, aliases });
  console.log(`engine ${engine}; ${files.length} lines, ${r.words} spoken words, ${r.errors} word errors`);
  console.log(`word error: ${r.wer}%   (gate <= ${MAX_ERROR_PCT}%)  ${r.pass ? 'PASS' : 'FAIL'}`);
  r.perLine.forEach((l, i) => { if (l.errors) console.log(`  ${path.basename(files[i])}: ${l.errors} of ${l.words} words`); });
  if (process.argv.includes('--show')) files.forEach((f, i) => console.log(`${path.basename(f)}\n  spoken: ${heardWords(lines[i], aliases).join(' ')}\n  heard:  ${heardWords(heard.get(f), aliases).join(' ')}`));
  console.log('Now read the heard text and listen to the lines before trusting this number.');
  return r.pass ? 0 : 1;
}

main().then((code) => { process.exitCode = code; }, (err) => { console.error(err.message); process.exitCode = 1; });
