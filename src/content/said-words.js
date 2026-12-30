// What the video of his takes still says: its kept sentences without the words he cut, trimmed or marked "do not use". The one calculation for
// every question to an AI: the suggestions (edit-propose/inputs.js), the chat, the picture plan and a Riso reel (his-words.js). Pure: the
// package and the heard words of the takes are given. When it is not sure which words are left (his words were heard again since the edit), it
// says so (`unsure`) and nothing may be sent: a sentence's saved text still holds the words he took out, so it is never used to guess.
import { AppError } from '../core/errors.js';
import { tokensOf } from '../edit/tokens.js';
import { romaniseText } from '../media/romanise.js';
import { fitsWords, isCutIn, wordCutsOf } from './edit-words.js';
import { waitsForFirstEdit } from './recording-package.js';

const SAME_EDGE = 0.15; // s: a sentence starts and ends with a word; farther off than this, the take's words are not the ones it was made of
const MARK_MARGIN = 0.5; // s: his "do not use" marks are on the file's clock, the words a little beside it

const UNSURE = 'The app is not sure which of your words this edit leaves out: they were written again since. Nothing was sent to the AI.';

const mid = (w) => (w.start + w.end) / 2;
const within = (w, { start, end }) => mid(w) >= start && mid(w) <= end;
const touches = (w, { from, to }) => w.start < to && w.end > from;
/** Is this word in a part of its take that he marked "do not use"? `marked`: those parts, or nothing. */
export const isMarked = (w, marked) => (marked ?? []).some((r) => touches(w, { from: r.from - MARK_MARGIN, to: r.to + MARK_MARGIN }));
const joined = (words) => words.map((w) => w.text).join(' ');

/**
 * One take: which of its words are left, and which words a sentence is made of. `take`: { words, trimWords?, exact?, marked? }, or undefined.
 * `exact`: the words on their exact times, for what he took out alone: a word is out when it is on either clock, whichever one the video is cut on.
 * With parts marked and exact times that are not of these words, it is not sure which ones he meant.
 */
function readTake(plan, takeId, take, windows, out) {
  const words = take?.words ?? [];
  const clocks = take?.trimWords?.length === words.length ? [words, take.trimWords] : [words]; // a trim reads the aligned times, a word cut the heard ones
  const cuts = wordCutsOf(plan, takeId);
  const isCut = isCutIn(cuts);
  const marked = take?.marked ?? [];
  const ranges = (plan.takeExcludes ?? []).filter((x) => x.takeId === takeId).flatMap((x) => x.ranges);
  const at = (i, test) => clocks.some((clock) => test(clock[i]));
  const sure = !take?.exact || take.exact.length === words.length;
  const outClocks = take?.exact && sure ? [...clocks, take.exact] : clocks;
  const isOut = (i) => isCut(i) || outClocks.map((clock) => clock[i]).some((w) => isMarked(w, marked) || ranges.some((r) => touches(w, r)) || out.some((o) => within(w, o)));
  const isMadeOf = (line) => clocks.some((clock) => {
    const inside = clock.filter((w) => within(w, line));
    return inside.length > 0 && Math.abs(inside[0].start - line.start) <= SAME_EDGE && Math.abs(inside.at(-1).end - line.end) <= SAME_EDGE;
  });
  return {
    unsure: (!sure && marked.length > 0) || cuts.some((r) => !fitsWords(words, r.firstWord, r.lastWord, r.from, r.to)),
    isMadeOf,
    keeps: (i) => i < words.length && !isOut(i) && at(i, (w) => windows.some((r) => within(w, r))),
    of: (line) => words.flatMap((w, i) => (at(i, (x) => within(x, line)) ? [{ ...w, out: isOut(i) }] : [])),
  };
}

const UNREAD = /[^a-z0-9\s]/u;
const letters = (text) => text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');
/** tokensOf, but a word with letters or numbers that it cannot read, and would drop, stays as it is written: it is said only where it is written so. */
const saidTokens = (text) => String(text ?? '').normalize('NFC').split(/\s+/).flatMap((word) => (UNREAD.test(letters(romaniseText(word))) ? [letters(word)] : tokensOf(word)));
const run = (tokens) => ` ${tokens.join(' ')} `;

/** says(text): do these texts ([{ text }]) say this, word after word? A text without a word says nothing that was said. */
function saysIn(texts) {
  const all = run(saidTokens(texts.map((t) => t.text).join(' ')));
  return (text) => { const words = saidTokens(text); return words.length > 0 && all.includes(run(words)); };
}
// Too small to tell a sentence by: two of them side by side are in any text.
const SMALL = new Set(saidTokens('hai hain tha thi hoon mein par aur phir toh bhi kya kab yeh woh koi kuch liye the and for with this that you your are is in on of to')); // hinglish-ok: small words of a script (matching, not UI)
/** The words of a text that carry it, each with the one after it: ['gupt daam', ...]. The small words between them are passed over. */
function pairsOf(text) {
  const carry = saidTokens(text).filter((w) => /\p{N}/u.test(w) || (w.length > 2 && !SMALL.has(w)));
  return carry.slice(1).map((w, i) => `${carry[i]} ${w}`);
}
/** The same of the script of a video. */
export const scriptSays = (pkg) => saysIn(pkg.scenes.map((s) => ({ text: s.narration })));

/**
 * { unsure, lines, keeps, shows }, or null for a video that is not made from takes.
 * lines: its sentences as they may be told to an AI, [{ ...line, text, whole, same }] (whole: nothing was taken out of it; same: and his take still
 * says its text, so his words were not written anew since); null when it was planned
 * point by point. A sentence he left out is not in them; one that no take says is, in a video from a script. keeps(takeId, i): is word i of a
 * take still in the video? shows(text): is this caption made only of what it says? `spoken`: the
 * sentences are his own words, not a script.
 */
export function keptSpeech(pkg, takes, { spoken }) {
  const plan = pkg?.takePlan;
  if (!plan) return null;
  const byLine = Array.isArray(plan.lines) && plan.lines.length > 0;
  const kept = byLine ? plan.lines.filter((l) => l.status === 'kept') : (plan.points ?? []).filter((p) => p.takeId);
  const left = byLine ? plan.lines.filter((l) => l.status === 'dropped' && l.takeId) : (plan.points ?? []).flatMap((p) => (p.drop ?? []).map((d) => ({ ...d, takeId: p.takeId })));
  const reads = new Map([...new Set(kept.map((x) => x.takeId))].map((id) => {
    const mine = (x) => x.takeId === id;
    return [id, readTake(plan, id, Object.hasOwn(takes, id) ? takes[id] : undefined, kept.filter(mine), left.filter(mine))];
  }));
  const told = byLine ? plan.lines.flatMap((line) => {
    if (line.status !== 'kept') return line.status === 'missing' && !spoken ? [{ ...line, whole: true, same: true }] : [];
    const words = reads.get(line.takeId).of(line);
    const whole = words.every((w) => !w.out);
    const same = whole && (!spoken || run(saidTokens(line.text)) === run(saidTokens(joined(words))));
    return [{ ...line, whole, same, text: whole && !spoken ? line.text : joined(words.filter((w) => !w.out)) }];
  }) : null;
  const shown = [told ?? pkg.scenes.map((s) => ({ text: s.narration })), kept.map((x) => ({ text: joined(reads.get(x.takeId).of(x).filter((w) => !w.out)) }))].map(saysIn);
  return {
    unsure: [...reads.values()].some((t) => t.unsure) || (byLine && kept.some((l) => !reads.get(l.takeId).isMadeOf(l))),
    lines: told,
    keeps: (takeId, i) => reads.get(takeId)?.keeps(i) ?? false,
    shows: (text) => shown.some((says) => says(text)),
  };
}

/**
 * keptSpeech, refused when it is not sure what is left, or when the plan cannot be read at all. Nor is it sure of his own sentences when no plan
 * says which of them he left out (planned point by point, or made anew since); a recording still without its first edit holds no word of his.
 */
export function sureSpeech(pkg, takes, { spoken }) {
  let speech = { unsure: true };
  try { speech = keptSpeech(pkg, takes, { spoken }); } catch { /* a plan that cannot be read: not sure */ }
  if (speech?.unsure || (spoken && !speech?.lines && !waitsForFirstEdit(pkg))) throw new AppError('words_unsure', UNSURE, { status: 409, hint: 'Press "Choose the takes again" in Your takes, then ask again.' });
  return speech;
}

/** What a point still says, from the lines of `keptSpeech`. */
export const narrationOf = (lines, sceneId) => lines.filter((l) => l.sceneId === sceneId).map((l) => l.text).filter(Boolean).join(' ');

/**
 * What a video from a script still says, when lines of it were left out or cut: { narration(scene), isGone(text) }. `lines`: those of keptSpeech.
 * A point tells its lines that are whole. One whose text is not its lines was written anew since, and is told as it is; but with a sentence of it
 * that he left out still in there, it is not sure what is left, and it tells nothing. isGone: does this text (on the screen, in a name) say a
 * sentence he left out, or a part of one, and nothing that he kept? Two words of it side by side in a longer text are a part, unless he kept them in
 * another sentence; one word alone is not.
 */
export function keptScript(pkg, lines) {
  const whole = lines.filter((l) => l.whole);
  const keptSays = saysIn(whole);
  const gone = pkg.takePlan.lines.filter((l) => !whole.some((w) => w.id === l.id) && saidTokens(l.text).length > 0 && !keptSays(l.text)); // one he says twice and keeps once stays
  const holds = (text, those) => { const said = run(saidTokens(text)); return those.some((l) => said.includes(run(saidTokens(l.text)))); };
  const narration = (s) => {
    if (narrationOf(pkg.takePlan.lines, s.id) === s.narration) return narrationOf(whole, s.id);
    return holds(s.narration, gone.filter((l) => l.sceneId === s.id)) ? '' : s.narration;
  };
  const stays = saysIn(pkg.scenes.map((s) => ({ text: narration(s) })));
  const isPart = (text) => gone.some((l) => saysIn([l])(text));
  const kept = new Set(pkg.scenes.flatMap((s) => pairsOf(narration(s))));
  const lost = new Set(gone.flatMap((l) => pairsOf(l.text)).filter((pair) => !kept.has(pair)));
  return { narration, isGone: (text) => !stays(text) && (holds(text, gone) || isPart(text) || pairsOf(text).some((pair) => lost.has(pair))) };
}
