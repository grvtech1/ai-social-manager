// UI3, Script screen: which words two texts share and which they do not, and which lines two scripts share. By text, never by place: a new
// script has no line numbers in common with the old one. Pure; the views draw the parts (Earlier versions, Other ways, Two new scripts).

const wordsOf = (text) => String(text ?? '').split(/\s+/).filter(Boolean);
// The same word said with another capital letter or another comma after it is the same word. Marks inside a word (5,000 or 2.5) stay.
const EDGE = /^["'“”‘’([{«–—-]+(?!\p{N})|^["'“”‘’([{«]+|["'“”‘’)\]}».,!?;:…–—।]+$/gu;
const bare = (word) => word.toLowerCase().normalize('NFC').replace(EDGE, '') || word;

/** The places of the words both lists share, in order (the longest such run): { a, b } as sets of indexes. */
function shared(a, b) {
  const w = b.length + 1;
  const best = new Uint16Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      best[i * w + j] = a[i] === b[j] ? best[(i + 1) * w + j + 1] + 1 : Math.max(best[(i + 1) * w + j], best[i * w + j + 1]);
    }
  }
  const at = { a: new Set(), b: new Set() };
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i] === b[j]) { at.a.add(i); at.b.add(j); i += 1; j += 1; } else if (best[(i + 1) * w + j] >= best[i * w + j + 1]) i += 1; else j += 1;
  }
  return at;
}

/** `text` in parts, in order: { text, same }. same: these words are in `other` too. */
export function marked(text, other) {
  const mine = wordsOf(text);
  const both = shared(mine.map(bare), wordsOf(other).map(bare)).a;
  return Object.freeze(mine.reduce((parts, word, i) => {
    const same = both.has(i);
    const last = parts.at(-1);
    return last?.same === same ? [...parts.slice(0, -1), Object.freeze({ text: `${last.text} ${word}`, same })] : [...parts, Object.freeze({ text: word, same })];
  }, []));
}

/** The words of `text` that `other` does not have, run by run. */
export const missing = (text, other) => marked(text, other).filter((p) => !p.same).map((p) => p.text);

/** How much two texts share: 1 = the same words in the same order, 0 = nothing. */
export function likeness(a, b) {
  const x = wordsOf(a).map(bare);
  const y = wordsOf(b).map(bare);
  return x.length + y.length ? (2 * shared(x, y).a.size) / (x.length + y.length) : 1;
}

const NEAR = 0.5; // under half the words shared: another line, not the same line in other words

/** Each of `lines` against `others`: { kind: 'same' | 'near' | 'new', parts }. near = the same line in other words, its new words marked. */
export function againstLines(lines, others) {
  return Object.freeze(lines.map((text) => {
    const closest = others.map((other) => ({ other, share: likeness(text, other) })).reduce((top, one) => (one.share > (top?.share ?? -1) ? one : top), null);
    if (!closest || closest.share < NEAR) return Object.freeze({ kind: 'new', parts: Object.freeze([Object.freeze({ text, same: true })]) });
    return Object.freeze({ kind: closest.share === 1 ? 'same' : 'near', parts: marked(text, closest.other) });
  }));
}
