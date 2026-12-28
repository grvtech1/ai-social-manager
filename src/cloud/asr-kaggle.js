// What was said in his takes, word by word: Whisper large-v3 (faster-whisper, fp16) on a free Kaggle
// T4, in Hindi mode (the script as its prompt, so Hinglish comes back as Hindi plus English words in
// Latin) and in English mode. Only the sound goes up — 16 kHz mono FLAC, never the picture, and the
// parts he left out of a take are silenced first — as a private dataset; the dataset and the notebook
// (its output holds the transcripts) are deleted afterwards and the deletion is checked. What a run
// made is noted (`track`) before it is made, so a run cut short is cleaned up later
// (src/content/takes-job.js sweeps the notes). The words are romanised here (src/media/romanise.js).
// scripts/creator/transcribe.mjs is the same job as a CLI.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ffmpeg } from '../media/ffmpeg.js';
import { listedWord, romaniseToken } from '../media/romanise.js';
import { skeleton, tokenSim } from '../edit/tokens.js';
import { AppError } from '../core/errors.js';
import { assertJobActive } from '../core/job-context.js';
import { cleanupKaggle } from './kaggle-cleanup.js';
import { alignedTimesOf, alignDriverPy, resolveAlignerSource } from './align-hindi.js';
// Re-export so takes-job.js has one import point for all ASR helpers (29 Oct 2026).
export { alignedTimesOf };

export const ASR_SOURCE = 'Whisper large-v3 (Kaggle), romanised automatically';
const PROMPT_MAX = 600;

// Whisper can jump over a stretch of speech (20 Oct 2026: 7.0 s and 6.2 s of his lines, at -12 dB against -63 dB in his
// real pauses, were missing from a take's transcript, so AI Edit would have cut them out of the video). A gap between
// two heard words at least GAP_SECONDS long, in which at least GAP_VOICED of the 50 ms frames are as loud as speech
// (GAP_SPEECH_DB, RMS dBFS; a cough or a knock is too short), is heard again on its own; only words inside it go in.
export const GAP_SECONDS = 1.5;
export const GAP_SPEECH_DB = -32;
export const GAP_VOICED = 0.35;

// The kernel's speech-gap mending, plain Python over numpy (exported with the kernel for the tests): `hear(audio,
// lang, prompt)` → (words, text) is the model's call.
const GAP_CODE = `
SR, GAP, SPEECH_DB, VOICED, PAD, FRAME = 16000, ${GAP_SECONDS}, ${GAP_SPEECH_DB}, ${GAP_VOICED}, 0.2, 800

def voiced(part):
    n = len(part) // FRAME
    if n == 0:
        return 0.0
    frames = part[: n * FRAME].reshape(n, FRAME)
    db = 20 * np.log10(np.sqrt(np.mean(np.square(frames), axis=1)) + 1e-9)
    return float(np.mean(db >= SPEECH_DB))

def fill_gaps(audio, words, lang, prompt, hear):
    end, gaps, at = len(audio) / SR, [], 0.0
    for w in words + [{'s': end, 'e': end}]:
        if w['s'] - at >= GAP:
            gaps.append((at, w['s']))
        at = max(at, w['e'])
    added = []
    for a, b in gaps:
        # Measured inside the gap only: the edges of the words around it are speech in any pause.
        if voiced(audio[int((a + 0.1) * SR):int((b - 0.1) * SR)]) < VOICED:
            continue
        lo, hi = int(max(0.0, a - PAD) * SR), int(min(end, b + PAD) * SR)
        # Nothing inside the gap again (none, or only the words around it) is the same skip: heard once more without
        # the script as its prompt.
        for p in ([prompt, None] if prompt else [None]):
            got, _ = hear(audio[lo:hi], lang, p)
            inside = [dict(w, s=w['s'] + lo / SR, e=w['e'] + lo / SR) for w in got]
            inside = [w for w in inside if w['s'] >= a - 0.02 and w['e'] <= b + 0.02]
            if inside:
                added += inside
                break
    return sorted(words + added, key=lambda w: w['s']), len(added)
`;

// The speech engine (CTranslate2) asks for CUDA 12's cuBLAS by name. Kaggle's machine of 28 Dec 2026 has none ("Library libcublas.so.12 is
// not found"), so every transcription ended with an error. It then comes from NVIDIA's own package, into a folder of its own: what the
// machine has for torch stays as it is. A library loaded before is the one the engine gets.
const CUBLAS_CODE = `
def cublas12():
    try:
        ctypes.CDLL('libcublas.so.12')
        return
    except OSError:
        pass
    own = '/tmp/cublas12'
    subprocess.run([sys.executable, '-m', 'pip', 'install', '-q', '--target', own, 'nvidia-cublas-cu12'], check=True)
    for lib in ('cuda_nvrtc/lib/libnvrtc.so.12', 'cublas/lib/libcublasLt.so.12', 'cublas/lib/libcublas.so.12'):
        ctypes.CDLL(f'{own}/nvidia/{lib}', mode=ctypes.RTLD_GLOBAL)
`;

// faster-whisper reads the audio decoded here (its own decoder clashes with Kaggle's PyAV); no
// previous-text conditioning, which keeps it from looping on Hinglish. Kept within one major version.
// 29 Oct 2026: optional alignerSource ('owner/slug') appends CTC alignment code after the Whisper
// loop; each take's JSON is written by Whisper first so a crash in alignment never loses it.
// `ask` ({ hint, clips: { [name]: [[from, to], ...] } }): the Hindi pass of a take with windows reads the hint before each of them
// (a prompt reaches only the first); a gap heard again and a take without windows (silence) go without it: there it comes back as words.
export const kernelCode = (prompt, alignerSource = null, ask = null) => `
import ctypes, glob, json, os, subprocess, sys
subprocess.run([sys.executable, '-m', 'pip', 'install', '-q', 'faster-whisper>=1.1,<2'], check=True)
from faster_whisper import WhisperModel
import numpy as np
import soundfile as sf
files = sorted(glob.glob('/kaggle/input/**/*.flac', recursive=True))
${CUBLAS_CODE}
cublas12()
model = WhisperModel('large-v3', device='cuda', compute_type='float16')
PROMPT = json.loads(${JSON.stringify(JSON.stringify(prompt))}) or None
ASK = json.loads(${JSON.stringify(JSON.stringify(ask))}) or {'clips': {}}
os.makedirs('/kaggle/working/out', exist_ok=True)

def hear(audio, lang, prompt, clips=None):
    more = {'hotwords': ASK['hint'], 'clip_timestamps': [t for clip in clips for t in clip], 'temperature': [0.0, 0.4]} if clips else {}
    segs, info = model.transcribe(audio, language=lang, word_timestamps=True, vad_filter=False, condition_on_previous_text=False, beam_size=5, initial_prompt=prompt, **more)
    words, text = [], []
    for sg in segs:
        text.append(sg.text)
        for w in (sg.words or []):
            words.append({'w': w.word, 's': w.start, 'e': w.end, 'p': w.probability})
    return words, text
${GAP_CODE}
for f in files:
    name = os.path.splitext(os.path.basename(f))[0]
    audio, sr = sf.read(f, dtype='float32')
    res = {}
    for lang, key in [('hi', 'hindi'), ('en', 'english')]:
        prompt = PROMPT if lang == 'hi' else None
        words, text = hear(audio, lang, prompt, ASK['clips'].get(name) if lang == 'hi' else None)
        filled = 0
        if lang == 'hi':
            words, filled = fill_gaps(audio, words, lang, prompt, hear)
        res[key] = {'text': ' '.join(text), 'words': words, 'filled': filled}
    json.dump(res, open(f'/kaggle/working/out/{name}.json', 'w', encoding='utf-8'), ensure_ascii=False)
    print(name, 'done', len(res['hindi']['words']), 'filled', res['hindi']['filled'], flush=True)
${alignerSource ? alignDriverPy(alignerSource) : ''}`;


/** The way to the engine's library alone, for the tests. */
export const cublasCode = () => CUBLAS_CODE;

/** The speech-gap mending alone, for the tests (it needs numpy as `np`). */
export const gapCode = () => GAP_CODE;

/** The prompt cut to PROMPT_MAX characters, never through the middle of one (an emoji is two code units). */
export const promptOf = (text) => Array.from(String(text ?? '')).slice(0, PROMPT_MAX).join('');

/** The FFmpeg audio filter that silences the parts he left out of a take ([{ from, to }] seconds), or null. */
export function silenceFilter(exclude = []) {
  const ranges = exclude.filter((r) => Number.isFinite(r.from) && Number.isFinite(r.to) && r.to > r.from);
  return ranges.length ? ranges.map((r) => `volume=enable='between(t,${r.from.toFixed(3)},${r.to.toFixed(3)})':volume=0`).join(',') : null;
}

// Transcripts made from soundArgs() are on the take file's clock (the picture's): saved with this tag. Older ones,
// without it, run as many seconds early as the take's sound starts after its picture (0.12–0.15 s on his phone).
export const TRANSCRIPT_CLOCK = 'file';

/**
 * A take's sound as 16 kHz mono: FFmpeg arguments. The sound's own start offset is padded with silence and gaps
 * in its timestamps are filled (the words' times then match the picture's), and the parts he left out are silenced.
 */
export const soundArgs = (input, out, exclude = []) => {
  const quiet = silenceFilter(exclude);
  return ['-y', '-v', 'error', '-i', input, '-vn', '-af', ['aresample=async=1:first_pts=0', ...(quiet ? [quiet] : [])].join(','), '-ac', '1', '-ar', '16000', out];
};

export const DOUBT_BELOW = 0.5; // the recogniser's own certainty of a word, under which it is kept as doubtful
// Sounds no English word is written with in Hindi letters: a word with one of them is Hindi. The last one is the dot
// (\u093C), once it is taken off the borrowed sounds (ज़, फ़): what keeps it is ड़ or ढ़.
const HINDI_ONLY = /[खघछझढणथधभऋषः\u093C]/u;
const BORROWED_DOT = /(?<=[क-जफ])\u093C/g;

/**
 * A word of the Hindi pass in Hindi letters that no list spells, taken from the English pass when a word there was heard
 * at the same moment (half of the longer one's time or more) and sounds the same. Else null. Kept strict: a wrong swap
 * changes what he said.
 */
function englishFor(word, english) {
  const [, pre, core, post] = /^([^\u0900-\u097F]*)([\u0900-\u097F]+?)([^\u0900-\u0963\u0966-\u097F]*)$/u.exec(String(word.w ?? '').trim()) ?? [];
  if (!core || listedWord(core) || HINDI_ONLY.test(core.normalize('NFD').replace(BORROWED_DOT, ''))) return null;
  const said = romaniseToken(core).toLowerCase();
  if (skeleton(said).length < 3) return null;
  const shared = (e) => Math.min(Number(word.e), Number(e.e)) - Math.max(Number(word.s), Number(e.s));
  const longest = (e) => Math.max(Number(word.e) - Number(word.s), Number(e.e) - Number(e.s));
  const found = english.map((e) => ({ e, text: String(e.w ?? '').replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '') }))
    .find(({ e, text }) => /^[A-Za-z]{4,}$/.test(text) && shared(e) > 0 && shared(e) >= longest(e) / 2 && tokenSim(said, text.toLowerCase()) >= 0.85);
  return found ? `${pre}${found.text}${post.replace(/[।॥]/g, '')}` : null;
}

/**
 * The Hindi pass's words romanised, in order, as transcript words ({ text, start, end }); empty and
 * punctuation-only pieces are left out, a word that starts before the last one kept is dropped, and
 * a word whose end comes before its start is mended.
 */
export function romanisedWords(result) {
  const r3 = (x) => Math.round(x * 1000) / 1000;
  const english = result?.english?.words ?? [];
  return (result?.hindi?.words ?? [])
    .map((w) => ({
      text: (englishFor(w, english) ?? romaniseToken(String(w.w ?? '').trim())).replace(/[<>]/g, '').slice(0, 40), start: Number(w.s), end: Number(w.e),
      ...(typeof w.p === 'number' && w.p < DOUBT_BELOW ? { doubt: true } : {}),
    }))
    .filter((w) => /[\p{L}\p{N}]/u.test(w.text) && Number.isFinite(w.start) && Number.isFinite(w.end))
    .map((w) => ({ ...w, start: Math.max(0, r3(w.start)), end: Math.max(Math.max(0, r3(w.start)), r3(w.end)) }))
    .reduce((kept, w) => (kept.length && w.start < kept.at(-1).start ? kept : [...kept, w]), []);
}

/**
 * Transcribe `files` ([{ name: a safe file name, path, exclude?, clips? }]) on Kaggle: with the script as `prompt`, or with a
 * `hint` for the files that have `clips` (hearingWindows() of src/media/asr-recipe.js). `kaggle`: a client
 * (src/cloud/kaggle.js); `heartbeat` is called while waiting (the job's lease); `track(note)` is
 * called before anything is made on Kaggle and `untrack(note)` once it is confirmed deleted. Returns
 * { results: { [name]: { hindi, english } }, failed: { [name]: error }, cleanup } — the receipt of the deletion.
 * A file whose sound cannot be read is left out and named in `failed`; the others go on.
 */
// 29 Oct 2026: alignerSource — optional 'owner/slug' or bare 'slug' (resolved to owner/slug) of the
// notebook whose output holds the Hindi aligner model weights. Empty/null = alignment skipped.
export async function transcribeOnKaggle({ kaggle, files, prompt = '', hint = null, alignerSource = null, log = () => {}, heartbeat = () => {}, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), pollMs = 10_000, maxPolls = 180, track = () => {}, untrack = () => {} }) {
  if (!files.length) return { results: {}, cleanup: null };
  if (files.some((f) => !/^[\w-]{1,80}$/.test(f.name))) throw new AppError('invalid', 'A take name for the transcript is not safe');
  const owner = await kaggle.whoami();
  const stamp = Date.now().toString(36);
  const dataset = { slug: `asm-asr-${stamp}`, created: false, ready: false };
  const notebook = { slug: `asm-asr-run-${stamp}`, created: false, seen: false };
  const note = { owner, dataset: dataset.slug, notebook: notebook.slug, at: new Date().toISOString() };
  track(note);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-asr-'));
  const results = {};
  const failed = {};
  let cleanup = null;
  try {
    const tokens = [];
    for (const f of files) {
      const flac = path.join(work, `${f.name}.flac`);
      try {
        await ffmpeg(soundArgs(f.path, flac, f.exclude), { timeoutMs: 10 * 60_000 });
      } catch (err) {
        assertJobActive();
        failed[f.name] = err;
        if (Object.keys(failed).length === files.length) throw err; // nothing to hear
        continue;
      }
      tokens.push(await kaggle.uploadFile(flac, `${f.name}.flac`));
      heartbeat();
    }
    // From here it may exist on Kaggle even if the call below times out: the cleanup tries it either
    // way. Only a refusal (not a dropped connection) means Kaggle made nothing.
    dataset.created = true;
    await kaggle.createDataset({ owner, slug: dataset.slug, title: `asm asr ${stamp}`, fileTokens: tokens }).catch((err) => {
      if (!err?.retryable) dataset.created = false;
      throw err;
    });
    log(`the takes' sound is up as a private Kaggle dataset (${tokens.length} file${tokens.length > 1 ? 's' : ''})`);
    // Kaggle answers 403 while a new dataset is still being created.
    for (let i = 0; i < 60 && !dataset.ready; i += 1) {
      await sleep(pollMs);
      heartbeat();
      try {
        const st = await kaggle.datasetStatus({ owner, slug: dataset.slug });
        if (st === 'FAILED' || st === 'DELETED') throw new AppError('kaggle_failed', `Kaggle could not process the sound (${st})`);
        dataset.ready = st === 'READY';
      } catch (err) {
        if (err.code !== 'kaggle_auth') throw err;
      }
    }
    if (!dataset.ready) throw new AppError('kaggle_failed', 'The Kaggle dataset never became ready');
    // Resolve alignerSource to 'owner/slug' for the kernel source attachment.
    // A bare slug is prefixed with this run's owner; a missing notebook shows no COMMIT.txt
    // and the kernel skips alignment gracefully — never a transcription failure.
    const resolvedAligner = alignerSource ? resolveAlignerSource(alignerSource, owner) : null;
    const ask = hint ? { hint, clips: Object.fromEntries(files.filter((f) => f.clips?.length).map((f) => [f.name, f.clips])) } : null;
    notebook.created = true;
    await kaggle.saveKernel({ owner, slug: notebook.slug, title: `asm asr run ${stamp}`, code: kernelCode(promptOf(prompt), resolvedAligner, ask), datasets: [`${owner}/${dataset.slug}`], ...(resolvedAligner ? { kernelSources: [resolvedAligner] } : {}), machineShape: 'NvidiaTeslaT4', timeoutSeconds: 3600 }).catch((err) => {
      if (!err?.retryable) notebook.created = false;
      throw err;
    });
    log('transcribing on a Kaggle T4 (a few minutes)');
    let status = null;
    for (let i = 0; i < maxPolls; i += 1) {
      await sleep(pollMs);
      heartbeat();
      try {
        ({ status } = await kaggle.kernelStatus({ owner, slug: notebook.slug }));
        notebook.seen = true;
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
    cleanup = await cleanupKaggle({ kaggle, owner, dataset, notebook, young: { dataset: !dataset.ready, notebook: !notebook.seen } });
    if (cleanup.allVerified) untrack(note);
    log(cleanup.allVerified ? 'Kaggle dataset and notebook deleted (checked)' : `Kaggle cleanup not confirmed yet (checked again later): ${cleanup.pending.join(' | ')}`, null, cleanup.allVerified ? 'info' : 'warn');
    fs.rmSync(work, { recursive: true, force: true });
  }
  return { results, failed, cleanup };
}
