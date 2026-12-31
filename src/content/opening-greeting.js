// Pure: "Skip the greeting too", on the opening that puts the result first (editor command opening.use with skipGreeting): the greeting he starts with,
// and why it cannot be left out. Only the greeting goes: an announcement after it stays (that is what "Straight in" takes). The cut is the editor's own
// (line.decision for a sentence that is all greeting, words.cut for the first words of one), so one Undo brings everything back.
import { datesIn, numbersIn } from '../research/figures.js';
import { invalid } from '../core/errors.js';
import { cuesOf } from './caption-follow.js';
import { spans } from './edit-timeline.js';
import { MIN_LEFT, cutOf, saidLines } from './opening.js';
import { leadOf, pausesAfter } from './opening-lead.js';

const EPS = 0.001;

/** Why the greeting stays: a code for the page, and the sentence he reads. */
export const STAYS = Object.freeze({
  locked: 'You chose this sentence yourself, so its greeting stays.',
  answer: 'Your greeting sentence answers your hook, so it stays.',
  fact: 'Your greeting sentence holds a number or a date, so it stays.',
  insert: 'Something you put over the words is on your greeting. Take it off first.',
  caption: 'A caption you made is on your greeting. Change that caption first.',
  short: 'Too little of that sentence is left without your greeting.',
  last: 'Without your greeting, nothing would follow the first sentence.',
});
export const stays = (code) => invalid(STAYS[code], { opening: code });

/**
 * The sentences at the start that he greets with: [{ line: of saidLines(), count: how many of its first words are greeting }]. After the first one, the
 * first words of a sentence count only when he pauses after them: "Hello dosto." "Namaste London film ..." is not two greetings.
 */
function greetingAt(pkg, wordsByTake) {
  const found = [];
  for (const line of saidLines(pkg, wordsByTake)) {
    const count = leadOf(line.words.map((w) => w.text))?.greeting ?? 0;
    if (!count || (found.length && count < line.words.length && !pausesAfter(line.words[count - 1].text))) break;
    found.push({ line, count });
    if (count < line.words.length) break;
  }
  return found;
}

const isWhole = ({ line, count }) => count === line.words.length;
const holdsNumber = (text) => /\p{Nd}/u.test(text) || numbersIn(text, { counted: true }).length > 0 || datesIn(text).length > 0;

/** Whether something of his (an insert, a caption's anchor) stands on the stretch of the take that goes. */
function standsOn(pkg, wordsByTake, part) {
  const { line: { id, takeId, words }, count } = part;
  const whole = pkg.takePlan.lines.find((l) => l.id === id);
  const [from, to] = isWhole(part) ? [whole.start, whole.end] : [wordsByTake[takeId][words[0].index].start, wordsByTake[takeId][words[count - 1].index].end];
  return (x) => x.takeId === takeId && x.to > from + EPS && x.from < to - EPS;
}

const HIS = new Set(['Chosen in the editor', 'put back by you']); // why a sentence is in the video (edit-project.js line.take, story-plan.js lineDecision)
/** He was asked about the sentence and keeps it, or he chose its take or put it back himself. */
const keptByHim = ({ takePlan }, id) => (takePlan.marks ?? []).some((m) => m.lineId === id && m.kept) || takePlan.lines.some((l) => l.id === id && HIS.has(l.why));

/** Whether the line that answers his hook is in this sentence. */
function answersHook(pkg, { id, sceneId }) {
  const ref = pkg.hooks?.[pkg.recommendedHook ?? 0]?.answerRef;
  if (ref?.sceneId !== sceneId) return false;
  const at = spans(pkg.scenes.find((s) => s.id === sceneId)).find((s) => s.id === id);
  return Boolean(at) && ref.span[1] > at.from && ref.span[0] < at.to;
}

function reasonOf(pkg, wordsByTake, part) {
  const { line, count } = part;
  if (keptByHim(pkg, line.id)) return 'locked';
  if (isWhole(part) && answersHook(pkg, line)) return 'answer';
  if (isWhole(part) && holdsNumber([line.text, ...line.words.map((w) => w.text)].join(' '))) return 'fact';
  const onIt = standsOn(pkg, wordsByTake, part);
  if ((pkg.editSettings?.inserts ?? []).some(onIt)) return 'insert';
  if (cuesOf(pkg).some((c) => c.anchor && onIt(c.anchor))) return 'caption';
  return !isWhole(part) && line.words.length - count < MIN_LEFT ? 'short' : null;
}

/**
 * The greeting to leave out when the sentence `movedId` goes first: { parts, words: as he says them, code: why it stays, or null }; null when the
 * video does not start with one.
 */
export function greetingOf(pkg, wordsByTake, movedId) {
  const parts = greetingAt(pkg, wordsByTake);
  if (!parts.length) return null;
  const out = new Set([movedId, ...parts.filter(isWhole).map((p) => p.line.id)]);
  const code = parts.map((p) => reasonOf(pkg, wordsByTake, p)).find(Boolean) ?? (saidLines(pkg, wordsByTake).every((l) => out.has(l.id)) ? 'last' : null);
  return { parts, words: parts.flatMap(({ line, count }) => line.words.slice(0, count).map((w) => w.text)).join(' '), code };
}

/** The editor's own commands that take it off, once the sentences have their new names (`nameOf`). */
export const greetingCuts = ({ parts }, nameOf) => parts.map(({ line, count }) => cutOf({ ...line, id: nameOf(line.id) }, count));
