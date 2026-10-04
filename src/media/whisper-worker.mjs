// Whisper speech recognition with word timestamps (transformers.js, CPU), run in a child process
// so model memory is released after each use. Input: JSON on stdin
//   { cacheDir, model, audioFile (raw float32 mono 16 kHz), language? }
// Output: one JSON line per event on stdout: loaded / result { text, words: [{ text, start, end }] } / error.
import fs from 'node:fs';
import { env, pipeline } from '@huggingface/transformers';
import { joinWordPieces } from './align.js';

async function readStdin() {
  let data = '';
  for await (const chunk of process.stdin) data += chunk;
  return JSON.parse(data);
}

const say = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);

try {
  const input = await readStdin();
  env.cacheDir = input.cacheDir;
  env.allowRemoteModels = true;
  const t0 = Date.now();
  const asr = await pipeline('automatic-speech-recognition', input.model, { dtype: 'q8', device: 'cpu' });
  say({ event: 'loaded', ms: Date.now() - t0 });
  const buf = fs.readFileSync(input.audioFile);
  // Copy into a fresh, 4-byte-aligned buffer (small Node buffers can sit at odd pool offsets).
  const audio = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength - (buf.byteLength % 4)));
  const out = await asr(audio, {
    return_timestamps: 'word',
    chunk_length_s: 30,
    stride_length_s: 5,
    ...(input.language ? { language: input.language, task: 'transcribe' } : {}),
  });
  const words = joinWordPieces(out.chunks ?? []);
  say({ event: 'result', text: out.text ?? '', words, ms: Date.now() - t0 });
  process.exit(0);
} catch (err) {
  say({ event: 'error', message: String(err?.message ?? err).slice(0, 500) });
  process.exit(1);
}
