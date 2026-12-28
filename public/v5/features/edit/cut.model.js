// What his press on words takes out of the video, or puts back. Whole sentences among the words go as sentences, the rest as words, and a clip or a card
// that stood on nothing but those words goes with them: ONE step for the server, which saves all of it or none, so one Undo takes it back. Pure and
// immutable; the server checks every command again.
import { toRanges } from './doc.model.js';
import { answerCommands } from './first.model.js';

const numbers = (a, b) => Array.from({ length: Math.abs(b - a) + 1 }, (_, k) => Math.min(a, b) + k);
const lineOf = (doc, i) => doc.lines[doc.words[i]?.line];

/** Whether a word is in the video. */
export const plays = (doc, i) => !doc.words[i].cut && lineOf(doc, i)?.kind === 'kept';
/** Whether a word was taken out: cut, or in a sentence that is left out. Speech nobody understood that still waits for his answer (`missed` 'open') was not: he can cut it with the words around it. */
export const isOut = (doc, i) => doc.words[i].cut || (lineOf(doc, i)?.kind === 'dropped' && lineOf(doc, i).missed !== 'open');

/**
 * The words he can take out or put back from one word to another, either way round: the measured ones of the sentences that
 * stand on the page (`seen(line)`). A false start is in no sentence.
 */
export const wordsIn = (doc, { from, to }, seen = () => true) => numbers(from, to).filter((i) => {
  const line = lineOf(doc, i);
  return Boolean(line) && line.kind !== 'retake' && !doc.words[i].est && seen(line);
});

const decide = (ids, out) => {
  if (ids.length === 1) return [{ type: 'line.decision', lineId: ids[0], decision: out ? 'drop' : null }];
  return answerCommands(out ? { drop: ids } : { keep: ids });
};

/**
 * The step that takes the chosen words out (`out` true) or puts them back:
 * { out, count: { lines (whole sentences), words (single words beside them) }, changed: [word], commands,
 *   with: { inserts, effects, lines } (what goes out along with the words: `lines` for their captions) }; null when they are that way already.
 */
export function stepOf(doc, chosen, out) {
  const changed = chosen.filter((i) => (out ? !isOut(doc, i) : !plays(doc, i)));
  if (!changed.length) return null;
  const now = new Set(changed);
  // A sentence can stand on the page in two pieces (another telling lies inside it): it is whole with both of them.
  const wordsOf = (id) => doc.lines.flatMap((l) => (l.id === id ? l.words : []));
  // a word whose time was not measured cannot be cut alone, so it goes with the last one that can be heard
  const leaves = (id) => wordsOf(id).every((i) => doc.words[i].cut || doc.words[i].est || now.has(i));
  const kindOf = (id) => doc.lines.find((l) => l.id === id).kind;
  const whole = new Set([...new Set(changed.map((i) => lineOf(doc, i).id))].filter((id) => (out ? leaves(id) : kindOf(id) === 'dropped')));
  const inWhole = (i) => whole.has(lineOf(doc, i)?.id);
  const beside = changed.filter((i) => !inWhole(i));
  const words = out ? beside : changed.filter((i) => doc.words[i].cut);
  const goes = (i) => isOut(doc, i) || now.has(i) || inWhole(i);
  const along = (list) => (out ? list.filter((x) => { const on = numbers(x.fromWord, x.toWord); return on.every(goes) && !on.every((i) => isOut(doc, i)); }) : []);
  const inserts = along(doc.inserts);
  return {
    out, changed,
    count: { lines: [...whole].filter((id) => !out || kindOf(id) === 'kept').length, words: beside.length },
    commands: [
      ...inserts.map((x) => ({ type: 'insert.clear', takeId: x.takeId, fromWord: x.fromWord })),
      ...(words.length ? [{ type: 'words.cut', takeId: doc.takeId, ranges: toRanges(words), cut: out }] : []),
      ...decide([...whole], out),
    ],
    with: { inserts, effects: along(doc.effects), lines: out ? doc.lines.filter((l) => whole.has(l.id)) : [] },
  };
}

const pointOf = (lineId) => lineId.slice(0, lineId.lastIndexOf(':'));
/**
 * What shows on a whole point of a recording that the step empties: its kind ('page', 'photo', ...), one for each point. It hangs on the point and on no
 * sentence of it, so it leaves the video with the last one (src/content/empty-points.js). A script video never loses a point like that.
 */
export function shotsOf(doc, pkg, step) {
  if (!step?.out || !doc.recording) return [];
  const going = new Set(step.with.lines.map((l) => l.id));
  const left = (l) => l.kind === 'kept' || l.missed === 'open';
  return (pkg?.scenes ?? []).filter((s) => {
    const mine = doc.lines.filter((l) => l.id && pointOf(l.id) === s.id && left(l));
    return (s.broll?.assetId || s.broll?.motion) && mine.length && mine.every((l) => going.has(l.id));
  }).map((s) => s.broll.kind);
}

/** A click on a word: out of the video, or back into it. */
export const toggleWord = (doc, i) => (doc.words[i] ? stepOf(doc, wordsIn(doc, { from: i, to: i }), !isOut(doc, i)) : null);

/**
 * Shift+click from word a (the one he clicked last) to word b: everything between becomes what a is now, so "click a word to
 * cut it, Shift+click further on" cuts it all. Worked out at the press, so "now" includes his click on a.
 */
export const rangeCommand = (doc, a, b, seen) => (doc.words[a] && doc.words[b] ? stepOf(doc, wordsIn(doc, { from: a, to: b }, seen), isOut(doc, a)) : null);
