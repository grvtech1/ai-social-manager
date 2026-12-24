// One script line changed by hand (UI3 step 4): the pure part. A new package is built from the old one, which is never
// changed. The words of the line are replaced and what was tied to the old words is made to fit the new ones:
//   - the delivery cue is dropped (withDelivery in addVersion writes a new one for the new words);
//   - a pop-up (beat) on a word that is no longer said is dropped;
//   - a page highlight or a motion card part that starts on a word that is no longer said keeps its picture but loses the
//     timing word (it then plays over the whole line).
// `dropped` names what was dropped or lost its timing, for the screen to say. Every other line is the same object as before.
import { cueWords } from './package-schema.js';

export const WORDS_MIN = 2;
export const WORDS_MAX = 400;

/** The words as the script keeps them: line breaks and runs of spaces become one space, no space at either end. */
export const cleanWords = (words) => String(words ?? '').replace(/\s+/g, ' ').trim();

// Control characters and the marks that turn text round (direction marks, embeddings, isolates) are never words. The joiners Hindi needs (U+200C, U+200D) are not in this list.
const HIDDEN = /[\p{Cc}\u200E\u200F\u061C\u202A-\u202E\u2066-\u2069]/u;
const SPOKEN = /[\p{L}\p{N}]/u;

/** Why cleaned words cannot be saved: 'hidden' (a control or direction character), 'short' (under 2 letters, or no letter or digit at all), 'long'; or null. */
export function wordsProblem(words) {
  if (HIDDEN.test(words)) return 'hidden';
  if (words.length < WORDS_MIN || !SPOKEN.test(words)) return 'short';
  return words.length > WORDS_MAX ? 'long' : null;
}

// The names of the parts of a page highlight or a motion card that start on a spoken word.
const TIMING_KEYS = Object.freeze(['word', 'tagWord', 'hotWord']);

const saysAll = (said, word) => cueWords(word).split(' ').every((w) => said.has(w));

/** A copy of a page or motion object without the timing words that are not said: { value, lost: [word, ...] }. */
function withoutLostWords(node, said) {
  if (Array.isArray(node)) {
    const parts = node.map((n) => withoutLostWords(n, said));
    return { value: parts.map((p) => p.value), lost: parts.flatMap((p) => p.lost) };
  }
  if (!node || typeof node !== 'object') return { value: node, lost: [] };
  const lost = [];
  const entries = Object.entries(node).flatMap(([key, v]) => {
    if (TIMING_KEYS.includes(key) && typeof v === 'string' && !saysAll(said, v)) {
      lost.push(v);
      return [];
    }
    const inner = withoutLostWords(v, said);
    lost.push(...inner.lost);
    return [[key, inner.value]];
  });
  return { value: Object.fromEntries(entries), lost };
}

function fitScene(scene, narration) {
  const said = new Set(cueWords(narration).split(' '));
  const { delivery, beats, broll, ...rest } = scene;
  const dropped = [];
  const next = { ...rest, narration };
  if (delivery) {
    const { cue: _old, ...kept } = delivery;
    if (Object.keys(kept).length) next.delivery = kept;
  }
  if (beats) {
    const kept = beats.filter((b) => saysAll(said, b.word));
    dropped.push(...beats.filter((b) => !kept.includes(b)).map((b) => b.text));
    if (kept.length) next.beats = kept;
  }
  if (broll) {
    const fixed = ['page', 'motion'].reduce((acc, key) => {
      if (!broll[key]) return acc;
      const r = withoutLostWords(broll[key], said);
      dropped.push(...r.lost);
      return { ...acc, [key]: r.value };
    }, broll);
    next.broll = fixed;
  }
  return { scene: next, dropped: [...new Set(dropped)] };
}

/**
 * The package with the words of line `lineId` replaced by `words` (already cleaned): { pkg, dropped }.
 * @throws an Error when the line is not in the package (the route has checked: this cannot happen there).
 */
export function lineEdited(pkg, lineId, words) {
  const old = pkg.scenes.find((s) => s.id === lineId);
  if (!old) throw new Error(`No line ${lineId} in this script`);
  const fit = fitScene(old, words);
  return { pkg: { ...pkg, scenes: pkg.scenes.map((s) => (s === old ? fit.scene : s)) }, dropped: fit.dropped };
}
