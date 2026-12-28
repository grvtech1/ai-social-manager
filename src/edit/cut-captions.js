// Pure: a word he cuts (words.cut) is gone from the captions too. The captions are the script's words, and a word the
// recogniser missed keeps its place, so each line of the joined clip has to say which script words were CUT
// (`unsaid`, read by src/edit/captions.js).
//
// The rule: a script word is not shown only when the heard words it lines up with (or, when it was not heard, the two
// around it, inside one and the same cut) were cut by him and the join made that cut. In doubt it is shown: a word that
// is said and not shown is the worse fault.
import { lineUp, saidTexts, scriptWordsOf } from './captions.js';
import { tokenSim, tokensOf } from './tokens.js';
import { MIN_SIM } from './align.js';
import { fitsWords } from './word-times.js';
import { isUnheardLine } from './unheard.js';

/** A heard word is this line's when it starts within the line, give or take this (the captions' own margin). */
const EDGE = 0.05;

/**
 * The take's words of one told line, each with `cut`: null while it is said, else the number of the unbroken run of cut
 * words it is in. Cut means: inside a cut whose saved times are still its words' (else the join does not apply it), and
 * that no one piece of the clip plays from end to end (a cut the join could not make leaves the sound in). A piece that
 * runs a little into the cut only lets the word before it ring out.
 */
function heardOf(told, words, ranges, segments, shift) {
  const inClip = (r) => segments.some((s) => s.takeId === told.takeId && s.in <= r.from + shift + EDGE && s.out >= r.to + shift - EDGE);
  const made = ranges.filter((r) => fitsWords(words, r.firstWord, r.lastWord, r.from, r.to) && !inClip(r));
  let run = 0;
  let was = false;
  return words.map((w, i) => ({ w, i })).filter(({ w }) => w.start >= told.start - EDGE && w.start <= told.end + EDGE).map(({ w, i }) => {
    const gone = made.some((r) => i >= r.firstWord && i <= r.lastWord);
    if (gone && !was) run += 1;
    was = gone;
    return { text: w.text, start: w.start, end: w.end, cut: gone ? run : null };
  });
}

/** A script word he said twice and cut once lines up with the telling that is still in the clip. */
function preferSaid({ flat, tokens, pairs }, heard) {
  const said = (at) => heard[tokens[at].hi].cut === null;
  const taken = new Set(pairs.map((p) => p[1]));
  return [...pairs].sort((a, b) => a[0] - b[0]).reduce((done, [li, at], k, all) => {
    if (said(at)) return [...done, [li, at]];
    const after = done.length ? done.at(-1)[1] : -1;
    const before = all[k + 1]?.[1] ?? tokens.length;
    const other = tokens.findIndex((t, j) => j > after && j < before && !taken.has(j) && said(j) && tokenSim(flat[li].t, t.t) >= MIN_SIM);
    if (other < 0) return [...done, [li, at]];
    taken.add(other);
    return [...done, [li, other]];
  }, []);
}

/** [{ at, word }]: the words of `text` he never says. */
function unsaidOf(text, heard) {
  if (!heard.some((h) => h.cut !== null)) return [];
  const shown = scriptWordsOf(text);
  const lined = lineUp(shown, heard);
  const cuts = shown.map(() => []);
  for (const [li, at] of preferSaid(lined, heard)) cuts[lined.flat[li].wi].push(heard[lined.tokens[at].hi].cut);
  const unsaid = (i) => {
    if (cuts[i].length) return cuts[i].every((c) => c !== null);
    const left = cuts.slice(0, i).findLast((c) => c.length);
    const right = cuts.slice(i + 1).find((c) => c.length);
    if (!left || !right) return false;
    const both = [...left, ...right];
    return both[0] !== null && both.every((c) => c === both[0]);
  };
  return shown.flatMap((word, at) => (unsaid(at) ? [{ at, word }] : []));
}

const everyWord = (text) => scriptWordsOf(text).map((word, at) => ({ at, word }));

/**
 * The joined clip's lines, each with `unsaid` ([] when nothing of it was cut). Without word cuts the SAME list comes
 * back, and a line that already has `unsaid` is left as it is. A line that nobody understood (src/edit/unheard.js) shows
 * none of its words, cuts or not. told: the lines on their takes' own clock ([{ id, takeId, start, end }]: the join's
 * story, or the take plan); wordsByTake: the takes' saved words; segments and shifts:
 * the clip's cut geometry (file clock).
 */
export function markUnsaid(given, { told = [], wordCuts, wordsByTake = {}, segments, shifts = {} }) {
  const lines = given.some((l) => isUnheardLine(l.text)) ? given.map((l) => (isUnheardLine(l.text) ? { ...l, unsaid: everyWord(l.text) } : l)) : given;
  if (!wordCuts?.length || !segments?.length) return lines;
  return lines.map((line) => {
    if (line.unsaid) return line;
    const at = told.find((l) => l.id === line.id && l.takeId);
    const words = at ? wordsByTake[at.takeId] : null;
    const ranges = at ? wordCuts.find((x) => x.takeId === at.takeId)?.ranges : null;
    return { ...line, unsaid: words && ranges && line.text ? unsaidOf(line.text, heardOf(at, words, ranges, segments, shifts[at.takeId] ?? 0)) : [] };
  });
}

/**
 * A point's pop-ups without those that would put a word he cut on the screen (a list's steps are its own text, they
 * stay). A word he also says elsewhere in the point is no cut word. Without cuts the same list comes back.
 */
export function beatsSaid(beats, lines, sceneId) {
  const mine = lines.filter((l) => l.sceneId === sceneId);
  const cut = new Set(mine.flatMap((l) => (l.unsaid ?? []).flatMap((u) => tokensOf(u.word))));
  if (!cut.size) return beats;
  for (const t of mine.flatMap((l) => saidTexts(l.text, l.unsaid)).flatMap(tokensOf)) cut.delete(t);
  return beats.filter((b) => b.kind === 'check' || !tokensOf(`${b.word} ${b.text}`).some((t) => cut.has(t)));
}
