// ZONOS3-Mini (Apache-2.0): his cloned voice, made on this laptop's CPU. Nothing is uploaded: his voice clip, the script and the sound
// stay on this PC. The program and model are named in data/local-tools.json (zonosDir), never over HTTP; his clip is the one the Series
// voice already uses (risoVoiceRefDir/ref_plus.wav). About 3 seconds of work for each second of speech.
import fs from 'node:fs';
import path from 'node:path';
import { IntegrationError } from '../core/errors.js';
import { runBinary } from '../media/ffmpeg.js';
import { normaliseWav } from '../media/tts.js';
import { transcribeWords } from '../media/asr.js';
import { pcmWav, pcmWavHeader } from '../content/voice-candidates.js';
import { countSyllables } from '../content/voice-pick.js';
import { skelMatchRatio } from './skeleton.js';
import { zonosTools } from './zonos-tools.js';

export { zonosTools };

const RATE = 48000;
const FRAME = RATE / 100; // 10 ms
const LEAD = 0.12; // the same quiet start and gaps as the Kaggle voices
const GAP_SAME = 0.25;
const GAP_CROSS = 0.45;
const EDGE = 0.06; // quiet kept before and after a line, so no sound is cut
const MIN_PAUSE = 0.12;
const SPEECH_RMS = 10 ** (-24 / 20);
const MAX_PEAK = 0.89;
const SEEDS = [3, 7];
const GOOD_MATCH = 0.8; // heard this well: no second take
const LINE_MS = 5 * 60_000;

/** What is spoken: the Hindi words, with the script's own commas, full stops and question marks. */
export function spokenText(tokens) {
  return tokens.map(({ dev, rom }) => {
    if (/[,.?!।]$/.test(dev)) return dev;
    const mark = /[,.?!]$/.exec(rom)?.[0] ?? '';
    return dev + (mark === '.' ? '।' : mark);
  }).join(' ');
}

/** Where someone speaks: [[start, end]] in seconds; [] when nobody does. */
export function speechRuns(pcm) {
  const db = [];
  for (let at = 0; at + FRAME * 2 <= pcm.length; at += FRAME * 2) {
    let sum = 0;
    for (let i = 0; i < FRAME; i += 1) sum += (pcm.readInt16LE(at + i * 2) / 32768) ** 2;
    db.push(10 * Math.log10(sum / FRAME + 1e-12));
  }
  const loudest = db.reduce((a, b) => Math.max(a, b), -120);
  if (loudest < -50) return [];
  const runs = [];
  db.forEach((v, i) => {
    if (v <= loudest - 32) return;
    const last = runs.at(-1);
    if (last && (i - last[1]) / 100 < MIN_PAUSE) last[1] = i + 1;
    else runs.push([i, i + 1]);
  });
  return runs.map(([a, b]) => [a / 100, b / 100]);
}

const weigh = (t) => countSyllables(t.dev) + 0.6;
const sum = (list) => list.reduce((a, b) => a + b, 0);
const round = (n) => Math.round(n * 1000) / 1000;

/** Caption times: the words are shared over the speech by length, and a word never runs across a pause (the Kaggle voices' own method). */
export function wordTimes(tokens, runs) {
  const groups = splitOverRuns(tokens.map(weigh), runs.map(([a, b]) => b - a));
  if (!groups) return wordTimes(tokens, [[runs[0][0], runs.at(-1)[1]]]);
  return groups.flatMap(([from, to], g) => {
    const [a, b] = runs[g];
    const part = tokens.slice(from, to);
    const total = sum(part.map(weigh));
    let done = 0;
    return part.map((t) => {
      const start = a + ((b - a) * done) / total;
      done += weigh(t);
      return { text: t.rom, start: round(start), end: round(a + ((b - a) * done) / total) };
    });
  });
}

/** [[from, to]] per run so each run's share of the words is closest to its share of the time; null when there are fewer words than runs. */
function splitOverRuns(weights, lengths) {
  const [n, m] = [weights.length, lengths.length];
  if (n < m) return null;
  const [allW, allL] = [sum(weights), sum(lengths)];
  const share = weights.reduce((acc, w) => [...acc, acc.at(-1) + w / allW], [0]);
  let rows = new Map([[0, { cost: 0, cuts: [] }]]);
  for (let j = 0; j < m; j += 1) {
    const next = new Map();
    for (const [k, { cost, cuts }] of rows) {
      for (let i = k + 1; i <= n - (m - 1 - j); i += 1) {
        const c = cost + (share[i] - share[k] - lengths[j] / allL) ** 2;
        if (c < (next.get(i)?.cost ?? Infinity)) next.set(i, { cost: c, cuts: [...cuts, [k, i]] });
      }
    }
    rows = next;
  }
  return rows.get(n).cuts;
}

/** The line at the app's speech level, with its quiet ends cut. Its speed and pitch are never changed. */
function trimmed(pcm, runs) {
  const from = Math.max(0, Math.round((runs[0][0] - EDGE) * RATE));
  const to = Math.min(pcm.length / 2, Math.round((runs.at(-1)[1] + EDGE) * RATE));
  let energy = 0; let count = 0; let peak = 1e-6;
  for (const [a, b] of runs) for (let i = Math.round(a * RATE); i < Math.min(pcm.length / 2, Math.round(b * RATE)); i += 1) { energy += (pcm.readInt16LE(i * 2) / 32768) ** 2; count += 1; }
  for (let i = from; i < to; i += 1) peak = Math.max(peak, Math.abs(pcm.readInt16LE(i * 2) / 32768));
  const gain = Math.min(SPEECH_RMS / Math.max(Math.sqrt(energy / Math.max(1, count)), 1e-6), MAX_PEAK / peak);
  const out = Buffer.alloc((to - from) * 2);
  for (let i = from; i < to; i += 1) out.writeInt16LE(Math.round(pcm.readInt16LE(i * 2) * gain), (i - from) * 2);
  return { pcm: out, runs: runs.map(([a, b]) => [Math.max(0, a - from / RATE), Math.min((to - from) / RATE, b - from / RATE)]) };
}

/** One spoken line: { seed, match, pcm, runs }. A line that is not heard well is made once more, and the better one is kept. */
async function makeLine({ unit, dir, tools, run, toWav, hear }) {
  const text = spokenText(unit.tokens);
  let best = null;
  for (const seed of SEEDS) {
    const raw = path.join(dir, `${unit.id}_${seed}.raw.wav`);
    const file = path.join(dir, `${unit.id}_${seed}.wav`);
    try {
      await run(tools.exe, ['-m', tools.model, '-mm', tools.mmproj, '-p', text, '--tts-lang', 'hi', '--tts-speaker-file', tools.ref, '-s', String(seed), '-t', '4', '-o', raw], { timeoutMs: LINE_MS });
      await toWav(raw, file);
      const { pcm } = pcmWav(fs.readFileSync(file), { maxBytes: 60 * 1024 ** 2 });
      const runs = speechRuns(pcm);
      if (!runs.length) continue;
      // Hearing only chooses between takes: without it the first take is used.
      const heard = hear ? await hear(file, { language: 'hi' }).catch(() => null) : null;
      const match = heard ? skelMatchRatio(heard.text, text) : 1;
      if (!best || match > best.match) best = { seed, match, ...trimmed(pcm, runs) };
      if (match >= GOOD_MATCH) break;
    } finally {
      fs.rmSync(raw, { force: true });
      fs.rmSync(file, { force: true });
    }
  }
  if (!best) throw new IntegrationError(`ZONOS made no speech for "${unit.text.slice(0, 60)}"`);
  return best;
}

/**
 * The whole narration from the run's units ({ id, sceneId, text, tokens: [{ dev, rom }] }).
 * Returns { voPath, timeline: { scenes, words }, report }, or null when `stopped()` says the run was cancelled.
 */
export async function makeZonosNarration({ units, dir, tools = zonosTools(), run = runBinary, toWav = normaliseWav, hear = transcribeWords, stopped = () => false, log = () => {} }) {
  if (tools.missing.length) throw new IntegrationError(tools.missing.join('; '));
  fs.mkdirSync(dir, { recursive: true });
  const pieces = [Buffer.alloc(Math.round(LEAD * RATE) * 2)];
  const scenes = [];
  const words = {};
  const report = [];
  let samples = Math.round(LEAD * RATE);
  for (const [i, unit] of units.entries()) {
    if (stopped()) return null;
    const line = await makeLine({ unit, dir, tools, run, toWav, hear });
    const same = units[i - 1]?.sceneId === unit.sceneId;
    const gap = i ? Math.round((same ? GAP_SAME : GAP_CROSS) * RATE) : 0;
    const start = (samples + gap) / RATE;
    const end = start + line.pcm.length / 2 / RATE;
    pieces.push(Buffer.alloc(gap * 2), line.pcm);
    samples += gap + line.pcm.length / 2;
    if (same) scenes[scenes.length - 1] = { ...scenes.at(-1), end: round(end) };
    else scenes.push({ id: unit.sceneId, start: round(start), end: round(end) });
    words[unit.sceneId] = [...(words[unit.sceneId] ?? []), ...wordTimes(unit.tokens, line.runs).map((w) => ({ ...w, start: round(w.start + start), end: round(w.end + start) }))];
    report.push({ id: unit.id, seed: line.seed, match: round(line.match) });
    log(`Voice line ${i + 1} of ${units.length} is ready`);
  }
  if (stopped()) return null;
  const pcm = Buffer.concat(pieces);
  const voPath = path.join(dir, 'vo.wav');
  fs.writeFileSync(voPath, Buffer.concat([pcmWavHeader(pcm.length), pcm]));
  return { voPath, timeline: { scenes, words }, report };
}
