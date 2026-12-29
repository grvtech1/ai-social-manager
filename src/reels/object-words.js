// Which words of a spoken line may name a 3D object: a name of two words is read whole, a denied word names nothing ("yeh tool nahi"), and neither does
// the screen on which he is told to open or press something ("Chrome mein Settings kholiye"). In doubt a word stays. Pure.
//   objectWords(narration, names) -> { ids: [the objects named in full, in line order], text: 'the other words that may name one' }
//     names = [['security camera', 'security_camera_01'], ...]
const WORD = String.raw`[\p{L}\p{M}\p{N}]+(?:[-'’][\p{L}\p{M}\p{N}]+)*`;
const CLAUSE_END = /[.,;:!?।()\n–—]|\s-\s/;
const words = (text) => new Set(text.split(/\s+/).filter(Boolean));

const DENIES_BEFORE = words('nahi nahin mat नहीं मत'); // they stand after their word; the ones below stand before it
const DENIES_AFTER = words('not no never bina without cannot बिना');
const deniesAfter = (word) => DENIES_AFTER.has(word) || /n['’]t$/.test(word);
const BUT = words('balki lekin magar बल्कि लेकिन'); // a new clause: "scam nahi balki asli sale"
const FILLER = words('hi bhi hai hain tha thi the to toh bilkul koi kisi ki zaroorat zarurat need a an any this that ye yeh bhai yaar dosto ही भी है हैं कोई किसी');
const PLACE = words('pe par mein me pr पे पर में');
const IS = words('hai hain tha thi है हैं');
const POINTS = words('ye yeh koi this that यह ये कोई'); // "yeh tool nahi hai" says what it is not; "paise nahi hai" says that there are none
const HARM = words('scam scams fraud phishing spam fake virus malware bug bugs error errors khatra dhokha'); // "virus nahi hai": good news, there is none to show
const JOINS = words('ya aur or and या और');
const OF = words('ke kiye के किए');
// The word after nahi or mat with which the thing itself is denied ("software nahi chahiye", "tool mat lo"); any other denies what is done: "payment nahi ho raha", "password mat do".
const OF_THE_THING = /^(?:chahiye|lagta|lagti|lo|lena|lein|lijiye|kharid.*|use|install|download|चाहिए|लो|लेना)$/;
const DO_NOT = /^(?:karna|karo|kariye|karein|करना|करो)$/;
const GOT = words('use install download'); // "koi software install nahi karna"
const ONLY = words('sirf only bas सिर्फ'); // "sirf password nahi, OTP bhi"

const IS_SO = words('is are was were'); // "no password is safe" is about passwords
const NOT_THERE = /(?:ed|necessary|sent|kept|given|taken|stolen|found)$/; // "no password is needed", "is stored", "is really asked": there is none

const ORDER = /^(?:khol(?:o|iye|iyega|en|ein)?|daba(?:o|iye|iyega|yein)?|खोल(?:ो|िए|ें)?|दबा(?:ओ|इए|एं)?|jao|jaiye|jayein|open|press|tap|click)$/;
const NO_ORDER = /^(?:kart[aei]|source)$/; // "click karta hai", "open source"
const ENDS_ORDER = words('aur to toh phir warna and then और तो फिर');
const SCREEN = words('chrome browser website windows');
const SCREEN_PLACE = words('laptop computer pc'); // a screen only as the place of an order: "laptop pe yeh button dabao"; "laptop kholo" is about the laptop

const at = (clause, i) => clause[i]?.word ?? '';

/** The word next to place i in this direction, past the filler, and what is joined to it: "scam ya fraud nahi" -> both. */
function reach(clause, i, step, skip) {
  let j = i + step;
  while (skip(at(clause, j))) j += step;
  const found = [j];
  while (JOINS.has(at(clause, j + step))) { j += 2 * step; found.push(j); }
  return found;
}

/** The places in the clause that the denying word at i denies. */
function deniedBy(clause, i) {
  const { word } = clause[i];
  const filler = (w) => FILLER.has(w);
  if (word === 'bina' || word === 'बिना') {
    if (OF.has(at(clause, i - 1))) return reach(clause, i - 1, -1, filler); // "password ke bina"
    const end = clause.findIndex((t, j) => j > i && OF.has(t.word)); // "bina kisi extra software ke"
    if (end > 0) return clause.map((_, j) => j).slice(i + 1, end);
  }
  const harm = (j) => HARM.has(at(clause, j));
  if (deniesAfter(word)) {
    const found = reach(clause, i, 1, filler);
    const is = found.at(-1) + 1;
    return word === 'no' && IS_SO.has(at(clause, is)) && ![1, 2].some((n) => NOT_THERE.test(at(clause, is + n))) ? found.filter(harm) : found;
  }
  if (!DENIES_BEFORE.has(word) || clause.some((t) => ONLY.has(t.word))) return [];
  const after = at(clause, i + 1);
  if (GOT.has(at(clause, i - 1)) && DO_NOT.test(after)) return reach(clause, i - 1, -1, filler);
  if (IS.has(after) && !clause.some((t) => POINTS.has(t.word))) return reach(clause, i, -1, filler).filter(harm);
  const last = clause.slice(i + 1).every((t) => FILLER.has(t.word));
  return last || OF_THE_THING.test(after) ? reach(clause, i, -1, (w) => filler(w) || (last && PLACE.has(w))) : [];
}

/** The places in the clause that only name the screen an order happens on: "Chrome mein Settings kholiye", "Notes app kholo", "press the button on your laptop". */
function screenOf(clause) {
  const part = clause.map((_, i) => clause.slice(0, i + 1).filter((t) => ENDS_ORDER.has(t.word)).length);
  const orders = new Set(part.filter((_, i) => ORDER.test(clause[i].word) && !NO_ORDER.test(at(clause, i + 1))));
  const isScreen = ({ word }, i) => SCREEN.has(word) || at(clause, i + 1) === 'app'
    || (SCREEN_PLACE.has(word) && (PLACE.has(at(clause, i + 1)) || (at(clause, i - 2) === 'on' && at(clause, i - 1) === 'your')));
  return clause.flatMap((t, i) => (orders.has(part[i]) && isScreen(t, i) ? [i] : []));
}

const meant = (clause) => {
  const out = new Set(clause.flatMap((_, i) => deniedBy(clause, i)).concat(screenOf(clause)));
  return clause.filter((_, i) => !out.has(i));
};

export function objectWords(narration, names) {
  const whole = names.map(([name]) => `${name.replace(' ', '[\\s-]+')}s?`).join('|');
  const line = narration.toLowerCase();
  const found = [...line.matchAll(new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${whole})(?![\\p{L}\\p{M}\\p{N}])|${WORD}`, 'gu'))];
  const ends = found.map((m) => m.index + m[0].length);
  const starts = found.map((m, i) => i === 0 || BUT.has(m[0]) || CLAUSE_END.test(line.slice(ends[i - 1], m.index)));
  const tokens = found.map((m) => ({ word: m[0], id: names.find(([name]) => m[0].replace(/[\s-]+/, ' ').startsWith(name))?.[1] ?? null }));
  const firsts = starts.flatMap((start, i) => (start ? [i] : []));
  const left = firsts.flatMap((first, n) => meant(tokens.slice(first, firsts[n + 1])));
  return { ids: left.filter((t) => t.id).map((t) => t.id), text: left.filter((t) => !t.id).map((t) => t.word).join(' ') };
}
