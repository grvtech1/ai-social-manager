// The two lists over his words on the Edit screen: what the app spelled another way than it heard (each can be put back), and
// what he should listen to (heard-check.js). Both are read from what each sentence shows now, on every read, and never saved: a
// word he corrected is on neither. A text of his own, a hidden caption and one that he should look at again are left alone.
import { bare } from '../edit/common-words.js';
import { headOf, phrase, tailOf } from '../edit/heard-finish.js';
import { changesIn, doubtKey, doubtsIn } from '../edit/heard-check.js';
import { standing, wordsOf } from '../edit/respelled.js';
import { cuesOf } from './caption-follow.js';
import { saidIn } from './caption-lines.js';
import { isRecordingOrigin, typedFor } from './recording-origin.js';
import { keptTakeWords } from './caption-words.js';
import { saidFine, twoWays, wordPairs } from './word-fixes.js';

const HIS = 'his'; // a word he wrote himself is never doubted

const phraseText = (text) => text.slice(headOf(text).length, text.length - tailOf(text).length || undefined);

/** The words `first`..`last` of a text written another way, their marks kept; a capital that opens them too. */
function withWords(shown, first, last, right) {
  const plain = phraseText(right);
  const opens = first === 0 && /^\p{Lu}\p{Ll}/u.test(phraseText(shown[0]));
  const put = `${headOf(shown[first])}${opens && plain ? plain[0].toUpperCase() + plain.slice(1) : plain}${tailOf(shown[last])}`;
  return [...shown.slice(0, first), put, ...shown.slice(last + 1)];
}

/** A few words round the place, to tell two readings apart: [before, the words, after]. */
const around = (shown, first, last, right) => [shown.slice(Math.max(0, first - 1), first).join(' '), right ?? phraseText(shown.slice(first, last + 1).join(' ')), shown.slice(last + 1, last + 3).join(' ')];

function changedIn(row, said, shown, at) {
  return changesIn(said).flatMap(({ firstWord, lastWord, heard, now }) => {
    const [first, last] = [at.get(firstWord), at.get(lastWord)];
    if (first === undefined || last === undefined || last - first !== lastWord - firstWord) return []; // he wrote it another way himself
    return [{ lineId: row.id, from: firstWord, to: lastWord, heard: phraseText(heard), now: phraseText(now), back: withWords(shown, first, last, heard).join(' ') }];
  });
}

function checksIn(row, said, shown, at, { typed, fine, two }) {
  const heardAt = new Map([...at].map(([i, j]) => [j, i]));
  const words = shown.map((text, j) => (heardAt.has(j) ? { ...said[heardAt.get(j)], text } : { text, was: HIS }));
  return doubtsIn(words, { typed, fine, two }).flatMap((d) => {
    const [from, to] = [heardAt.get(d.firstWord), heardAt.get(d.lastWord)];
    if (from === undefined || to === undefined) return [];
    const key = words.slice(d.firstWord, d.lastWord + 1).map((w) => bare(w.text)).join(' ');
    const rights = d.why === 'two' ? two.get(key) : d.rights ?? (d.right ? [d.right] : []);
    return [{
      lineId: row.id, from, to, at: [d.firstWord, d.lastWord], why: d.why, key: doubtKey(words, d), text: row.text, now: around(shown, d.firstWord, d.lastWord),
      offers: rights.filter((r) => phrase(r) !== key).map((r) => ({ text: withWords(shown, d.firstWord, d.lastWord, r).join(' '), words: around(shown, d.firstWord, d.lastWord, r) })),
    }];
  });
}

/**
 * { changed: [{ lineId, from, to, heard, now, back }], checks: [{ lineId, from, to, at, why, key, text, now, offers }] }: from, to: the
 * words he says in the sentence, by number (saidIn); back: the caption with what was heard; at: the words of `text` in doubt; now: the
 * doubtful words with their neighbours; offers: other readings, { text (the whole caption), words }. captionLines: captionLinesOf().
 */
export function wordLook(pkg, captionLines, wordsByTake, about = {}) {
  const plan = pkg.takePlan;
  const lineOf = new Map(plan.lines.map((l) => [l.id, l]));
  const rows = captionLines.lines.filter((r) => r.text && !r.hide && !r.check && (r.mark === undefined || r.fix)).map((row) => {
    const line = lineOf.get(row.id);
    const said = saidIn(plan, line, wordsByTake[line.takeId]);
    const shown = wordsOf(row.text);
    return { row, said, shown, at: new Map(standing(said.map((w) => w.text), shown)) };
  });
  return {
    changed: rows.flatMap(({ row, said, shown, at }) => changedIn(row, said, shown, at)),
    checks: rows.flatMap(({ row, said, shown, at }) => checksIn(row, said, shown, at, { typed: typedFor(pkg), ...about })),
  };
}

/** The two lists of a draft, or null for a video that has none of it: a script's own, or one whose captions are made by hand. */
export function heardWordsOf(db, contentId, pkg, captionLines) {
  if (!captionLines || !isRecordingOrigin(pkg) || cuesOf(pkg).length) return null;
  return wordLook(pkg, captionLines, keptTakeWords(db, pkg), { fine: saidFine(db, contentId), two: twoWays(wordPairs(db)) });
}
