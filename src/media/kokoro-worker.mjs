// Kokoro-82M (Apache-2.0) text-to-speech, run in a child process so model memory is released
// after every render and the dashboard stays responsive. Input: JSON on stdin
//   { cacheDir, voice, speed, dtype, jobs: [{ text, out }] }  or  { cacheDir, listVoices: true }
// Output: one JSON line per event on stdout.
import { KokoroTTS } from 'kokoro-js';
import { env } from '@huggingface/transformers';

const MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';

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
  const tts = await KokoroTTS.from_pretrained(MODEL, { dtype: input.dtype ?? 'q8', device: 'cpu' });
  say({ event: 'loaded', ms: Date.now() - t0 });
  if (input.listVoices) {
    say({ event: 'voices', voices: tts.voices ?? tts.list_voices?.() ?? null });
  } else {
    for (const [i, job] of input.jobs.entries()) {
      const t = Date.now();
      const audio = await tts.generate(job.text, { voice: input.voice, speed: input.speed ?? 1 });
      await audio.save(job.out);
      say({ event: 'job', index: i, ms: Date.now() - t });
    }
  }
  say({ event: 'done' });
  process.exit(0);
} catch (err) {
  say({ event: 'error', message: String(err?.message ?? err).slice(0, 500) });
  process.exit(1);
}
