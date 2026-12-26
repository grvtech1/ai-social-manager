// The two text rules of "Have I shown this before?" (seen.js): the same way of starting and the same first line on screen.
// Pure. Hinglish and English, in Latin or Devanagari letters. The pairs they were set against: test/seen-pairs.mjs.
import { jaccard } from '../core/util.js';
import { GREETING } from './first-frame.js';

export const RULES = Object.freeze({ words: 6, run: 3, long: 5, meaningful: 2, shared: 2, same: 0.6, whole: 4 });

const WORD = /[\p{L}\p{M}\p{N}'’]+/gu;
// A word as he wrote it: "GPT-5" and "3.5" stay whole.
const WRITTEN = /[\p{L}\p{M}\p{N}'’]+(?:[-.][\p{L}\p{M}\p{N}'’]+)*/gu;
/** Spellings of one word: yeh/ye, woh/wo, mein/me, karein/kare, nahin/nahi. */
const plain = (word) => word.toLowerCase().replace(/['’]/g, '').replace(/^(y|w)(e|o)h$/, '$1$2').replace(/(e)in$/, '$1').replace(/(hi)n$/, '$1');
export const tokens = (text) => (String(text ?? '').match(WORD) ?? []).map(plain).filter(Boolean);

const set = (words) => new Set(words.split(' '));
// Words that carry no subject.
const FILLER = set('ka ki ke ko hai hain ye wo kya se me par aur bhi ho raha rahe rahi hota hoti hote tha thi the a an of in on to is and for new naya nayi ' // hinglish-ok: words of his scripts that carry no subject, never shown
  + 'का की के को है हैं ये यह वो वह क्या से में पर और भी हो रहा रहे रही होता होती होते था थी थे नया नयी नई'); // hinglish-ok: words of his scripts that carry no subject, never shown
// And the words many of his openings are made of ("aaj main aapko ek", "kya aapko pata hai").
const HABIT = new Set([...FILLER, ...set('aaj main mai hum aap aapko aapka apne ek pata is iss ne आज मैं हम आप आपको आपका अपने एक पता इस ने')]); // hinglish-ok: words of his scripts that carry no subject, never shown
// A word an opening can begin with or without.
const LEAD = /^(?:toh|to|so|arre|arey|kya|तो|अरे|क्या)(?![\p{L}\p{M}\p{N}])/iu;

function withoutLead(text) {
  let rest = String(text ?? '');
  for (;;) {
    rest = rest.replace(/^[\s,.!?:;।…-]+/, '');
    const next = GREETING.test(rest) ? rest.replace(GREETING, '') : rest.replace(LEAD, '');
    if (next === rest) return rest;
    rest = next;
  }
}

/** How a video starts: the words compared, its first phrase, and the same words as written, to show him. */
export function openingOf(text) {
  const rest = withoutLead(text);
  const found = [...rest.matchAll(WRITTEN)].slice(0, RULES.words + 1);
  const last = found[Math.min(found.length, RULES.words) - 1];
  const said = found.length > RULES.words ? `${rest.slice(0, last.index + last[0].length)}…` : rest.trim();
  return { words: tokens(rest).slice(0, RULES.words), first: tokens(rest.split(/[.!?।…,;:](?=\s|$)/)[0]), said };
}

const meaning = (words) => words.filter((w) => !HABIT.has(w)).length;

/** Every run of words both openings have in the same order. */
function runs(a, b) {
  const out = [];
  for (let i = 0; i < a.length; i += 1) {
    for (let j = 0; j < b.length; j += 1) {
      if (a[i] !== b[j] || (i && j && a[i - 1] === b[j - 1])) continue;
      let n = 1;
      while (i + n < a.length && j + n < b.length && a[i + n] === b[j + n]) n += 1;
      out.push(a.slice(i, i + n));
    }
  }
  return out;
}

export function sameStart(a, b) {
  const phrase = a.first.length > 1 && a.first.join(' ') === b.first.join(' ') && meaning(a.first) > 0;
  return phrase || runs(a.words, b.words).some((run) => run.length >= RULES.long || (run.length >= RULES.run && meaning(run) >= RULES.meaningful));
}

const numbers = (words) => words.filter((w) => /\p{N}/u.test(w)).sort().join(' ');

/**
 * Two first lines on screen: the same words, or one is the other with words added. A number that differs, or one word put for
 * another ("ChatGPT" for "Gemini", "photo" for "video"), makes them two different lines.
 */
export function sameLine(a, b) {
  const x = tokens(a);
  const y = tokens(b);
  if (!x.length || !y.length) return false;
  if (x.join(' ') === y.join(' ')) return true;
  if (numbers(x) !== numbers(y)) return false;
  // A whole line said again with words added after or before it ("... aa gaya"), however small a part of the new line it is.
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  if (short.length >= RULES.whole && ` ${long.join(' ')} `.includes(` ${short.join(' ')} `)) return true;
  const cx = new Set(x.filter((w) => !FILLER.has(w)));
  const cy = new Set(y.filter((w) => !FILLER.has(w)));
  const onlyX = [...cx].filter((w) => !cy.has(w)).length;
  const onlyY = [...cy].filter((w) => !cx.has(w)).length;
  if (onlyX && onlyY) return false;
  return cx.size - onlyX >= RULES.shared && jaccard([...cx], [...cy]) >= RULES.same;
}
