// The timeline of a reel -> its shots (one a line, two for a long line), what each shot is for, and which spoken word a thing lands on.
// All of it is the code's own choice: the AI only fills these shots (card.js). Pure functions of their arguments.

import { breakCost, losesNot } from './phrases.js';

// the engine's own shot times (shots.js in the pack): a cut sits on the 0.2 s grid, just before the word
const GRID = 0.2, LEAD = 0.1, SPLIT_LEAD = 0.35;
const onGrid = (t) => Math.max(0, Math.floor((t - LEAD) / GRID + 1e-6) * GRID);

const SPLIT_LINE_S = 3.4, SPLIT_WORDS = 6; // a line this long gets two shots
const MIN_SHOT_S = 1.2;
const CLOSE_EVERY_S = 9;
const NUMBER_FROM = 0.57, NUMBER_TO = 0.73; // the engine allows the one counting number at 55-75 % of the runtime
const COUNT_LEAD_S = 0.8; // a number counts up before its word
const PAYOFF_GAP_S = 0.45, PAYOFF_HOLD_S = 0.85; // a drawing's second moment: this long after its first, and before its cut (the engine asks for 0.3 + 0.5)
const READ_HOLD_S = 0.7; // a thing is finished this long before its cut (the engine asks 0.5)

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const bare = (w) => w.toLowerCase().replace(/^[^\p{L}\p{N}₹$]+|[^\p{L}\p{M}\p{N}%+#]+$/gu, '');
const asWritten = (w) => w.replace(/^[^\p{L}\p{N}₹$]+|[^\p{L}\p{M}\p{N}%+#?]+$/gu, '');

/** A number as it is written in the script, for a card that counts up to it; null for a year, 0, 1 or no number. */
export function numberIn(word) {
  const m = /^(₹|\$)?(\d{1,3}(?:,\d{2,3})+|\d{1,7})(\.\d)?(%|x)?[.,!?]*$/.exec(word);
  if (!m) return null;
  const [, prefix = '', whole, part = '', suffix = ''] = m;
  const value = Number(whole.replace(/,/g, '') + part);
  const isYear = !prefix && !suffix && !part && value >= 1900 && value <= 2100;
  return value < 2 || isYear ? null : { prefix, value, decimals: part ? 1 : 0, suffix };
}

/** The line's words, in a row, that `asked` names, in the line's own spelling; null when the line does not say them in a row, or means something else with the next word. */
export function screenWords(lineText, asked) {
  const line = lineText.split(/\s+/);
  const want = String(asked).split(/\s+/).map(bare).filter(Boolean);
  const from = want.length === 0 ? -1 : line.findIndex((_, i) => want.every((w, k) => bare(line[i + k] ?? '') === w));
  if (from < 0) return null;
  if (losesNot(line, from, from + want.length)) return null;
  const run = line.slice(from, from + want.length);
  const inner = run.slice(0, -1);
  if (inner.some((w) => /[.?!।:;]["')]*$/.test(w))) return null; // two sentences are not one phrase
  const comma = (w) => /,["')]*$/.test(w);
  const partEnds = from + want.length === line.length || /[.?!।:;,]["')]*$/.test(run.at(-1));
  if (inner.some(comma) && !partEnds) return null; // "test kar, decide kar" is a phrase, "chatbot, nayi" is not
  return [...inner.map((w) => asWritten(w).replace(/\?$/, '') + (comma(w) ? ',' : '')), asWritten(run.at(-1))].join(' ');
}

/** A line's words; `key` = the regex the card names the word by (the engine takes the line's first match, so a repeat has none). */
function lineWords(timeline, n) {
  const words = timeline.words.filter((w) => w.line === n);
  const first = (w) => words.findIndex((x) => x.w.toLowerCase() === w.toLowerCase());
  return words.map(({ w, s }, i) => ({ w, t: s, key: first(w) === i ? `^${escapeRe(w)}$` : null }));
}

/** The index of the word a long line's second shot starts on, or null: after a sentence, else after a comma, else the middle (between two phrases when it can).
 *  The last line is cut only where it asks for a comment: the reel ends on the comment card. */
function cutOf(words, s, e, isLast) {
  if (e - s < SPLIT_LINE_S || words.length < SPLIT_WORDS) return null;
  const rank = (prev, next) => (/[.?!।]["')]*$/.test(prev) ? 0 : /[,;:]$/.test(prev) ? 1 : 2 + breakCost(prev, next));
  const middle = (s + e) / 2;
  const places = words.map((w, i) => ({ i, at: onGrid(w.t - SPLIT_LEAD), w }))
    .filter(({ i, at, w }) => i >= 2 && w.key && (!isLast || /^comment/i.test(bare(w.w))) && at - s >= MIN_SHOT_S && e - at >= MIN_SHOT_S)
    .map(({ i, at }) => ({ i, rank: rank(words[i - 1].w, words[i].w), far: Math.abs(at - middle) }));
  return places.sort((a, b) => a.rank - b.rank || a.far - b.far)[0]?.i ?? null;
}

function shotsOfLine(timeline, i) {
  const { lines, dur } = timeline;
  const { n, text } = lines[i];
  const s = i === 0 ? 0 : onGrid(lines[i].s);
  const e = i === lines.length - 1 ? dur : onGrid(lines[i + 1].s);
  const words = lineWords(timeline, n);
  const cut = cutOf(words, s, e, lines.length > 1 && i === lines.length - 1);
  if (cut === null) return [{ id: `${n}a`, line: n, text, s, e, words }];
  const at = onGrid(words[cut].t - SPLIT_LEAD);
  return [
    { id: `${n}a`, line: n, text, s, e: at, words: words.slice(0, cut) },
    { id: `${n}b`, line: n, text, s: at, e, words: words.slice(cut), cut: words[cut].key },
  ];
}

function numberOf(shot, dur) {
  const fits = (w) => w.key && w.t >= dur * NUMBER_FROM && w.t <= dur * NUMBER_TO && w.t - shot.s >= COUNT_LEAD_S && shot.e - w.t >= READ_HOLD_S;
  const hit = shot.words.find((w) => fits(w) && numberIn(w.w));
  return hit ? { ...numberIn(hit.w), key: hit.key } : null;
}

/** The shots in playing order: [{ id, line, text, s, e, words, cut?, role, number? }]; role = opener | ending | number | close | free. */
export function shotPlan(timeline) {
  const shots = timeline.lines.flatMap((_, i) => shotsOfLine(timeline, i));
  const inner = shots.slice(1, -1);
  const counted = inner.find((s) => numberOf(s, timeline.dur));
  let lastClose = 0;
  return shots.map((shot, i) => {
    if (i === 0) return { ...shot, role: 'opener' };
    if (i === shots.length - 1) return { ...shot, role: 'ending' };
    if (shot === counted) return { ...shot, role: 'number', number: numberOf(shot, timeline.dur) };
    if (shot.s - lastClose < CLOSE_EVERY_S) return { ...shot, role: 'free' };
    lastClose = shot.s;
    return { ...shot, role: 'close' };
  });
}

/** The word a drawing's second moment (its payoff) comes on, when the first is at `at`; null when the shot is too short to show both. */
export function payoff(shot, at) {
  const first = at.word ? shot.words.find((w) => w.key === at.word).t : (shot.cut ? shot.s : shot.words[0]?.t ?? shot.s) + at.start; // the engine draws from the cut but its check counts from the line's first word: the later one
  const hit = shot.words.find((w) => w.key && w.t - first >= PAYOFF_GAP_S && shot.e - w.t >= PAYOFF_HOLD_S);
  return hit ? { word: hit.key } : null;
}

/** The time spec of a thing that should land on `wanted` and takes `dur` s: that word, or an earlier one when it would be read too late. */
export function landing(shot, wanted, dur, { after = null } = {}) {
  const from = after ? shot.words.findIndex((w) => w.key === after) + 1 : 0;
  const usable = shot.words.slice(from).filter((w) => w.key && w.t >= shot.s && w.t + dur <= shot.e - READ_HOLD_S);
  const asked = shot.words.find((w) => bare(w.w) === bare(String(wanted)));
  const hit = (asked && usable.findLast((w) => w.t <= asked.t)) || usable[0];
  return hit ? { word: hit.key } : { start: 0.1 };
}
