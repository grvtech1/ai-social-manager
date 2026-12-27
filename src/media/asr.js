// On-device speech recognition (Whisper via transformers.js, CPU) for your own recordings:
// gives word timestamps so scenes and captions follow what you actually said. The model
// (~80 MB, int8) downloads once into data/models. ASM_DISABLE_WHISPER=1 (tests) or the
// "estimate" timing setting skips it and falls back to word-count timing.
import { spawn } from 'node:child_process';
import { behind } from '../core/priority.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { paths } from '../config.js';
import { ffmpeg } from './ffmpeg.js';
import { IntegrationError } from '../core/errors.js';
import { transcribeFasterWhisper } from './asr-faster-whisper.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_WHISPER_MODEL = 'onnx-community/whisper-base_timestamped';

export const whisperDisabled = (settings) => process.env.ASM_DISABLE_WHISPER === '1' || settings.production.timing?.method === 'estimate';

function runWorker(input, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = behind(spawn(process.execPath, [path.join(here, 'whisper-worker.mjs')], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }));
    let buf = '';
    let stderr = '';
    let result = null;
    let error = null;
    const timer = setTimeout(() => {
      child.kill();
      reject(new IntegrationError('Speech timing (Whisper) timed out', { retryable: true }));
    }, timeoutMs);
    child.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line.startsWith('{')) continue;
        try {
          const ev = JSON.parse(line);
          if (ev.event === 'result') result = ev;
          if (ev.event === 'error') error = ev.message;
        } catch {
          // ignore non-JSON library output
        }
      }
    });
    child.stderr.on('data', (d) => {
      stderr = (stderr + d).slice(-3000);
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(new IntegrationError(`Whisper could not start: ${e.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0 || error || !result) reject(new IntegrationError(`Whisper failed: ${(error ?? stderr).slice(0, 300)}`, { hint: 'The speech model (~80 MB) downloads on first use — check the internet connection.' }));
      else resolve(result);
    });
    child.stdin.end(JSON.stringify(input));
  });
}

/** Transcribe a WAV/any audio file to words with start/end seconds. */
export async function transcribeWords(audioFile, { language = null, model = DEFAULT_WHISPER_MODEL, timeoutMs = 15 * 60_000, engine = 'whisper' } = {}) {
  if (engine === 'faster-whisper') return transcribeFasterWhisper(audioFile, { language, timeoutMs });
  const raw = `${audioFile}.f32`;
  await ffmpeg(['-i', audioFile, '-ac', '1', '-ar', '16000', '-f', 'f32le', raw], { timeoutMs: 120_000 });
  try {
    const input = { cacheDir: paths.models, model, audioFile: raw, language };
    // The first run downloads the model; one retry absorbs a dropped connection.
    const r = await runWorker(input, timeoutMs).catch((err) => (/fetch failed|ECONNRESET|ETIMEDOUT/i.test(err.message) ? runWorker(input, timeoutMs) : Promise.reject(err)));
    return { text: r.text, words: r.words, ms: r.ms };
  } finally {
    fs.rmSync(raw, { force: true });
  }
}

export const whisperModelReady = (model = DEFAULT_WHISPER_MODEL) => fs.existsSync(path.join(paths.models, ...model.split('/')));
