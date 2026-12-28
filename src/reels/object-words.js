// Which words of a spoken line may name a 3D object: a name of two words is read whole, a denied word names nothing ("yeh tool nahi"), and neither does
// the part of the line that tells him to open or press something on a screen ("Chrome mein Settings kholiye"). Pure.
//   objectWords(narration, names) -> { ids: [the objects named in full, in line order], text: 'the other words that may name one' }
//     names = [['security camera', 'security_camera_01'], ...]
const WORD = String.raw`[\p{L}\p{M}\p{N}]+(?:[-'’][\p{L}\p{M}\p{N}]+)*`;
const CLAUSE_END = /[.,;:!?।()\n–—]|\s-\s/;
const words = (text) => new Set(text.split(/\s+/).filter(Boolean));

const DENIES_BEFORE = words('nahi nahin mat नहीं मत'); // they stand after their word; the ones below stand before it
const DENIES_AFTER = words('not no never bina without cannot बिना');
const deniesAfter = (word) => DENIES_AFTER.has(word) || /n['’]t$/.test(word);
const FILLER = words('hi bhi hai hain tha thi the to toh bilkul koi kisi ki zaroorat zarurat need a an any this that ye yeh ही भी है हैं कोई किसी');
const PLACE = words('pe par mein me se ko पे पर में से को'); // "laptop pe nahi" at the end of a clause; "laptop pe nahi chalega" denies the running
const JOINS = words('ya aur or and या और');
const OF = words('ke kiye के किए');
// The word after nahi or mat with which the thing itself is denied ("software nahi chahiye", "tool mat lo"); any other denies what is done: "parcel nahi aaya", "password mat do".
const OF_THE_THING = /^(?:ho|hoga|hogi|hota|hoti|hote|chahiye|lagta|lagti|lagega|lo|lena|lein|lijiye|kharid.*|use|install|download|kar.*|kiya|हो|होगा|होता|होती|चाहिए|लो|लेना|कर.*)$/;

const OPENS = /^(?:khol(?:o|iye|iyega|en|ein)|daba(?:o|iye|iyega|yein)|खोलो|खोलिए|खोलें|दबाओ|दबाइए|दबाएं)$/;
const OPEN_STEM = /^(?:khol|daba|खोल|दबा)$/;
const PRESS = words('open press tap click');
const DOES = /^(?:karo|kariye|karein|karen|kijiye|lo|lein|lijiye|do|dein|dijiye|dekho|dekhiye|dekhein|करो|करें|कीजिए|लो|दो|देखो)$/;
const THEN = words('kar ke कर के'); // "khol kar dekho", "click kar do" are orders; "click kar diya" tells what happened
const GOES = /^(?:jao|jaiye|jayein)$/;
const LEADS = words('now then just please and ab phir');
const NOT_AN_ORDER = /^(?:source|weights?|models?|book|ai|matlab|hai|release|conference)$/; // "Open source software hai"
const BY_HAND = words('parcel laptop shop notebook toolbox'); // opened with the hands, not on a screen
const QUOTED = /^wal[aei]$/; // "link kholo wali jaldbaazi" speaks of an order, it gives none

const at = (clause, i) => clause[i]?.word ?? '';

/** The clause tells him to open or press something on a screen (and does not forbid it). */
function isScreenOrder(clause) {
  return clause.some(({ word }, i) => {
    const before = at(clause, i - 1), after = at(clause, i + 1);
    if (DENIES_BEFORE.has(before) || deniesAfter(before) || QUOTED.test(after)) return false;
    const does = DOES.test(THEN.has(after) ? at(clause, i + 2) : after);
    if (OPENS.test(word) || (OPEN_STEM.test(word) && does)) return !BY_HAND.has(before);
    if (GOES.test(word)) return (before === 'mein' || before === 'me') && !BY_HAND.has(at(clause, i - 2));
    return PRESS.has(word) && (does || (clause.slice(0, i).every((t) => LEADS.has(t.word)) && !NOT_AN_ORDER.test(after)));
  });
}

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
  if (deniesAfter(word)) return reach(clause, i, 1, filler);
  if (!DENIES_BEFORE.has(word)) return [];
  const after = at(clause, i + 1);
  const last = clause.slice(i + 1).every((t) => FILLER.has(t.word));
  const none = clause.findIndex((t, j) => j < i && (t.word === 'koi' || t.word === 'कोई')); // "koi software install nahi karna"
  return [...(!after || FILLER.has(after) || OF_THE_THING.test(after) ? reach(clause, i, -1, (w) => filler(w) || (last && PLACE.has(w))) : []), ...(none < 0 ? [] : reach(clause, none, 1, filler))];
}

const meant = (clause) => {
  if (isScreenOrder(clause)) return [];
  const denied = new Set(clause.flatMap((_, i) => deniedBy(clause, i)));
  return clause.filter((_, i) => !denied.has(i));
};

export function objectWords(narration, names) {
  const whole = names.map(([name]) => `${name.replace(' ', '[\\s-]+')}s?`).join('|');
  const line = narration.toLowerCase();
  const found = [...line.matchAll(new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${whole})(?![\\p{L}\\p{M}\\p{N}])|${WORD}`, 'gu'))];
  const ends = found.map((m) => m.index + m[0].length);
  const starts = found.map((m, i) => i === 0 || CLAUSE_END.test(line.slice(ends[i - 1], m.index)) || (found[i - 1][0] === 'toh' && !DENIES_BEFORE.has(m[0]))); // "scam se bachna hai toh Settings kholo"
  const tokens = found.map((m) => ({ word: m[0], id: names.find(([name]) => m[0].replace(/[\s-]+/, ' ').startsWith(name))?.[1] ?? null }));
  const firsts = starts.flatMap((start, i) => (start ? [i] : []));
  const left = firsts.flatMap((first, n) => meant(tokens.slice(first, firsts[n + 1])));
  return { ids: left.filter((t) => t.id).map((t) => t.id), text: left.filter((t) => !t.id).map((t) => t.word).join(' ') };
}
