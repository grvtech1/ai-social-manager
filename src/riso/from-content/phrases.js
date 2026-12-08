// Which words of a Hinglish line can stand alone on a card: a phrase does not start with, or stop on, a joining word. Pure functions.
const list = (s) => new Set(s.split(' '));
// they belong to the word before them
const AFTER = list('ka ki ke ko se mein me pe par ne sa si bhi hai hain tha thi of'); // hinglish-ok: reads the Hinglish script, never shown
// they need the word after them
const LEADS = list('ka ki ke aur ya jo jab agar lekin magar kyunki taaki woh wo wohi kaun kaunsa kaunse kaunsi sa si har sabse bahut thoda of for and or with'); // hinglish-ok: reads the Hinglish script, never shown
// a label does not stop on these either, but a shot may end on one ("kaunse sawal pe | kaun sa jeeta")
const STOPS = new Set([...LEADS, ...list('ko se mein me pe par ne')]); // hinglish-ok: reads the Hinglish script, never shown

const bare = (w) => w.toLowerCase().replace(/^[^\p{L}\p{N}₹$]+|[^\p{L}\p{M}\p{N}%+#]+$/gu, '');

/** Do these words make no sense alone ("ka tarika batao", "kaunse sawal pe")? */
export function hangs(text) {
  const words = text.split(/\s+/).map(bare).filter(Boolean);
  return words.length > 0 && (AFTER.has(words[0]) || STOPS.has(words.at(-1)));
}

// they start a new part of the sentence
const STARTS = list('jo aur lekin magar kyunki taaki agar jab toh phir'); // hinglish-ok: reads the Hinglish script, never shown
/** How bad a cut between these two words is: 0 = a new part starts, 1 = between two phrases, 2 = inside a phrase. */
export function breakCost(before, after) {
  if (LEADS.has(bare(before)) || AFTER.has(bare(after))) return 2;
  return STARTS.has(bare(after)) ? 0 : 1;
}

const NOT = list('nahi nahin nhi mat not never bina'); // hinglish-ok: reads the Hinglish script, never shown
/** Does a word that means "not" belong to words[from..to)? One just before them, or one of the next two, with no comma or stop between. */
export function losesNot(words, from, to) {
  const parted = (w) => /[.,;:?!।]["')]*$/.test(w);
  if (from > 0 && NOT.has(bare(words[from - 1])) && !parted(words[from - 1])) return true;
  const next = [];
  for (let i = to; i < Math.min(to + 2, words.length) && !parted(words[i - 1]); i += 1) next.push(bare(words[i]));
  return next.some((w) => NOT.has(w));
}

/** The words without the joining words at their two ends; all of them when nothing else is there. */
export function trimmed(words) {
  const from = words.findIndex((w) => !AFTER.has(bare(w)));
  const to = words.findLastIndex((w) => !STOPS.has(bare(w)));
  return from < 0 || to < from ? words : words.slice(from, to + 1);
}
