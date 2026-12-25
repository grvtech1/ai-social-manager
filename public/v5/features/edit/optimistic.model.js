// UI3 step 8 S3: what the screen shows the moment a word or a range is cut or kept, before the server has answered. Pure: (doc, command) -> a new doc.
// Only words.cut (cut true = cut, false = keep again) is predicted; every other command waits for the server as before. The cut-dependent parts of the document
// are worked out by doc.model.js withCuts (the same code that builds the document from a draft), and the checks a click already makes (a kept sentence, a
// measured word, not a whole sentence) are doc.model.js's. What the server would refuse comes back as the document it was, so a prediction never shows a
// change the server will not make. The server checks everything again and its answer always replaces the prediction.
import { withCuts, wholeLinesCut } from './doc.model.js';

export const MAX_CUT_RANGES = 100; // src/content/edit-words.js MAX_WORD_RANGES

const span = (from, to) => Array.from({ length: to - from + 1 }, (_, k) => from + k);
const runsOf = (set) => [...set].sort((a, b) => a - b).reduce((out, i) => {
  const last = out.at(-1);
  return last && i === last.lastWord + 1 ? [...out.slice(0, -1), { firstWord: last.firstWord, lastWord: i }] : [...out, { firstWord: i, lastWord: i }];
}, []);

/** The word indices a command names, or null when a range is not a plain range inside this take's words. */
function indicesOf(doc, ranges) {
  const ok = Array.isArray(ranges) && ranges.length > 0 && ranges.every((r) => Number.isInteger(r?.firstWord) && Number.isInteger(r?.lastWord) && r.firstWord >= 0 && r.lastWord >= r.firstWord && r.lastWord < doc.words.length);
  return ok ? new Set(ranges.flatMap((r) => span(r.firstWord, r.lastWord))) : null;
}

/** The document after `command`, as the server will give it; `doc` itself when the command is not predicted or the server would refuse it. */
export function predict(doc, command) {
  if (command?.type !== 'words.cut' || command.takeId !== doc.takeId || doc.stale) return doc;
  const named = indicesOf(doc, command.ranges);
  if (!named || [...named].some((i) => doc.words[i].est)) return doc;
  if (command.cut && [...named].some((i) => doc.lines[doc.words[i].line]?.kind !== 'kept')) return doc; // cut only words inside a kept sentence
  const was = new Set(doc.words.filter((w) => w.cut).map((w) => w.i));
  const now = new Set(was);
  for (const i of named) { if (command.cut) now.add(i); else now.delete(i); }
  const runs = runsOf(now);
  if (runs.length > MAX_CUT_RANGES) return doc;
  if (runs.some((r) => !(doc.words[r.lastWord].end > doc.words[r.firstWord].start))) return doc; // a cut with no length
  if (command.cut) {
    const buried = doc.inserts.some((x) => span(x.fromWord, x.toWord).every((i) => now.has(i)) && !span(x.fromWord, x.toWord).every((i) => was.has(i)));
    if (buried || wholeLinesCut(doc, named).length) return doc;
  }
  return withCuts(doc, runs);
}
