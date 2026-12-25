// Pure: which words of a captured paragraph a page close-up holds. A close-up can be read only up to a number of words
// (PAGE_RULES.wordsMost) and a real page's paragraph is usually longer, so it takes the sentences that hold the marked
// words: all the marked ones when they fit, else the first mark's sentence, else the words round that mark.
import { PAGE_RULES } from '../footage-fx/core/page-layout.js';

// a full stop, also one inside closing quotes or brackets
const ENDS = /[.!?…]["'”’)\]]*$/;

/** The sentences of the word indices `list`, each a list of indices. */
const sentencesOf = (words, list) => list.reduce((all, i) => {
  const last = all.at(-1);
  if (!last || ENDS.test(words[last.at(-1)][0])) return [...all, [i]];
  return [...all.slice(0, -1), [...last, i]];
}, []);

/** words: meta.words [text, x, y, w, h, block]; hits: where the marks are ({ start, end }), the close-up's own first. */
export function passageWords(words, block, hits) {
  const inBlock = words.map((_, i) => i).filter((i) => words[i][5] === block);
  const most = PAGE_RULES.wordsMost;
  if (inBlock.length <= most) return inBlock.map((i) => words[i]);
  const sentences = sentencesOf(words, inBlock);
  const holding = (hit) => sentences.findIndex((s) => s.includes(hit.start));
  const marked = hits.map(holding).filter((n) => n >= 0);
  const all = marked.length ? sentences.slice(Math.min(...marked), Math.max(...marked) + 1).flat() : sentences[0];
  if (all.length <= most) return all.map((i) => words[i]);
  const own = sentences[Math.max(0, marked.length ? marked[0] : 0)];
  if (own.length <= most) return own.map((i) => words[i]);
  const at = hits.length ? Math.max(0, own.indexOf(hits[0].start)) : 0;
  const length = hits.length ? hits[0].end - hits[0].start : 0;
  const from = Math.max(0, Math.min(own.length - most, at - Math.floor((most - length) / 2)));
  return own.slice(from, from + most).map((i) => words[i]);
}
