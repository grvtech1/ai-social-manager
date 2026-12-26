// The two text rules (same start, same first line on screen) on made-up Hinglish pairs (seen-pairs.mjs): which harmless pairs
// still warn and which real repeats are still missed is written here, so a change to the rules shows its cost.
import test from 'node:test';
import assert from 'node:assert/strict';
import { markOf, compare } from '../src/qc/seen.js';
import {
  LINES_HARMLESS, LINES_REPEATS, OPENINGS_HARMLESS, OPENINGS_REPEATS, LATER_LINES_HARMLESS, LATER_LINES_REPEATS, LATER_OPENINGS_HARMLESS, LATER_OPENINGS_REPEATS,
} from './seen-pairs.mjs';

const mark = (id, said, line) => markOf({ contentId: id, title: id, date: null, pkg: { cover: { text: line }, scenes: [{ id: 's', narration: said, visual: { type: 'list' } }] }, timings: null });
const found = (kind, a, b) => compare(a, [b]).findings.some((f) => f.kind === kind || (kind === 'title' && f.also === 'title'));
const lineFound = ([a, b]) => found('title', mark('me', 'ek do teen', a), mark('old', 'char paanch chhe', b));
const startFound = ([a, b]) => found('start', mark('me', a, 'qq ww'), mark('old', b, 'ee rr'));

function measure(name, harmless, repeats, rule) {
  const warned = harmless.filter(rule).map((p) => p.join(' | '));
  const missed = repeats.filter((p) => !rule(p)).map((p) => p.join(' | '));
  console.log(`PAIRS ${name}: false warnings ${warned.length} of ${harmless.length}, misses ${missed.length} of ${repeats.length}`);
  for (const w of warned) console.log(`PAIRS ${name} warns: ${w}`);
  for (const m of missed) console.log(`PAIRS ${name} misses: ${m}`);
  return { warned, missed };
}

test('first line on screen: 40 pairs, half harmless', () => {
  const out = measure('line', LINES_HARMLESS, LINES_REPEATS, lineFound);
  assert.deepEqual(out.warned, []);
  assert.deepEqual(out.missed, ['Ye app turant delete karo | Ye app abhi delete karo'], 'one word swapped for another reads as another subject');
});

test('opening words: 20 pairs, half harmless', () => {
  const out = measure('start', OPENINGS_HARMLESS, OPENINGS_REPEATS, startFound);
  assert.deepEqual(out.warned, ['5 free AI tools jo students ke liye | 5 free AI apps jo creators ke liye']);
  assert.deepEqual(out.missed, []);
});

// Measured, not tuned (the rules were set before these were written). Four misses of 10 lines: reworded or another verb form.
test('the second batch: 30 pairs the rules were not shaped on', () => {
  const lines = measure('later-line', LATER_LINES_HARMLESS, LATER_LINES_REPEATS, lineFound);
  const starts = measure('later-start', LATER_OPENINGS_HARMLESS, LATER_OPENINGS_REPEATS, startFound);
  assert.deepEqual([lines.warned.length, lines.missed.length], [0, 4]);
  assert.deepEqual([starts.warned.length, starts.missed.length], [1, 1]);
});
