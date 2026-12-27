// "Loose ends": a kept sentence that starts with "because of this" or "after that" while the sentence he said just
// before it, in the same take, is cut. A word rule only, so it stays a quiet note. Pure.
import { cleanWord, onlyFiller } from './first-edit-words.js';
import { fitsWords } from './word-times.js';

const LEANING = [
  /^(?:But |और |तो |पर |लेकिन |मगर )?(?:उससे|उस से|इससे|इस से|उसके बाद|इसके बाद|उसके लिए|इसके लिए|इसलिए|इसलिये|दूसर|तीसर)/i,
  /^(?:but |aur |toh |to |par |lekin |magar )?(?:(?:usse|isse|uske baad|iske baad|uske liye|iske liye|isliye)\b|doosr|dusr|teesr|tisr)/i, // hinglish-ok: the words the rule looks for in what he said
];
const EPS = 0.01;

/** The leaning words the sentence starts with, to the end of the last one ("दूसर" reads "दूसरा"), or null. */
function leaningStart(text) {
  const said = String(text ?? '').trim();
  const found = LEANING.map((rule) => rule.exec(said)).find(Boolean);
  if (!found) return null;
  const rest = said.slice(found[0].length).search(/[\s,.?!।]/);
  return rest < 0 ? said : said.slice(0, found[0].length + rest);
}

/** The sentence's words without the ones he cut; its own text when no word of it is cut. */
function keptText(line, wordCuts, words) {
  const ranges = (wordCuts?.find((c) => c.takeId === line.takeId)?.ranges ?? []).filter((r) => words && fitsWords(words, r.firstWord, r.lastWord, r.from, r.to));
  if (!ranges.length) return line.text;
  const mine = words.map((w, i) => ({ w, i })).filter(({ w }) => w.start >= line.start - EPS && w.end <= line.end + EPS);
  const kept = mine.filter(({ i }) => !ranges.some((r) => i >= r.firstWord && i <= r.lastWord));
  return kept.length === mine.length ? line.text : kept.map(({ w }) => w.text).join(' ');
}

const says = (line) => !onlyFiller(String(line.text ?? '').split(/\s+/).map(cleanWord).filter(Boolean));

/** The sentence he said just before this one in the same take; a "haan, okay" between them is none. */
const saidBefore = (lines, line) => lines
  .filter((l) => l.takeId === line.takeId && (l.status === 'kept' || l.status === 'dropped') && l.start < line.start && says(l))
  .reduce((best, l) => (!best || l.start > best.start ? l : best), null);

/**
 * [{ lineId, word, cutLineId }] in the order of the video. plan: takePlan (lines, tellings, wordCuts);
 * wordsByTake: { [takeId]: [{ text, start, end }] }, needed only for takes with cut words.
 */
export function looseEnds(plan, wordsByTake = {}) {
  const lines = plan?.lines ?? [];
  const oneThing = (a, b) => (plan.tellings ?? []).some((g) => g.some((t) => t.lineId === a) && g.some((t) => t.lineId === b));
  return lines.flatMap((line, i) => {
    if (line.status !== 'kept' || !line.takeId) return [];
    const word = leaningStart(keptText(line, plan.wordCuts, wordsByTake[line.takeId]));
    const cut = word && saidBefore(lines, line);
    if (cut?.status !== 'dropped') return [];
    // Nothing is lost when what was cut is said by this sentence itself, or by the one that now stands before it.
    const standing = lines.slice(0, i).findLast((l) => l.status === 'kept');
    if (oneThing(cut.id, line.id) || (standing && oneThing(cut.id, standing.id))) return [];
    return [{ lineId: line.id, word, cutLineId: cut.id }];
  });
}
