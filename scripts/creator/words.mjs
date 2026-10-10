// Turn a Whisper transcript (Hindi script) into the app's transcript for a cut take: romanised
// Hinglish words, on the cut clip's clock.
//  1. List the words with their numbers:
//       node scripts/creator/words.mjs --whisper out/take2.json --list
//  2. Write roman.json: { "2": "Kya", "5-6": "ChatGPT", "69": "BCom student", ... }
//     (a number = one word; "a-b" = words a..b as one; a value with spaces is split evenly;
//     a number left out is dropped: "Hello guys", fillers, cut lines).
//  3. Build the transcript on the cut clock and check it:
//       node scripts/creator/words.mjs --whisper out/take2.json --roman roman.json --keep 4.0-25.14,... --out transcript.json
//  4. Save it with the take: POST /api/assets/<camera asset id>/transcript (app-api.mjs).
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { parseTranscript } from '../../src/media/transcript.js';

const { values } = parseArgs({ options: { whisper: { type: 'string' }, roman: { type: 'string' }, keep: { type: 'string' }, out: { type: 'string' }, list: { type: 'boolean' } } });
if (!values.whisper) {
  console.error('Usage: see the comment at the top of scripts/creator/words.mjs');
  process.exit(2);
}
const raw = JSON.parse(fs.readFileSync(values.whisper, 'utf8')).hindi.words;

if (values.list) {
  // Long gaps are marked: they are where the pauses (and good cut points) are.
  raw.forEach((w, i) => {
    const gap = raw[i + 1] ? raw[i + 1].s - w.e : 0;
    console.log(`${String(i).padStart(4)}  ${w.s.toFixed(2).padStart(6)}-${w.e.toFixed(2).padEnd(6)} ${w.w.trim()}${gap > 0.5 ? `   [${gap.toFixed(1)} s gap]` : ''}`);
  });
  process.exit(0);
}

const keep = (values.keep ?? `0-${raw.at(-1).e + 1}`).split(',').map((p) => p.split('-').map(Number));
const offsets = keep.map((_, k) => keep.slice(0, k).reduce((a, [s, e]) => a + (e - s), 0));
// A word belongs to the kept part its end falls in; Whisper stretches a word's start back over
// the pause before it, so a start before that part is clamped to the part's start.
const partOf = (end) => keep.findIndex(([a, b]) => end > a && end <= b + 0.05);
const onCut = (t, k) => Math.round((Math.min(Math.max(t, keep[k][0]), keep[k][1]) - keep[k][0] + offsets[k]) * 1000) / 1000;

const roman = JSON.parse(fs.readFileSync(values.roman, 'utf8'));
const entries = Object.entries(roman).map(([key, text]) => {
  const [a, b = a] = key.split('-').map(Number);
  if (!raw[a] || !raw[b] || b < a) throw new Error(`No Whisper word(s) ${key}`);
  return { a, b, text: String(text).trim() };
}).sort((x, y) => x.a - y.a);

const words = [];
for (const { a, b, text } of entries) {
  const k = partOf(raw[b].e);
  if (k < 0) throw new Error(`Word ${a} ("${raw[a].w.trim()}") is outside the kept parts: leave it out of roman.json`);
  const [s, e] = [onCut(raw[a].s, k), onCut(raw[b].e, k)];
  const parts = text.split(/\s+/);
  const step = (e - s) / parts.length;
  // A value split into several words shares one Whisper time evenly: those times are estimated.
  parts.forEach((t, n) => words.push({ text: t, start: Math.round((s + n * step) * 1000) / 1000, end: Math.round((s + (n + 1) * step) * 1000) / 1000, ...(parts.length > 1 ? { est: true } : {}) }));
}
const method = words.some((w) => w.est) ? 'mixed' : 'asr';
const transcript = parseTranscript({ source: `Whisper large-v3 (Kaggle), romanised by hand${values.keep ? ', on the cut take' : ''}`, method, words }, { duration: keep.reduce((t, [a, b]) => t + (b - a), 0) });
fs.writeFileSync(values.out, JSON.stringify(transcript));
console.log(`${values.out}: ${words.length} words, ${words[0].start}–${words.at(-1).end} s`);
console.log(words.map((w) => w.text).join(' '));
