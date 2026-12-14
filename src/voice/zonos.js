// ZONOS3-Mini (Apache-2.0): his cloned voice, made on this laptop's CPU. His voice clip and the sound never leave
// this PC. The program and model are named in data/local-tools.json (zonosDir), never over HTTP; his clip is the one the Series
// voice already uses (risoVoiceRefDir/ref_plus.wav). About 3 seconds of work for each second of speech.
import fs from 'node:fs';
import path from 'node:path';
import { IntegrationError } from '../core/errors.js';
import { assertJobActive } from '../core/job-context.js';
import { runBinary } from '../media/ffmpeg.js';
import { normaliseWav } from '../media/tts.js';
import { pcmWav, pcmWavHeader } from '../content/voice-candidates.js';
import { countSyllables } from '../content/voice-pick.js';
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
const MAX_PAUSE = 0.4;
// Syllables a second of real takes: 4.5 to 9.7 (26 takes, 8 Dec).
const SLOWEST = 3.5;
const FASTEST = 12;
const LINE_MS = 5 * 60_000;

const CLOSERS = /[\u201D\u2019"')\]}]+$/; // a quote or bracket that closes a word: the pause mark is just before it

/** What is spoken: the Hindi words, with the script's own commas, full stops and question marks. */
export function spokenText(tokens) {
  return tokens.map(({ dev, rom }) => {
    if (/[,.?!।]$/.test(dev)) return dev;
    const mark = /[,.?!]$/.exec(rom.replace(CLOSERS, ''))?.[0] ?? '';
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

/** The line at the app's speech level, with its quiet ends cut and long pauses shortened. The speech itself is never sped up or changed in pitch. */
function trimmed(pcm, runs) {
  const all = pcm.length / 2;
  const at = (seconds) => Math.max(0, Math.min(all, Math.round(seconds * RATE)));
  // The parts that are kept, in samples: a pause longer than MAX_PAUSE loses its middle.
  const spans = runs.reduce((kept, [a, b], i) => {
    if (i && a - runs[i - 1][1] <= MAX_PAUSE) return [...kept.slice(0, -1), [kept.at(-1)[0], at(b + EDGE)]];
    const before = kept.slice(0, -1);
    const last = i ? [[kept.at(-1)[0], at(runs[i - 1][1] + MAX_PAUSE / 2)]] : [];
    return [...before, ...last, [at(a - (i ? MAX_PAUSE / 2 : EDGE)), at(b + EDGE)]];
  }, []);
  let energy = 0; let count = 0; let peak = 1e-6;
  for (const [a, b] of runs) for (let i = at(a); i < at(b); i += 1) { energy += (pcm.readInt16LE(i * 2) / 32768) ** 2; count += 1; }
  for (const [a, b] of spans) for (let i = a; i < b; i += 1) peak = Math.max(peak, Math.abs(pcm.readInt16LE(i * 2) / 32768));
  const gain = Math.min(SPEECH_RMS / Math.max(Math.sqrt(energy / Math.max(1, count)), 1e-6), MAX_PEAK / peak);
  const out = Buffer.concat(spans.map(([a, b]) => pcm.subarray(a * 2, b * 2))); // a new buffer: the take is not changed
  for (let i = 0; i < out.length; i += 2) out.writeInt16LE(Math.round(out.readInt16LE(i) * gain), i);
  const moved = (seconds) => {
    let before = 0;
    for (const [a, b] of spans) { if (at(seconds) <= b) return (before + Math.max(0, at(seconds) - a)) / RATE; before += b - a; }
    return before / RATE;
  };
  return { pcm: out, runs: runs.map(([a, b]) => [moved(a), moved(b)]) };
}

/** One spoken line: { seed, pcm, runs }. A take far too short or long for its words (words left out or added) is made once more. */
async function makeLine({ unit, dir, tools, run, toWav }) {
  const text = spokenText(unit.tokens);
  let best = null;
  let failed = null;
  for (const seed of SEEDS) {
    const raw = path.join(dir, `${unit.id}_${seed}.raw.wav`);
    const file = path.join(dir, `${unit.id}_${seed}.wav`);
    try {
      await run(tools.exe, ['-m', tools.model, '-mm', tools.mmproj, '-p', text, '--tts-lang', 'hi', '--tts-speaker-file', tools.ref, '-s', String(seed), '-t', '4', '-o', raw], { timeoutMs: LINE_MS });
      await toWav(raw, file);
      const { pcm } = pcmWav(fs.readFileSync(file), { maxBytes: 60 * 1024 ** 2 });
      const runs = speechRuns(pcm);
      if (!runs.length) continue;
      const rate = countSyllables(text) / sum(runs.map(([a, b]) => b - a));
      const off = Math.max(0, SLOWEST - rate, rate - FASTEST);
      if (!best || off < best.off) best = { seed, rate, off, ...trimmed(pcm, runs) };
      if (!off) break;
    } catch (err) {
      assertJobActive(); // the job was stopped: not a bad take
      failed = err;
    } finally {
      fs.rmSync(raw, { force: true });
      fs.rmSync(file, { force: true });
    }
  }
  if (!best) throw failed ?? new IntegrationError(`ZONOS made no speech for "${unit.text.slice(0, 60)}"`);
  return best;
}

/**
 * The whole narration from the run's units ({ id, sceneId, text, tokens: [{ dev, rom }] }).
 * Returns { voPath, timeline: { scenes, words }, report }, or null when `stopped()` says the run was cancelled.
 */
export async function makeZonosNarration({ units, dir, tools = zonosTools(), run = runBinary, toWav = normaliseWav, stopped = () => false, log = () => {} }) {
  if (tools.missing.length) throw new IntegrationError(tools.missing.join('; '));
  if (!units.length || units.some((u) => !u.tokens.length)) throw new IntegrationError('There is nothing to say in a scene of this script');
  fs.mkdirSync(dir, { recursive: true });
  const pieces = [Buffer.alloc(Math.round(LEAD * RATE) * 2)];
  const scenes = [];
  const words = {};
  const report = [];
  let samples = Math.round(LEAD * RATE);
  for (const [i, unit] of units.entries()) {
    if (stopped()) return null;
    const line = await makeLine({ unit, dir, tools, run, toWav });
    const same = units[i - 1]?.sceneId === unit.sceneId;
    const gap = i ? Math.round((same ? GAP_SAME : GAP_CROSS) * RATE) : 0;
    const start = (samples + gap) / RATE;
    const end = start + line.pcm.length / 2 / RATE;
    pieces.push(Buffer.alloc(gap * 2), line.pcm);
    samples += gap + line.pcm.length / 2;
    if (same) scenes[scenes.length - 1] = { ...scenes.at(-1), end: round(end) };
    else scenes.push({ id: unit.sceneId, start: round(start), end: round(end) });
    words[unit.sceneId] = [...(words[unit.sceneId] ?? []), ...wordTimes(unit.tokens, line.runs).map((w) => ({ ...w, start: round(w.start + start), end: round(w.end + start) }))];
    report.push({ id: unit.id, seed: line.seed, syllablesPerSecond: round(line.rate) });
    log(`Voice line ${i + 1} of ${units.length} is ready`);
  }
  if (stopped()) return null;
  const pcm = Buffer.concat(pieces);
  const voPath = path.join(dir, 'vo.wav');
  fs.writeFileSync(voPath, Buffer.concat([pcmWavHeader(pcm.length), pcm]));
  return { voPath, timeline: { scenes, words }, report };
}
