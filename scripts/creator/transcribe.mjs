// What was actually said in recordings, word by word: Whisper large-v3 (faster-whisper, fp16) on
// a free Kaggle T4, in Hindi and English mode. The PC's model cannot follow Hinglish.
// The app does the same for a video's takes (Studio → AI Edit → Takes); this is the same job from the
// command line (src/cloud/asr-kaggle.js). Only the audio goes up, as a private dataset; the dataset
// AND the notebook (whose output holds the transcripts) are deleted afterwards and checked.
//   node scripts/creator/transcribe.mjs --out <dir> [--prompt "<text>"] take1.mp4 take2.mp4 voice.m4a
// Writes <dir>/<name>.json: { hindi: { text, words: [{ w, s, e, p }] }, english: { ... } } and
// <dir>/cleanup-<time>.json (the cleanup receipt).
// --prompt: an initial prompt for the Hindi pass (Whisper copies its style): e.g. mixed script with
// the English words in Latin ("क्या तुम AI से shopping करवाओगे? ChatGPT, context window"), so
// Hinglish comes back as Hindi in Devanagari + English in Latin, and words like "AI" are not dropped.
// Free quota: about 30 GPU hours a week (Kaggle → Settings); a 1-minute take uses ~3 minutes.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { createKaggleClient } from '../../src/cloud/kaggle.js';
import { transcribeOnKaggle } from '../../src/cloud/asr-kaggle.js';
import { createSecretStore } from '../../src/core/secrets.js';
import { paths } from '../../src/config.js';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { out: { type: 'string' }, prompt: { type: 'string', default: '' } } });
if (!values.out || !positionals.length) {
  console.error('Usage: node scripts/creator/transcribe.mjs --out <dir> <media files...>');
  process.exit(2);
}
const secrets = createSecretStore({ dir: paths.secrets, log: { info() {}, warn: console.warn, error: console.error } });
const kaggle = createKaggleClient({ token: await secrets.get('kaggle_api_token'), timeoutMs: 120_000 });
const files = positionals.map((file) => ({ name: path.basename(file, path.extname(file)).replace(/[^\w-]/g, '_').slice(0, 80), path: file }));
fs.mkdirSync(values.out, { recursive: true });
const { results, cleanup } = await transcribeOnKaggle({ kaggle, files, prompt: values.prompt, log: (m) => console.log(m) });
for (const [name, result] of Object.entries(results)) fs.writeFileSync(path.join(values.out, `${name}.json`), JSON.stringify(result));
fs.writeFileSync(path.join(values.out, `cleanup-${Date.now().toString(36)}.json`), `${JSON.stringify(cleanup, null, 2)}\n`);
console.log('written:', Object.keys(results).map((n) => `${n}.json`).join(', ') || 'nothing');
console.log(cleanup?.allVerified ? 'Kaggle dataset and notebook deleted (checked)' : `CLEANUP PENDING: ${(cleanup?.pending ?? []).join(' | ')}`);
