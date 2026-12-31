// Pure: which other openings a video cut from his takes could have. "Result first": a later sentence of his that shows a result, says a number,
// turns the story or asks. "Straight in": the greeting or announcement at the start goes. Fixed rules, and nothing when nothing fits: what is
// strong in Hinglish his own ear knows, so he can also choose any sentence himself. The change itself: opening-move.js.
import { looseEnds } from '../edit/loose-ends.js';
import { DEFER_VALUE, LOOP, REHOOK, earlyValueIn, hookLengthCheck, showsResult } from '../qc/hook.js';
import { planMarker, shownText } from './caption-lines.js';
import { insideLine, isCutIn, wordCutsOf } from './edit-words.js';
import { leadOf } from './opening-lead.js';

const WORDS = Object.freeze({ min: 5, max: 18 });
/** A sentence whose start is taken off still says at least this many words. */
export const MIN_LEFT = 4;
// A first word that points to something said before: the sentence would sound cut off.
const POINTS_BACK = /^\P{L}*(?:aur|lekin|par|toh?|phir|fir|isliye|is ?ke baad|and|but|so|then|also|और|लेकिन|पर|तो|फिर|इसलिए|इसके बाद)(?![\p{L}\p{M}\p{N}'])/iu; // hinglish-ok: first words of a sentence
const ASKS = /\b(?:follow|subscribe|comment|link in bio|(?:like|share|save) kar(?:o|na|ein|en|iye|dena)?)\b|फॉलो|सब्सक्राइब|कमेंट/i; // hinglish-ok: calls to action
const COUNTED = /\b(?:step|number|point|part)\s*\d/i; // a number that only counts his points
const RANK = ['result', 'number', 'turn', 'question'];

export const pointsBack = (text) => POINTS_BACK.test(text);

/** The sentence the video opens with now, or undefined. */
export const firstLine = (pkg) => pkg.scenes.flatMap((s) => pkg.takePlan.lines.filter((l) => l.sceneId === s.id && l.status === 'kept'))[0];

/** The new name of every sentence when `lineId` goes to the start: a function id -> id. A sentence's id is its place, "point:sentence" (src/edit/lines.js). */
export function namesAfter(pkg, lineId) {
  const { takePlan: { lines }, scenes: [{ id: opening }] } = pkg;
  const from = lines.find((l) => l.id === lineId)?.sceneId;
  const others = (sceneId) => lines.filter((l) => l.sceneId === sceneId && l.id !== lineId).map((l) => l.id);
  const orders = [[opening, [lineId, ...others(opening)]], ...(from === opening ? [] : [[from, others(from)]])];
  const names = new Map(orders.flatMap(([sceneId, ids]) => ids.map((id, k) => [id, `${sceneId}:${k + 1}`])));
  return (id) => names.get(id) ?? id;
}

/** Whether the sentence he said right after this one leans on it ("isliye ..."): without it before, that one hangs. */ // hinglish-ok: the word the rule looks for
export function leaves(plan, lineId, wordsByTake) {
  const without = { ...plan, lines: plan.lines.map((l) => (l.id === lineId ? { ...l, status: 'dropped' } : l)) };
  return looseEnds(without, wordsByTake).some((x) => x.cutLineId === lineId);
}

function whyOf(text) {
  if (showsResult(text)) return 'result';
  if (earlyValueIn(text) && !COUNTED.test(text)) return 'number';
  if (REHOOK.test(text) || LOOP.test(text)) return 'turn';
  return text.includes('?') ? 'question' : null;
}

/** The sentences the video says, in its order: { id, sceneId, takeId, text: as he says it, words: [{ index, text }] }. What he cut is in neither. */
export function saidLines(pkg, wordsByTake) {
  const unsaidOf = planMarker(pkg.takePlan, wordsByTake);
  return pkg.scenes.flatMap((s) => pkg.takePlan.lines.filter((l) => l.sceneId === s.id && l.status === 'kept' && l.takeId)).map((line) => {
    const cut = isCutIn(wordCutsOf(pkg.takePlan, line.takeId));
    const words = (wordsByTake[line.takeId] ?? []).flatMap((w, index) => (insideLine(w, line) && !cut(index) ? [{ index, text: w.text }] : []));
    return { id: line.id, sceneId: line.sceneId, takeId: line.takeId, text: shownText(line.text, unsaidOf(line.text, line.id)), words };
  });
}

/** The later sentences that could go first, the best one first: [{ lineId, why }]. */
export function resultPicks(pkg, wordsByTake) {
  const asks = new Set(pkg.scenes.filter((s) => s.role === 'cta').map((s) => s.id));
  return saidLines(pkg, wordsByTake).slice(1).flatMap(({ id, sceneId, text, words }) => {
    const count = text.split(/\s+/).filter(Boolean).length;
    if (count < WORDS.min || count > WORDS.max || asks.has(sceneId) || ASKS.test(text) || pointsBack(text) || DEFER_VALUE.test(text) || leadOf(words.map((w) => w.text))) return [];
    const why = whyOf(text);
    return why && !leaves(pkg.takePlan, id, wordsByTake) ? [{ lineId: id, why }] : [];
  }).sort((a, b) => RANK.indexOf(a.why) - RANK.indexOf(b.why)); // a stable sort: the earliest of a kind stays first
}

/** The command that takes the first `count` said words of a sentence off the video: the sentence itself when they are all of it. */
export const cutOf = (line, count) => (count === line.words.length
  ? { type: 'line.decision', lineId: line.id, decision: 'drop' }
  : { type: 'words.cut', takeId: line.takeId, ranges: [{ firstWord: line.words[0].index, lastWord: line.words[count - 1].index }], cut: true });

/** The cut that takes the greeting or announcement off the start, as the command that makes it, or null. */
export function straightCut(pkg, wordsByTake) {
  const [first, second] = saidLines(pkg, wordsByTake);
  const lead = first && leadOf(first.words.map((w) => w.text));
  if (!lead || (lead.words === first.words.length ? !second : first.words.length - lead.words < MIN_LEFT)) return null;
  return cutOf(first, lead.words);
}

/**
 * What he should know about an opening: codes, the page has the sentences. seconds: how long he says its first sentence; hidden: a clip covers its
 * start; left: the sentence after the one that moved leans on it.
 */
export function adviceOf({ text, words }, { seconds, hidden, left }) {
  const lead = leadOf(words.map((w) => w.text));
  const codes = {
    greeting: lead?.kind === 'greeting',
    long: hookLengthCheck({}, { seconds, line: text }).status === 'warn',
    late: lead?.kind === 'announcement' || (DEFER_VALUE.test(text) && !earlyValueIn(text)),
    pointsBack: pointsBack(text),
    leaves: left,
    hidden,
  };
  return Object.keys(codes).filter((code) => codes[code]);
}
