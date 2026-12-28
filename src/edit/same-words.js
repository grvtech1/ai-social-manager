// Whether two sentences are the very same words, one after another: the only way a sentence leaves the First edit as "said again" by the rules
// alone. Nothing here hears or guesses: another small word, ending, mark of a question or order is another sentence. Only case, punctuation, a
// filler set apart by a comma, a sound ("hmm") and the spellings in the table below do not count, in each script by itself. With a "not" in the
// sentence the commas count too: "Roko mat, jaane do" is not "Roko, mat jaane do". Pure.

// Ways one and the same word is written. Never two words, never two forms of one ("hai" and "hain" are below).
const SPELLINGS = new Map([
  'bahut bohot bahot bohat', 'zyada jyada zyaada jyaada', 'chahiye chaiye chahie', 'nahi nahin nhi', 'accha achha acha', 'theek thik', 'kyunki kyuki kyonki', 'dukaan dukan', 'darwaza darwaaza', // hinglish-ok: words he says
  'ye yeh', 'wo woh', 'ok okay', 'ज़्यादा ज्यादा', 'नहीं नही', 'चाहिए चाहिये', 'पाँच पांच', 'दरवाज़ा दरवाजा', // hinglish-ok: words he says
].flatMap((row) => { const [first, ...others] = row.normalize('NFC').split(' '); return others.map((w) => [w, first]); }));
const HAI = /^(hain?|हैं?)$/; // hinglish-ok: one for many and for respect, often heard as the other
const SOUND = /^(hmm?|umm?|uh)$/;
const EDGES = /^["'“‘([—–…]+|["'”’)\]—–….,!;:?।-]+$/g;
const PAUSE = /[,.…।]$/;
const COMMA = /[,;:…—–]["'”’)\]]*$/;
const WHOLE = /[.!?।]$/;
const LEAST = 3; // words of a start he broke off
const FILLER_WORDS = 3;

/** A word as it is written, small letters, without the marks around it; "?" stays, for it asks. */
function plainWord(text) {
  const w = String(text).trim().normalize('NFC').toLowerCase().replace(/’/g, "'");
  const bare = w.replace(EDGES, '');
  return (SPELLINGS.get(bare) ?? bare) + (w.includes('?') ? '?' : '');
}

/** The words that are not a filler set apart: "Haan, maine ..." and "..., theek hai". */
function withoutFiller(texts, isFiller) {
  let [from, to] = [0, texts.length];
  for (let n = Math.min(FILLER_WORDS, to - 1); n > 0; n -= 1) if (PAUSE.test(texts[n - 1]) && isFiller(texts.slice(0, n))) { from = n; break; }
  for (let n = Math.min(FILLER_WORDS, to - from - 1); n > 0; n -= 1) if (PAUSE.test(texts[to - n - 1]) && isFiller(texts.slice(-n)) && !texts.at(-1).includes('?')) { to -= n; break; }
  return texts.slice(from, to);
}

/** A sentence's words [{ text }] as they are compared. isFiller(texts): whether these say nothing; isNot(text): whether it is a "not". */
export function plainWords(words, { isFiller, isNot }) {
  const texts = withoutFiller(words.map((w) => String(w.text).trim()), isFiller);
  const commas = texts.some(isNot);
  return texts.map((t, i) => plainWord(t) + (commas && i < texts.length - 1 && COMMA.test(t) ? ',' : '')).filter((w) => w && !SOUND.test(w));
}

/** The same words in the same places; "hai" for "hain" only where nothing else differs. */
export function sameWords(a, b) {
  if (!a.length || a.length !== b.length) return false;
  const other = a.flatMap((w, i) => (w === b[i] ? [] : [i]));
  return !other.length || (other.length === 1 && HAI.test(a[other[0]]) && HAI.test(b[other[0]]));
}

/** Whether `a` is only the first words of `b`, and he stopped there: `text` is its last word as heard, with no full stop after it. */
export const brokenStart = (a, b, text) => a.length >= LEAST && a.length < b.length && !WHOLE.test(String(text).trim()) && a.every((w, i) => w === b[i]);
