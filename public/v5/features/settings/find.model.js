// App v5 Settings: the search itself. Pure: a list of { id, label, place, hint, choices, more, showIf } in, the matching ones out, best first.
import { SAME_WORDS } from '../../strings/en.find.js';
import { isShown, valueNow } from './settings.model.js';

const SMALL = new Set(['a', 'an', 'and', 'the', 'of', 'for', 'to', 'in', 'on', 'my', 'i', 'is', 'how', 'do', 'change', 'set', 'setting', 'settings']);
const plain = (text) => String(text ?? '').toLowerCase().replace(/[^\p{L}\p{N}-]+/gu, ' ').trim();
const wordsOf = (text) => plain(text).split(' ').filter((w) => /[\p{L}\p{N}]/u.test(w));

/** The words that count: small words are dropped, unless nothing else was typed. */
function queryWords(query) {
  const all = wordsOf(query);
  const telling = all.filter((w) => !SMALL.has(w));
  return telling.length ? telling : all;
}

const sameAs = (word) => SAME_WORDS.filter((row) => row.includes(word)).flat().filter((w) => w !== word);
const starts = (text, word) => ` ${text}`.includes(` ${word}`);

/** How well one word fits: its name first, then its place, its choices and its help words. Another word for the same thing counts less. */
function fit(word, entry) {
  if (` ${entry.name} `.includes(` ${word} `)) return 12;
  if (starts(entry.name, word)) return 10;
  if (word.length > 2 && entry.name.includes(word)) return 6;
  if (starts(entry.own, word)) return 8;
  if (sameAs(word).some((w) => ` ${entry.name} `.includes(` ${w} `))) return 5;
  if (starts(entry.where, word)) return 4;
  if (starts(entry.picks, word)) return 3;
  return starts(entry.help, word) ? 2 : 0;
}

const readable = (entry) => ({ entry, name: wordsOf(entry.label).join(' '), own: plain(entry.also), where: plain(entry.place), picks: plain(entry.choices), help: plain(entry.hint) });

export function search(index, query) {
  const words = queryWords(query);
  if (!words.length) return [];
  const whole = wordsOf(query).join(' ');
  return index.map((entry) => {
    const text = readable(entry);
    const fits = words.map((w) => fit(w, text));
    // Between equal fits: the exact name, then a setting that changes often, then one that is not under "More options"; a whole section comes after a setting that fits as well.
    const extra = (text.name === whole ? 10 : text.name.startsWith(whole) ? 1 : 0) + (entry.often ? 2 : 0) - (entry.more ? 0.5 : 0) - (entry.section ? 1 : 0);
    const score = fits.includes(0) ? 0 : fits.reduce((a, b) => a + b, 0) / words.length + extra;
    return { entry, score };
  }).filter((r) => r.score > 0).toSorted((a, b) => b.score - a.score).map((r) => r.entry); // a stable sort: a tie keeps the order of the screen
}

/** The choice a setting waits on ({ path, in }) while it is hidden, else null. */
export const waitsFor = (entry, store) => (isShown(entry, (p) => valueNow(store, p)) ? null : entry.showIf);
