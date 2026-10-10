// What was actually said in recordings, word by word: Whisper large-v3 (faster-whisper, fp16) on
// a free Kaggle T4, in Hindi and English mode. The PC's model cannot follow Hinglish.
// Only the audio goes up, as a private dataset; the dataset AND the notebook (whose output holds
// the transcripts) are deleted afterwards and checked: <out>/cleanup-<run>.json.
//   node scripts/creator/transcribe.mjs --out <dir> [--prompt "<text>"] take1.mp4 take2.mp4 voice.m4a
// Writes <dir>/<name>.json: { hindi: { text, words: [{ w, s, e, p }] }, english: { ... } }.
// --prompt: an initial prompt for the Hindi pass (Whisper copies its style): e.g. mixed script with
// the English words in Latin ("क्या तुम AI से shopping करवाओगे? ChatGPT, context window"), so
// Hinglish comes back as Hindi in Devanagari + English in Latin, and words like "AI" are not dropped.
// Free quota: about 30 GPU hours a week (Kaggle → Settings); a 1-minute take uses ~3 minutes.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { createKaggleClient } from '../../src/cloud/kaggle.js';
import { createSecretStore } from '../../src/core/secrets.js';
import { paths } from '../../src/config.js';
import { ffmpeg } from '../../src/media/ffmpeg.js';
import { cleanupKaggle } from './kaggle-cleanup.mjs';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { out: { type: 'string' }, prompt: { type: 'string', default: '' } } });
if (!values.out || !positionals.length) {
  console.error('Usage: node scripts/creator/transcribe.mjs --out <dir> <media files...>');
  process.exit(2);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const secrets = createSecretStore({ dir: paths.secrets, log: { info() {}, warn: console.warn, error: console.error } });
const kaggle = createKaggleClient({ token: await secrets.get('kaggle_api_token'), timeoutMs: 120_000 });
const owner = await kaggle.whoami();
const stamp = Date.now().toString(36);
const dsSlug = `asm-asr-${stamp}`;
const kSlug = `asm-asr-run-${stamp}`;

// The Kaggle job: faster-whisper reads the audio decoded here (its own decoder clashes with
// Kaggle's PyAV); no previous-text conditioning, which keeps it from looping on Hinglish.
const CODE = `
import glob, json, os, subprocess, sys
subprocess.run([sys.executable, '-m', 'pip', 'install', '-q', 'faster-whisper'], check=True)
from faster_whisper import WhisperModel
import soundfile as sf
files = sorted(glob.glob('/kaggle/input/**/*.flac', recursive=True))
model = WhisperModel('large-v3', device='cuda', compute_type='float16')
PROMPT = json.loads(${JSON.stringify(JSON.stringify(values.prompt))}) or None
os.makedirs('/kaggle/working/out', exist_ok=True)
for f in files:
    name = os.path.splitext(os.path.basename(f))[0]
    audio, sr = sf.read(f, dtype='float32')
    res = {}
    for lang, key in [('hi', 'hindi'), ('en', 'english')]:
        segs, info = model.transcribe(audio, language=lang, word_timestamps=True, vad_filter=False, condition_on_previous_text=False, beam_size=5,
                                      initial_prompt=PROMPT if lang == 'hi' else None)
        words, text = [], []
        for sg in segs:
            text.append(sg.text)
            for w in (sg.words or []):
                words.append({'w': w.word, 's': w.start, 'e': w.end, 'p': w.probability})
        res[key] = {'text': ' '.join(text), 'words': words}
    json.dump(res, open(f'/kaggle/working/out/{name}.json', 'w', encoding='utf-8'), ensure_ascii=False)
    print(name, 'done', len(res['hindi']['words']), flush=True)
`;

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-asr-'));
const dataset = { slug: dsSlug, created: false };
const notebook = { slug: kSlug, created: false };
fs.mkdirSync(values.out, { recursive: true });
try {
  const tokens = [];
  for (const file of positionals) {
    const name = path.basename(file, path.extname(file)).replace(/[^\w-]/g, '_');
    const flac = path.join(work, `${name}.flac`);
    await ffmpeg(['-y', '-i', file, '-vn', '-ac', '1', '-ar', '16000', flac], { timeoutMs: 10 * 60_000 });
    tokens.push(await kaggle.uploadFile(flac, `${name}.flac`));
  }
  await kaggle.createDataset({ owner, slug: dsSlug, title: `asm asr ${stamp}`, fileTokens: tokens });
  dataset.created = true;
  console.log(`audio uploaded as private dataset ${owner}/${dsSlug}`);
  try {
    // Kaggle answers 403 while a new dataset is still being created.
    let ready = false;
    for (let i = 0; i < 60 && !ready; i += 1) {
      await sleep(10_000);
      try {
        const st = await kaggle.datasetStatus({ owner, slug: dsSlug });
        if (st === 'FAILED' || st === 'DELETED') throw new Error(`Kaggle could not process the audio (${st})`);
        ready = st === 'READY';
      } catch (err) {
        if (err.code !== 'kaggle_auth') throw err;
      }
    }
    if (!ready) throw new Error('The Kaggle dataset never became ready');
    await kaggle.saveKernel({ owner, slug: kSlug, title: `asm asr run ${stamp}`, code: CODE, datasets: [`${owner}/${dsSlug}`], machineShape: 'NvidiaTeslaT4', timeoutSeconds: 3600 });
    notebook.created = true;
    console.log('transcribing on Kaggle (a few minutes)…');
    let status = null;
    for (let i = 0; i < 180; i += 1) {
      await sleep(10_000);
      // A dropped connection while waiting is not a failed run: ask again next round.
      try {
        ({ status } = await kaggle.kernelStatus({ owner, slug: kSlug }));
      } catch (err) {
        if (!err.retryable) throw err;
        console.warn(`Kaggle not reachable for a moment (${err.message.slice(0, 80)}); still waiting`);
      }
      if (/complete|error|cancel/i.test(String(status))) break;
    }
    const { files, log } = await kaggle.kernelOutput({ owner, slug: kSlug });
    fs.writeFileSync(path.join(values.out, 'kaggle-run.log'), String(log ?? ''));
    if (!/complete/i.test(String(status))) throw new Error(`Kaggle run ${status}: see ${path.join(values.out, 'kaggle-run.log')}`);
    for (const f of files ?? []) {
      const base = path.basename(String(f.fileName ?? ''));
      if (base.endsWith('.json') && f.url) await kaggle.download(f.url, path.join(values.out, base), 20 * 1024 ** 2);
    }
    console.log('written:', fs.readdirSync(values.out).filter((f) => f.endsWith('.json')).join(', '));
  } finally {
    const receipt = await cleanupKaggle({ kaggle, owner, dataset, notebook, dir: values.out, file: `cleanup-${stamp}.json` });
    console.log(receipt.allVerified ? 'Kaggle dataset and notebook deleted (checked)' : `CLEANUP PENDING: ${receipt.pending.join(' | ')}`);
  }
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
