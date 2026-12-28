// UI3 step 8 S3: what the screen shows the moment words or sentences are cut, before the server has answered. Pure: (doc, command) -> a new doc.
// words.cut (cut true = cut, false = keep again) and a sentence left out (line.decision, lines.decision with 'drop') are predicted; every other command waits for
// the server as before. The cut-dependent parts of the document are worked out by doc.model.js withCuts (the same code that builds the document from a draft).
// What the server would refuse comes back as the document it was, so a prediction never shows a change the server will not make. The server checks
// everything again and its answer always replaces the prediction.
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

const pointOf = (lineId) => lineId.slice(0, lineId.lastIndexOf(':')); // a line's id is its place, "point:sentence" (src/edit/lines.js)

/**
 * The document without these sentences; `doc` itself when the server keeps one (the last of the video, or of its point in a script; one with a clip or a
 * card on it), and when some of their words would then stand in another sentence.
 */
function leftOut(doc, ids) {
  const going = doc.lines.filter((l) => l.kind === 'kept' && ids.includes(l.id));
  const goes = (l) => going.includes(l);
  const left = doc.lines.filter((l) => l.kind === 'kept' && !goes(l));
  const last = going.length > 0 && (doc.recording ? !left.length && !doc.others : going.some((l) => !left.some((x) => pointOf(x.id) === pointOf(l.id))));
  const inside = (i, l) => doc.lines[doc.words[i].line]?.id === l.id || doc.shared.includes(i);
  const covered = doc.inserts.some((x) => going.some((l) => span(x.fromWord, x.toWord).every((i) => inside(i, l))));
  const moves = going.some((l) => l.words.some((i) => doc.shared.includes(i)));
  if (last || covered || moves || !ids.every((id) => doc.lines.some((l) => l.id === id))) return doc;
  return withCuts({ ...doc, lines: doc.lines.map((l) => (ids.includes(l.id) ? { ...l, kind: 'dropped', ...(l.missed ? { missed: 'out' } : {}) } : l)) }, doc.cutRanges);
}

/** The document after `command`, as the server will give it; `doc` itself when the command is not predicted or the server would refuse it. */
export function predict(doc, command) {
  if (/^lines?\.decision$/.test(command?.type) && command.decision === 'drop' && !doc.stale) return leftOut(doc, command.lineIds ?? [command.lineId]);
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

/** Commands sent together are saved all or none: so they are shown. `doc` itself when one of them is not predicted. */
export function predictAll(doc, commands) {
  let shown = doc;
  for (const command of commands) {
    const next = predict(shown, command);
    if (next === shown) return doc;
    shown = next;
  }
  return shown;
}
