// What was said in his takes, word by word: Whisper large-v3 (faster-whisper, fp16) on a free Kaggle
// T4, in Hindi mode (the script as its prompt, so Hinglish comes back as Hindi plus English words in
// Latin) and in English mode. Only the sound goes up — 16 kHz mono FLAC, never the picture — as a
// private dataset; the dataset and the notebook (its output holds the transcripts) are deleted
// afterwards and the deletion is checked. The words are romanised here (src/media/romanise.js), so
// they compare with his Hinglish script. scripts/creator/transcribe.mjs is the same job as a CLI.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ffmpeg } from '../media/ffmpeg.js';
import { romaniseToken } from '../media/romanise.js';
import { AppError } from '../core/errors.js';
import { cleanupKaggle } from './kaggle-cleanup.js';

export const ASR_SOURCE = 'Whisper large-v3 (Kaggle), romanised automatically';
const PROMPT_MAX = 600;

// faster-whisper reads the audio decoded here (its own decoder clashes with Kaggle's PyAV); no
// previous-text conditioning, which keeps it from looping on Hinglish.
const kernelCode = (prompt) => `
import glob, json, os, subprocess, sys
subprocess.run([sys.executable, '-m', 'pip', 'install', '-q', 'faster-whisper'], check=True)
from faster_whisper import WhisperModel
import soundfile as sf
files = sorted(glob.glob('/kaggle/input/**/*.flac', recursive=True))
model = WhisperModel('large-v3', device='cuda', compute_type='float16')
PROMPT = json.loads(${JSON.stringify(JSON.stringify(prompt))}) or None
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

/**
 * The Hindi pass's words romanised, in order, as transcript words ({ text, start, end }); empty and
 * punctuation-only pieces are left out, and a word whose end comes before its start is mended.
 */
export function romanisedWords(result) {
  return (result?.hindi?.words ?? [])
    .map((w) => ({ text: romaniseToken(String(w.w ?? '').trim()).replace(/[<>]/g, '').slice(0, 40), start: Number(w.s), end: Number(w.e) }))
    .filter((w) => /[\p{L}\p{N}]/u.test(w.text) && Number.isFinite(w.start) && Number.isFinite(w.end))
    .map((w) => ({ ...w, start: Math.max(0, Math.round(w.start * 1000) / 1000), end: Math.max(Math.round(w.start * 1000) / 1000, Math.round(w.end * 1000) / 1000) }))
    .filter((w, i, all) => i === 0 || w.start >= all[i - 1].start);
}

/**
 * Transcribe `files` ([{ name: a safe file name, path }]) on Kaggle. `kaggle`: a client
 * (src/cloud/kaggle.js); `heartbeat` is called while waiting (the job's lease). Returns
 * { results: { [name]: { hindi, english } }, cleanup } — the cleanup receipt says whether the
 * dataset and the notebook were deleted (checked).
 */
export async function transcribeOnKaggle({ kaggle, files, prompt = '', log = () => {}, heartbeat = () => {}, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), pollMs = 10_000, maxPolls = 180 }) {
  if (!files.length) return { results: {}, cleanup: null };
  if (files.some((f) => !/^[\w-]{1,80}$/.test(f.name))) throw new AppError('invalid', 'A take name for the transcript is not safe');
  const owner = await kaggle.whoami();
  const stamp = Date.now().toString(36);
  const dataset = { slug: `asm-asr-${stamp}`, created: false };
  const notebook = { slug: `asm-asr-run-${stamp}`, created: false };
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-asr-'));
  try {
    const tokens = [];
    for (const f of files) {
      const flac = path.join(work, `${f.name}.flac`);
      await ffmpeg(['-y', '-v', 'error', '-i', f.path, '-vn', '-ac', '1', '-ar', '16000', flac], { timeoutMs: 10 * 60_000 });
      tokens.push(await kaggle.uploadFile(flac, `${f.name}.flac`));
      heartbeat();
    }
    await kaggle.createDataset({ owner, slug: dataset.slug, title: `asm asr ${stamp}`, fileTokens: tokens });
    dataset.created = true;
    log(`the takes' sound is up as a private Kaggle dataset (${files.length} file${files.length > 1 ? 's' : ''})`);
    const results = {};
    let cleanup = null;
    try {
      let ready = false;
      // Kaggle answers 403 while a new dataset is still being created.
      for (let i = 0; i < 60 && !ready; i += 1) {
        await sleep(pollMs);
        heartbeat();
        try {
          const st = await kaggle.datasetStatus({ owner, slug: dataset.slug });
          if (st === 'FAILED' || st === 'DELETED') throw new AppError('kaggle_failed', `Kaggle could not process the sound (${st})`);
          ready = st === 'READY';
        } catch (err) {
          if (err.code !== 'kaggle_auth') throw err;
        }
      }
      if (!ready) throw new AppError('kaggle_failed', 'The Kaggle dataset never became ready');
      await kaggle.saveKernel({ owner, slug: notebook.slug, title: `asm asr run ${stamp}`, code: kernelCode(String(prompt).slice(0, PROMPT_MAX)), datasets: [`${owner}/${dataset.slug}`], machineShape: 'NvidiaTeslaT4', timeoutSeconds: 3600 });
      notebook.created = true;
      log('transcribing on a Kaggle T4 (a few minutes)');
      let status = null;
      for (let i = 0; i < maxPolls; i += 1) {
        await sleep(pollMs);
        heartbeat();
        try {
          ({ status } = await kaggle.kernelStatus({ owner, slug: notebook.slug }));
        } catch (err) {
          if (!err.retryable) throw err; // a dropped connection while waiting is not a failed run
        }
        if (/complete|error|cancel/i.test(String(status))) break;
      }
      if (!/complete/i.test(String(status))) throw new AppError('kaggle_failed', `The Kaggle transcription ${status ? `ended: ${status}` : 'did not finish in time'}`, { retryable: true });
      const { files: outputs } = await kaggle.kernelOutput({ owner, slug: notebook.slug });
      for (const o of outputs ?? []) {
        const base = path.basename(String(o.fileName ?? ''));
        const name = base.replace(/\.json$/, '');
        if (!base.endsWith('.json') || !o.url || !files.some((f) => f.name === name)) continue;
        const out = path.join(work, base);
        await kaggle.download(o.url, out, 20 * 1024 ** 2);
        results[name] = JSON.parse(fs.readFileSync(out, 'utf8'));
      }
    } finally {
      cleanup = await cleanupKaggle({ kaggle, owner, dataset, notebook });
      log(cleanup.allVerified ? 'Kaggle dataset and notebook deleted (checked)' : `Kaggle cleanup pending: ${cleanup.pending.join(' | ')}`, null, cleanup.allVerified ? 'info' : 'warn');
    }
    return { results, cleanup };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}
