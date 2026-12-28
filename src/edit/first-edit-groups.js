// Which sentences are tellings of one thing: the same words in the same order, and every member close to every other
// member. Pure.
import { SMALL, cleanWord, createSound, weightsOf } from './first-edit-words.js';

const JOIN = 0.6;
const HOLD = 0.5;
const SAME_SOUND = 0.8;

/** The weight of the longest run of words both lists hold in the same order. */
function common(a, b, weight, sound) {
  let row = Array(b.length + 1).fill(0);
  for (const word of a) {
    const next = [0];
    for (let j = 1; j <= b.length; j += 1) {
      const both = sound.alike(word, b[j - 1]) >= SAME_SOUND ? row[j - 1] + weight(word) : 0;
      next.push(Math.max(row[j], next[j - 1], both));
    }
    row = next;
  }
  return row[b.length];
}

/** How much two sentences tell the same thing, 0 to 1, as sameness(i, j). */
function samenessOf(sentences, sound) {
  const content = sentences.map((s) => s.words.map((w) => cleanWord(w.text)).filter((w) => w && !SMALL.has(w)));
  const weight = weightsOf(content, sound);
  const mass = content.map((words) => words.reduce((t, w) => t + weight(w), 0));
  return (i, j) => {
    if (Math.min(content[i].length, content[j].length) < 2) return 0;
    const held = common(content[i], content[j], weight, sound);
    // Two words in common are a second telling only when neither says anything else.
    if (common(content[i], content[j], () => 1, sound) < 3 && held < Math.max(mass[i], mass[j]) - 1e-6) return 0;
    return (0.7 * held) / Math.min(mass[i], mass[j]) + (0.3 * held) / Math.max(mass[i], mass[j]);
  };
}

function closePairs(count, same) {
  const pairs = [];
  for (let i = 0; i < count; i += 1) {
    for (let j = i + 1; j < count; j += 1) {
      const score = same(i, j);
      if (score >= JOIN) pairs.push({ score, i, j });
    }
  }
  return pairs.sort((a, b) => b.score - a.score);
}

/** The groups of two or more tellings, each a list of places in the order he said them. */
export function tellingsOf(sentences, sound = createSound()) {
  const same = samenessOf(sentences, sound);
  const groupAt = sentences.map((_, i) => [i]);
  for (const { i, j } of closePairs(sentences.length, same)) {
    const [a, b] = [groupAt[i], groupAt[j]];
    if (a === b || !a.every((x) => b.every((y) => same(x, y) >= HOLD))) continue;
    const both = [...a, ...b].sort((x, y) => x - y);
    for (const x of both) groupAt[x] = both;
  }
  return [...new Set(groupAt)].filter((g) => g.length > 1);
}
