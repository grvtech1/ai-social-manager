// Speech to text for his recordings through Deepgram Nova-3 (cloud, "multi" = Hindi-English code-switching): word
// times for scenes and captions. Hindi words come back in Devanagari and are romanised into Hinglish so they line up
// with his script; English words (ChatGPT, setting, example) stay as said. Every request opts out of Deepgram's model
// training (mip_opt_out=true). Measured on his own takes (14 Oct): 2.7–6.3% word errors in 1–10 s, where the on-PC
// Whisper-base could not run at all with the laptop's memory in use.
import fs from 'node:fs';
import { ffmpeg } from './ffmpeg.js';
import { romaniseToken } from './romanise.js';
import { IntegrationError, MissingRequirementError } from '../core/errors.js';

export const DEEPGRAM_ENGINE = 'Deepgram Nova-3 (multi)';
const ENDPOINT = 'https://api.deepgram.com/v1/listen';
const MAX_KEYTERMS = 20;
const COMMON = new Set(['main', 'aap', 'tum', 'ye', 'hai', 'kya', 'ek', 'aur', 'bas', 'ab', 'setting', 'example']);

/**
 * Words worth boosting, from his script: names and English terms Deepgram could mishear ("ChatGPT", "BCom",
 * "Custom Instructions", "GPT-6"). Runs of capitalised words stay together; sentence-initial words are skipped.
 */
export function keytermsFrom(scenes, max = MAX_KEYTERMS) {
  const terms = [];
  const add = (t) => {
    const term = t.replace(/[^\p{L}\p{N}\s.+-]/gu, '').trim();
    if (term.length >= 2 && term.length <= 40 && !COMMON.has(term.toLowerCase()) && !terms.some((x) => x.toLowerCase() === term.toLowerCase())) terms.push(term);
  };
  for (const s of scenes ?? []) {
    const words = String(s.narration ?? '').split(/\s+/).filter(Boolean);
    let run = [];
    words.forEach((w, i) => {
      const clean = w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
      const sentenceStart = i === 0 || /[.!?…]["'’)\]]*$/.test(words[i - 1]);
      const special = /\d/.test(clean) || /[a-z][A-Z]|^[A-Z]{2,}/.test(clean) || (!sentenceStart && /^[A-Z]/.test(clean));
      if (special && clean) run.push(clean);
      if ((!special || /[,.!?;:]$/.test(w)) && run.length) {
        add(run.join(' '));
        run = [];
      }
    });
    if (run.length) add(run.join(' '));
  }
  return terms.slice(0, max);
}

/**
 * Transcribe a recording: { text, words: [{ text, start, end, confidence }], ms, engine }. Words are romanised.
 * Throws MissingRequirementError without a key, IntegrationError when Deepgram cannot answer (the caller falls back).
 */
export async function transcribeDeepgram(audioFile, { apiKey, keyterms = [], fetchImpl = fetch, timeoutMs = 120_000 } = {}) {
  if (!apiKey) throw new MissingRequirementError('The Deepgram API key is not set', 'Setup → Secrets: add your Deepgram key (free credit, no card).');
  const small = `${audioFile}.dg16k.wav`;
  // 16 kHz mono keeps the upload small (about 2 MB a minute) without losing what speech recognition needs.
  await ffmpeg(['-y', '-protocol_whitelist', 'file', '-i', audioFile, '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', small], { timeoutMs: 120_000 });
  try {
    const q = new URLSearchParams({ model: 'nova-3', language: 'multi', smart_format: 'true', punctuate: 'true', mip_opt_out: 'true' });
    for (const t of keyterms.slice(0, MAX_KEYTERMS)) q.append('keyterm', t);
    const t0 = Date.now();
    let res;
    try {
      res = await fetchImpl(`${ENDPOINT}?${q}`, {
        method: 'POST', headers: { Authorization: `Token ${apiKey}`, 'Content-Type': 'audio/wav' }, body: fs.readFileSync(small), signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new IntegrationError(`Deepgram could not be reached (${String(err.message ?? err).slice(0, 120)})`, { retryable: true });
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new IntegrationError(`Deepgram answered ${res.status}${res.status === 401 ? ' (the key was refused)' : ''}: ${detail.replace(/\s+/g, ' ').slice(0, 160)}`, { status: res.status, retryable: res.status >= 500 || res.status === 429 });
    }
    const body = await res.json();
    const alt = body?.results?.channels?.[0]?.alternatives?.[0];
    if (!alt || !Array.isArray(alt.words)) throw new IntegrationError('Deepgram returned no words');
    const words = alt.words
      .filter((w) => Number.isFinite(w.start) && Number.isFinite(w.end))
      .map((w) => ({ text: romaniseToken(w.punctuated_word ?? w.word), start: w.start, end: w.end, confidence: w.confidence ?? null }));
    return { text: words.map((w) => w.text).join(' '), words, ms: Date.now() - t0, engine: DEEPGRAM_ENGINE };
  } finally {
    fs.rmSync(small, { force: true });
  }
}
