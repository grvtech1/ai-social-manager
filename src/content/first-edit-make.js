// The heavy, pure steps of the first edit (recording-start.js): which takes one video holds, the package made of them,
// and whether a newer take says some lines again. A very long talk takes seconds, so they also run on a thread of
// their own (first-edit.worker.js). Nothing here reads the database; inputs are never changed.
import { MIN_SCENES, crowded, fitsOneVideo, isTooLong, packageFromRecording, packageFromTakes } from './recording-package.js';
import { firstEdit } from '../edit/first-edit.js';
import { askedLess, shortVersion } from '../edit/short-version.js';
import { sentencesFromWords } from '../edit/transcript-sentences.js';

const TOO_LONG_TOGETHER = 'together they are too long';
const TOO_MANY_CUTS = 'too many cut sentences would come one after another. Say what you miss in a short new take';

/**
 * The newest takes one video holds whole, and what to tell him about the others; null when not even the newest fits.
 * Decided by the rules alone, so the free AI is asked about the same takes.
 */
export function fitting({ pkg, takes }) {
  let why = TOO_LONG_TOGETHER;
  for (let from = 0; from < takes.length; from += 1) {
    const some = takes.slice(from);
    const edit = firstEdit({ takes: some });
    if (!fitsOneVideo(pkg, { takes: some, edit })) {
      why = crowded({ takes: some, edit }) ? TOO_MANY_CUTS : TOO_LONG_TOGETHER;
      continue;
    }
    const left = from ? `${from === 1 ? 'The first take is' : `The first ${from} takes are`} not in: ${why}` : null;
    return { takes: some, edit, left };
  }
  return null;
}

/** A take too long to be cut by itself: every sentence of it in, or the beginning that one video holds. */
function uncut(pkg, { id, words }) {
  let sentences = sentencesFromWords(words);
  let left = 'Too long to cut by itself: every sentence of your last take is in';
  for (;;) {
    try {
      return { next: packageFromRecording(pkg, { takeId: id, words, sentences }), left };
    } catch (err) {
      if (!isTooLong(err) || sentences.length <= MIN_SCENES) throw err;
      sentences = sentences.slice(0, Math.floor(sentences.length * 0.9));
      left = 'The end of your recording is not in: it is too long for one video';
    }
  }
}

/** The first edit with its short version, as the free AI's answer makes them. */
function editBy(answer, takes, rate) {
  const edit = firstEdit({ takes, answer });
  const short = shortVersion({ takes, lines: edit.lines, groups: edit.groups, answer, rate });
  if (!short) return edit;
  const lines = askedLess(edit.lines, short);
  return { ...edit, lines, short: short.failed ? short : { ...short, out: short.out.filter((o) => lines[o.at].state !== 'out') } };
}

/** The first edit of the takes that fit, as { next, left }; `answer`: what the free AI said, or null; `rate`: short-version.js shortRate(). */
export function makeFirstEdit({ pkg, takes, answer = null, rate }) {
  const fit = fitting({ pkg, takes });
  if (!fit) return uncut(pkg, takes.at(-1));
  const made = (edit) => ({ next: packageFromTakes(pkg, { takes: fit.takes, edit }), left: fit.left });
  if (!answer) return made(fit.edit);
  const edit = editBy(answer, fit.takes, rate);
  // With what the AI cut the points may no longer fit, where the full version, or the rules' own edit, does.
  const ways = [...(edit.short?.opens ? [edit, { ...edit, short: { ...edit.short, opens: false } }] : [edit]), fit.edit];
  for (const way of ways.slice(0, -1)) {
    try {
      return made(way);
    } catch (err) {
      if (!isTooLong(err)) throw err;
    }
  }
  return made(ways.at(-1));
}

/** What to tell him when a take newer than those his lines use says some of them again; null when none does. */
export function newTelling({ pkg, takes }) {
  const used = new Set((pkg.takePlan?.lineChoices ?? []).map((c) => c.takeId));
  const last = takes.findLastIndex((t) => used.has(t.id));
  const fresh = new Set(last < 0 ? [] : takes.slice(last + 1).map((t) => t.id));
  if (!fresh.size) return null;
  const edit = firstEdit({ takes });
  const isNew = (i) => fresh.has(edit.lines[i].takeId);
  const n = edit.groups.filter((g) => g.some(isNew) && !g.every(isNew)).length;
  return n ? `New take: ${n} line${n === 1 ? ' has' : 's have'} a new telling.` : null;
}
