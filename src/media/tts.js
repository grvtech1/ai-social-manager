// Narration: local Windows SAPI voice (free, offline), Piper (local neural, optional),
// OpenAI or ElevenLabs (paid, budget-gated), or the creator's uploaded recording.
import { spawn } from 'node:child_process';
import { localTools } from '../core/local-tools.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { paths } from '../config.js';
import { runPowerShell, psQuote } from '../core/powershell.js';
import { ffmpeg, runBinary } from './ffmpeg.js';
import { loadPricing, assertBudget, recordCost } from '../core/costs.js';
import { getOps } from '../core/settings.js';
import { conflict, IntegrationError, MissingRequirementError } from '../core/errors.js';
import { jobSignal } from '../core/job-context.js';
import { voiceFor } from './voice-engines.js';

// A paid voice request may take a while for a long scene, never forever: its own deadline (headers and body), and the
// job's cancel, so a stalled answer never holds the one worker.
const TTS_REQUEST_MS = 3 * 60_000;
export function ttsRequestSignal(ms = TTS_REQUEST_MS) {
  const own = AbortSignal.timeout(ms);
  const job = jobSignal();
  return job ? AbortSignal.any([own, job]) : own;
}

const here = path.dirname(fileURLToPath(import.meta.url));

export function speechText(narration) {
  return String(narration)
    .replace(/≈\s*/g, 'about ')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\s*[—–]\s*/g, ', ')
    .replace(/\[([^\]]+)\]/g, '$1')
    .replace(/\bAI\b/g, 'A.I.')
    .replace(/[\u{1F300}-\u{1FAFF}]/gu, '')
    .trim();
}

/**
 * Convert an ElevenLabs character-level alignment into word-level times.
 * alignment: { characters[], character_start_times_seconds[], character_end_times_seconds[] }
 * Returns [{ text, start, end }] where start/end are in seconds from the start of the scene file.
 * Words are split on whitespace; a word's start = its first character's start_time,
 * end = its last character's end_time.
 */
export function alignmentToWords(alignment) {
  const { characters, character_start_times_seconds, character_end_times_seconds } = alignment;
  const words = [];
  let wordText = '';
  let wordStart = 0;
  for (let i = 0; i < characters.length; i += 1) {
    const ch = characters[i];
    if (/\s/.test(ch)) {
      if (wordText) {
        words.push({ text: wordText, start: wordStart, end: character_end_times_seconds[i - 1] });
        wordText = '';
      }
    } else {
      if (!wordText) wordStart = character_start_times_seconds[i];
      wordText += ch;
    }
  }
  if (wordText) {
    words.push({ text: wordText, start: wordStart, end: character_end_times_seconds[characters.length - 1] });
  }
  return words;
}

/** Convert any audio file to 48 kHz mono PCM so every scene concatenates cleanly. */
export async function normaliseWav(input, output) {
  // A phone recording's sound can have gaps in its timestamps: they are filled with silence, so
  // the sound stays in step with the picture (it would otherwise run ahead after each gap).
  await ffmpeg(['-i', input, '-af', 'aresample=async=1', '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', output], { timeoutMs: 120_000 });
}

export async function listSapiVoices() {
  if (process.platform !== 'win32') return [];
  const out = await runPowerShell(
    'Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; ($s.GetInstalledVoices() | Where-Object { $_.Enabled } | ForEach-Object { $_.VoiceInfo.Name + "|" + $_.VoiceInfo.Culture }) -join "`n"',
    { timeoutMs: 20000 }
  );
  return out.split(/\r?\n/).filter(Boolean).map((l) => {
    const [name, culture] = l.split('|');
    return { name, culture };
  });
}

async function sapi(jobs, voice) {
  if (process.platform !== 'win32') throw new MissingRequirementError('The Windows voice is only available on Windows', 'Choose Piper, a paid voice, or upload narration.');
  const payload = Buffer.from(JSON.stringify(jobs.map((j) => ({ text: j.text, out: j.raw }))), 'utf8').toString('base64');
  const script = [
    'Add-Type -AssemblyName System.Speech',
    '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
    `try { $s.SelectVoice(${psQuote(voice.sapiVoice)}) } catch { }`,
    `$s.Rate = ${Number(voice.rate) | 0}`,
    `$jobs = ConvertFrom-Json ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${payload}')))`,
    'foreach ($j in $jobs) { $s.SetOutputToWaveFile($j.out); $s.Speak($j.text) }',
    '$s.SetOutputToNull(); $s.Dispose(); [Console]::Out.Write("ok")',
  ].join('\n');
  await runPowerShell(script, { timeoutMs: 5 * 60_000 });
}

export const KOKORO_VOICES = Object.freeze([
  { id: 'af_heart', label: 'Heart — US English, female (highest-rated)' },
  { id: 'af_bella', label: 'Bella — US English, female' },
  { id: 'af_nicole', label: 'Nicole — US English, female, soft' },
  { id: 'af_sarah', label: 'Sarah — US English, female' },
  { id: 'am_michael', label: 'Michael — US English, male' },
  { id: 'am_fenrir', label: 'Fenrir — US English, male' },
  { id: 'am_puck', label: 'Puck — US English, male, lively' },
  { id: 'bf_emma', label: 'Emma — UK English, female' },
  { id: 'bm_george', label: 'George — UK English, male' },
  { id: 'bm_fable', label: 'Fable — UK English, male' },
]);

/** Kokoro-82M runs in a child process (model memory is released after each render). */
export function runKokoro({ jobs, voice, speed, listVoices = false, timeoutMs = 20 * 60_000 }) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(here, 'kokoro-worker.mjs')], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const events = [];
    let buf = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new IntegrationError('Kokoro voice timed out', { retryable: true }));
    }, timeoutMs);
    child.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line.startsWith('{')) {
          try {
            events.push(JSON.parse(line));
          } catch {
            // ignore partial/non-JSON output from libraries
          }
        }
      }
    });
    child.stderr.on('data', (d) => {
      stderr = (stderr + d).slice(-4000);
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(new IntegrationError(`Kokoro could not start: ${e.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      const err = events.find((e) => e.event === 'error');
      if (code !== 0 || err) {
        const hint = /fetch|network|ENOTFOUND|getaddrinfo/i.test(err?.message ?? stderr) ? 'The voice model (~325 MB) downloads on first use — check the internet connection, or run scripts\\setup.ps1.' : 'Choose another voice in Setup → Production & voice.';
        reject(new IntegrationError(`Kokoro voice failed: ${(err?.message ?? stderr).slice(0, 300)}`, { hint }));
      } else resolve(events);
    });
    child.stdin.end(JSON.stringify({ cacheDir: paths.models, dtype: 'fp32', voice, speed, listVoices, jobs: jobs ?? [] }));
  });
}

export const KOKORO_MODEL_FILE = path.join(paths.models, 'onnx-community', 'Kokoro-82M-v1.0-ONNX', 'onnx', 'model.onnx');
export const kokoroModelReady = () => fs.existsSync(KOKORO_MODEL_FILE);

const PREVIEW_TEXT ='Stop scrolling. Here is one A.I. trick that saves you an hour every week, and it takes thirty seconds to set up.';

/** Short sample of a Kokoro voice for Setup; cached per voice and speed. */
export async function previewKokoro({ voice, speed }) {
  if (!KOKORO_VOICES.some((v) => v.id === voice)) throw new MissingRequirementError(`Unknown Kokoro voice "${voice}"`);
  const s = Math.min(1.4, Math.max(0.7, Number(speed) || 1));
  const dir = path.join(paths.media, 'previews');
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, `kokoro_${voice}_${Math.round(s * 100)}.wav`);
  if (!fs.existsSync(out)) await runKokoro({ jobs: [{ text: PREVIEW_TEXT, out }], voice, speed: s, timeoutMs: 5 * 60_000 });
  return out;
}

async function kokoro(jobs, voice) {
  if (!KOKORO_VOICES.some((v) => v.id === voice.kokoroVoice)) throw new MissingRequirementError(`Unknown Kokoro voice "${voice.kokoroVoice}"`, 'Pick a voice in Setup → Production & voice.');
  // Tests (and offline set-ups) never pull the ~325 MB model in the middle of a render.
  if (process.env.ASM_NO_MODEL_DOWNLOADS === '1' && !kokoroModelReady()) throw new MissingRequirementError('The Kokoro voice model is not downloaded', 'Setup → Production & voice → preview a Kokoro voice once (downloads the model), or record your own voice.');
  await runKokoro({ jobs: jobs.map((j) => ({ text: j.text, out: j.raw })), voice: voice.kokoroVoice, speed: voice.kokoroSpeed });
}

async function piper(jobs, voice) {
  // The program and model are named on this PC (data/local-tools.json), never over HTTP.
  const { piperExe, piperModel } = localTools();
  if (!piperExe || !fs.existsSync(piperExe) || !piperModel || !fs.existsSync(piperModel)) {
    throw new MissingRequirementError('Piper is not set up', 'Name piper.exe and a voice model (.onnx) in data\\local-tools.json on this PC, e.g. {"piperExe": "C:\\\\piper\\\\piper.exe", "piperModel": "C:\\\\piper\\\\voice.onnx"}. Check the voice model licence before publishing.');
  }
  for (const j of jobs) {
    await runBinary(piperExe, ['--model', piperModel, '--output_file', j.raw], { input: j.text, timeoutMs: 120_000 });
  }
}

// Exported for direct use in tests; the optional _pricing parameter allows injecting a pricing
// stub so tests are not blocked by config/pricing.json having null rates.
// Returns { costUsd, words? } — words is { [sceneId]: [{ text, start, end }] } for ElevenLabs
// (character alignment converted to word times); undefined for OpenAI and other providers.
export async function paidTts({ provider, jobs, voice, db, secrets, settings, jobId, contentId, _pricing = null }) {
  const pricing = _pricing ?? loadPricing();
  const chars = jobs.reduce((n, j) => n + j.text.length, 0);
  const rate = provider === 'openai' ? pricing.openai_tts.perMillionChars : pricing.elevenlabs.perThousandChars;
  if (rate === null || rate === undefined) {
    throw new MissingRequirementError(`No price is set for ${provider} voice`, 'Enter the per-character price in config/pricing.json so the spending limit can be enforced.');
  }
  const estimate = provider === 'openai' ? (chars / 1e6) * rate : (chars / 1000) * rate;
  assertBudget(db, settings, getOps(db), estimate, `${provider} narration`);
  const key = await secrets.get(provider === 'openai' ? 'openai_api_key' : 'elevenlabs_api_key');
  if (!key) throw new MissingRequirementError(`The ${provider} API key is not set`, 'Add it in Setup → Secrets.');
  const model = provider === 'openai' ? voice.openaiModel : voice.elevenlabsModel;
  const jobWords = {};
  for (const j of jobs) {
    let res;
    if (provider === 'openai') {
      res = await fetch('https://api.openai.com/v1/audio/speech', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: voice.openaiModel, voice: voice.openaiVoice, input: j.text, response_format: 'wav' }),
        signal: ttsRequestSignal(),
      });
    } else {
      // ElevenLabs: use /with-timestamps so the character alignment can be turned into word times
      // for card reveals and captions (contract 2, Wave H).
      if (!voice.elevenlabsVoiceId) throw new MissingRequirementError('No ElevenLabs voice ID is set', 'Set it in Setup → Voice.');
      res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice.elevenlabsVoiceId)}/with-timestamps`, {
        method: 'POST',
        headers: { 'xi-api-key': key, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ text: j.text, model_id: voice.elevenlabsModel }),
        signal: ttsRequestSignal(),
      });
    }
    if (res.status === 401 || res.status === 403) throw new MissingRequirementError(`${provider} rejected the API key`, 'Update it in Setup → Secrets.');
    if (!res.ok) throw new IntegrationError(`${provider} voice returned HTTP ${res.status}`, { retryable: res.status === 429 || res.status >= 500 });
    if (provider === 'elevenlabs') {
      // Response is JSON: { audio_base64, alignment: { characters, character_start_times_seconds, character_end_times_seconds } }
      const data = await res.json();
      fs.writeFileSync(j.raw, Buffer.from(data.audio_base64, 'base64'));
      if (data.alignment?.characters?.length) {
        jobWords[j.sceneId] = alignmentToWords(data.alignment);
      }
    } else {
      fs.writeFileSync(j.raw, Buffer.from(await res.arrayBuffer()));
    }
    // Record this scene's cost immediately — if a later scene fails, what was already billed is preserved.
    const sceneChars = j.text.length;
    const sceneEst = provider === 'openai' ? (sceneChars / 1e6) * rate : (sceneChars / 1000) * rate;
    recordCost(db, settings, { provider, operation: 'narration', model, units: { chars: sceneChars }, estimatedUsd: sceneEst, actualUsd: sceneEst, jobId, contentId });
  }
  const words = Object.keys(jobWords).length > 0 ? jobWords : undefined;
  return { costUsd: estimate, ...(words ? { words } : {}) };
}

/**
 * Synthesise one WAV per scene. Returns { files, provider, voiceLabel, costUsd, words? }.
 * files: [{ sceneId, file }] (48 kHz mono WAV). words: { [sceneId]: [{ text, start, end }] }
 * is present only for ElevenLabs (character alignment → word times, times from start of scene file).
 * pkg is optional: when present, voiceFor(settings, pkg) is used so a video's own engine wins.
 * For uploaded narration the caller splits one file by text proportion instead.
 */
// [slice1-range] Cloud/paid providers that must NEVER re-synthesise narration for a range render.
const CLOUD_TTS_PROVIDERS = new Set(['elevenlabs', 'openai', 'indicf5', 'voxcpm2']); // [slice1-range]

export async function synthesiseScenes({ scenes, dir, settings, db, secrets, jobId, contentId, pkg = null, isRange = false }) {
  const voice = voiceFor(settings, pkg);
  // [slice1-range] Hard guard: belt-and-suspenders — a range preview must never re-synthesise
  // via a paid/cloud provider.  ElevenLabs/OpenAI are normally bypassed by the usesUpload path
  // in buildAudio (narrationAsset exists); IndicF5 always reaches here.  This guard catches any
  // code path that somehow slips past assertNarrationTextUnchanged in editor-range-preview.js.
  if (isRange && CLOUD_TTS_PROVIDERS.has(voice.provider)) { // [slice1-range]
    throw conflict(
      'A full render is needed to generate new voice — range preview does not run paid/Kaggle TTS.',
      'Apply your draft first and run a full render, then use range preview.',
    ); // [slice1-range]
  }
  // indicf5 / voxcpm2: both use the same Kaggle voice-run path (voice_narration asset stored by
  // voice-runs.js importRun). Delegate to tts-indicf5.js and preserve the real engine name in
  // the result so the render record and QC panel show the correct provider.
  if (voice.provider === 'indicf5' || voice.provider === 'voxcpm2') {
    const { synthesiseIndicF5 } = await import('./tts-indicf5.js');
    try {
      const result = await synthesiseIndicF5({ scenes, dir, db, contentId, narrationAssetId: pkg?.voice?.narrationAssetId });
      return voice.provider === 'voxcpm2' ? { ...result, provider: 'voxcpm2' } : result;
    } catch (err) {
      if (voice.provider === 'voxcpm2') {
        // Replace internal "IndicF5" name with "VoxCPM2" so user-facing errors name the right engine.
        const fixed = String(err.message ?? '').replace(/IndicF5/g, 'VoxCPM2');
        const wrapped = Object.assign(Object.create(Object.getPrototypeOf(err)), err, { message: fixed });
        // stack is non-enumerable so Object.assign does not copy it; define it explicitly.
        if (err.stack != null) {
          Object.defineProperty(wrapped, 'stack', {
            configurable: true, writable: true,
            value: String(err.stack).replace(/IndicF5/g, 'VoxCPM2'),
          });
        }
        throw wrapped;
      }
      throw err;
    }
  }
  const jobs = scenes.map((s, i) => ({ sceneId: s.id, text: speechText(s.narration), raw: path.join(dir, `raw_${i}.${voice.provider === 'elevenlabs' ? 'mp3' : 'wav'}`), file: path.join(dir, `voice_${i}.wav`) }));
  let costUsd = 0;
  let ttsWords;
  if (voice.provider === 'kokoro') await kokoro(jobs, voice);
  else if (voice.provider === 'sapi') await sapi(jobs, voice);
  else if (voice.provider === 'piper') await piper(jobs, voice);
  else if (voice.provider === 'openai' || voice.provider === 'elevenlabs') {
    const result = await paidTts({ provider: voice.provider, jobs, voice, db, secrets, settings, jobId, contentId });
    costUsd = result.costUsd;
    ttsWords = result.words;
  }
  else throw new MissingRequirementError(`No handler for voice provider "${voice.provider}"`, null);
  for (const j of jobs) {
    if (!fs.existsSync(j.raw) || fs.statSync(j.raw).size < 1000) throw new IntegrationError(`The voice engine produced no audio for scene ${j.sceneId}`);
    await normaliseWav(j.raw, j.file);
    fs.rmSync(j.raw, { force: true });
  }
  const voiceLabel = voice.provider === 'kokoro' ? `Kokoro: ${voice.kokoroVoice}` : voice.provider === 'sapi' ? `Windows voice: ${voice.sapiVoice}` : voice.provider === 'piper' ? `Piper: ${path.basename(localTools().piperModel)}` : voice.provider === 'openai' ? `OpenAI: ${voice.openaiVoice}` : `ElevenLabs: ${voice.elevenlabsVoiceId}`;
  return { files: jobs.map((j) => ({ sceneId: j.sceneId, file: j.file })), provider: voice.provider, voiceLabel, costUsd, ...(ttsWords ? { words: ttsWords } : {}) };
}
