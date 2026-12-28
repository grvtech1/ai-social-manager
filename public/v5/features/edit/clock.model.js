// App v5 P1C (PR C4): the clock of the Edit screen: where things stand in the video after the cuts. Pure. There is one clock. The join's own plan makes it
// (plan.model.js planClock); until that is there, and between a change and its answer, it is an estimate (outputClock) and the screen says "about". Its shape, frozen:
//   { starts, ends: where each word stands in the video, null for a word that is not in it; end: the length; pace, rates: each word's speed;
//     pieces: [{ from, to, at, rate, lead?, tail? }]: what the video plays of his recording, in its order: second `from` to second `to` at second `at` of the
//     video (lead, tail: seconds more before and after them, plan.model.js); about: true for an estimate }
import { STRINGS, fmt } from '../../strings/en.js';
import { PROMISE } from '../../strings/en.verdict.js';
import { promisedSeconds } from '../../../js/series-promise.js';

const LONG = Object.freeze({ long: 0.8, keep: 0.3 }); // src/edit/cut.js RULES.face
const SHORT = Object.freeze({ from: 0.36, keep: 0.22 }); // src/edit/cut.js TIGHT_RULES.face

/**
 * The join's pauses over his face, scaled by his pause scale (0.6 to 1.4; anything else = 1), as src/edit/cut.js scaledRules: a pause over `from` seconds (with no
 * `from`: over `long`) is made `keep` long. rule: 'tight' for a video from his recording (src/content/pause-rule.js). `long` is what the text calls a long pause.
 */
export function pauseRules(scale = 1, rule = 'loose') {
  const n = Number(scale);
  const s = Math.min(1.4, Math.max(0.6, Number.isFinite(n) && n > 0 ? n : 1));
  return Object.freeze(rule === 'tight' ? { long: LONG.long * s, keep: SHORT.keep * s, from: SHORT.from * s } : { long: LONG.long * s, keep: LONG.keep * s });
}

/** His words as they follow each other in the video: the sentences in the order of the plan (a point he moved stands somewhere else than in his recording). */
export function videoOrder(doc, plan) {
  const nth = new Map((plan?.lines ?? []).map((l, n) => [l.id, n]));
  return doc.lines.filter((l) => l.kind === 'kept').sort((a, b) => nth.get(a.id) - nth.get(b.id)).flatMap((l) => l.words.map((i) => doc.words[i]));
}

/** Seconds of his recording heard between two words that follow each other in the video, and whether something is left out there. */
function between(words, prev, w, { long, keep, from = long }, breaks) {
  const gap = Math.max(0, w.start - prev.end);
  if (w.i === prev.i + 1 && gap <= from && !breaks?.has(w.i)) return { heard: gap, out: false };
  const after = (words[prev.i + 1]?.start ?? Infinity) - prev.end;
  const before = w.start - (words[w.i - 1]?.end ?? -Infinity);
  return { heard: Math.max(0, Math.min(after, before, keep)), out: true };
}

/** The parts with word w after them. In a pause made short, and in a cut, half of what is heard stands on each side; a part with its own speed starts and ends at its words. */
function withWord(pieces, w, prev, { heard, out, start, rate }) {
  const last = pieces.at(-1);
  if (last && !out && last.rate === rate) return [...pieces.slice(0, -1), { ...last, to: w.end }];
  const [to, from] = out ? [prev?.end + heard / 2, w.start - heard / 2] : w.speed ? [w.start, w.start] : [prev.end, prev.end];
  return [...pieces.slice(0, -1), ...(last ? [{ ...last, to }] : []), { from, to: w.end, at: start - (w.start - from) / rate, rate }];
}

/**
 * The clock as an estimate, from the times of the words he was heard saying. The join cuts on his sound, so it cannot be exact: a gap with left-out words in it
 * becomes min(gap before, gap after, rules.keep), a pause over rules.from becomes rules.keep, any other gap stays. A word plays at the pace (takePlan.speed, 1 to
 * 1.05) or at the speed of its own part (1.15 to 1.25, takePlan.speedRanges), and so does the pause between two words of one such part.
 * order: videoOrder(); breaks: words that start a new take on the screen; known: what the last plan did with these words (plan.model.js learnedFrom): it knows better.
 */
export function outputClock(doc, { rules = LONG, speed = 1, order = doc.words, breaks = null, known = null } = {}) {
  const pace = Number(speed) >= 1 ? Number(speed) : 1;
  const rates = doc.words.map((w) => w.speed || pace);
  const none = doc.words.map(() => null);
  const { starts, ends, pieces, end } = order.filter((w) => w.kept).reduce((so, w) => {
    const { prev } = so;
    const joint = prev ? between(doc.words, prev, w, rules, breaks) : { heard: 0, out: true };
    const gap = (prev && known?.gap(prev.i, w.i)) ?? joint.heard / (w.speed && prev?.part === w.part ? w.speed : pace);
    const start = so.end + gap;
    const rate = rates[w.i];
    so.starts[w.i] = start;
    so.ends[w.i] = start + (known?.length(w.i) ?? Math.max(0, w.end - w.start)) / rate;
    return { ...so, prev: w, end: so.ends[w.i], pieces: withWord(so.pieces, w, prev, { ...joint, start, rate }) };
  }, { starts: [...none], ends: [...none], pieces: [], prev: null, end: known?.lead ?? 0 });
  return Object.freeze({
    starts: Object.freeze(starts), ends: Object.freeze(ends), end: pieces.length ? end + (known?.tail ?? 0) : 0, pace,
    rates: Object.freeze(rates), pieces: Object.freeze(pieces.map((p) => Object.freeze(p))), about: true,
  });
}

/** (second of his recording) -> second of the video. A part that is out counts as the moment of the cut, what stands before all of it as the start. */
export function videoTime({ pieces }) {
  const said = pieces.toSorted((a, b) => a.from - b.from); // as he said them
  return (t) => {
    const p = said.findLast((x) => x.from <= t);
    return p ? p.at + (Math.min(t, p.to) - p.from) / p.rate : 0;
  };
}

/** (second of the video) -> the second of his recording that plays then. */
export function takeTime({ pieces }) {
  return (t) => {
    const p = pieces.findLast((x) => x.at <= t + 1e-6) ?? pieces[0];
    return p ? Math.min(p.to, p.from + Math.max(0, t - p.at) * p.rate) : 0;
  };
}

/** A line's output time: its first kept word's start, or null (nothing kept). */
export function lineTime(doc, clock, line) {
  const first = line.words.find((i) => typeof clock.starts[i] === 'number');
  return first === undefined ? null : clock.starts[first];
}

/** Where words fromWord to toWord stand in the video: { from, to }, or null when none of them is in it. */
export function insertSpan(doc, clock, { fromWord, toWord }) {
  const inVideo = doc.words.slice(fromWord, toWord + 1).map((w) => w.i).filter((i) => typeof clock.starts[i] === 'number');
  if (!inVideo.length) return null;
  return Object.freeze({ from: Math.min(...inVideo.map((i) => clock.starts[i])), to: Math.max(...inVideo.map((i) => clock.ends[i])) });
}

const FRAME = 1 / 30;
const CUT_PAUSE = 9 * FRAME; // src/media/over-draw.js: a file that starts or ends this near to a cut reaches it

/**
 * Where a file over words fromWord to toWord stands in the video: [{ from, to }], one stretch for each run of them that follow each other there (a point he moved can
 * put them apart), as src/media/over-draw.js overRuns draws it. [] when none of them is in the video. apart: roll.plan.model.js readableInsert.
 */
export function insertSpans(doc, clock, { fromWord, toWord, apart }) {
  const { runs: own, first: opens, last: closes } = apart ?? { runs: [{ firstWord: fromWord, lastWord: toWord }], first: fromWord, last: toWord };
  const parts = clock.pieces.map((p) => ({ from: p.at - (p.lead ?? 0) / p.rate, to: p.at + (p.to - p.from + (p.tail ?? 0)) / p.rate }));
  const partAt = (t) => Math.max(0, parts.findLastIndex((p) => p.from <= t + 1e-6));
  const said = doc.words.filter((w) => typeof clock.starts[w.i] === 'number').map((w) => ({
    i: w.i, mine: own.some((r) => w.i >= r.firstWord && w.i <= r.lastWord), from: clock.starts[w.i], to: clock.ends[w.i], first: partAt(clock.starts[w.i]), last: partAt(clock.ends[w.i] - 1e-3),
  })).sort((a, b) => a.from - b.from);
  return said.reduce((runs, w, n) => {
    if (!w.mine) return runs;
    const [prev, next] = [said[n - 1], said[n + 1]];
    const start = prev?.last === w.first ? w.from : parts[w.first].from; // the cut before it, when it is the first word after one
    const end = next?.first === w.last ? w.to : parts[w.last].to;
    const [reaches, lasts] = [w.i !== opens ? start : w.from, w.i !== closes ? end : w.to]; // the words between fromWord and toWord take their cuts with them
    const to = end - w.to <= CUT_PAUSE ? end : lasts;
    const run = runs.at(-1);
    if (prev?.mine && (prev.last === w.first || reaches - run.lasts <= FRAME + 1e-6)) return [...runs.slice(0, -1), { ...run, to, lasts }];
    return [...runs, { from: w.from - start <= CUT_PAUSE ? start : reaches, to, lasts }];
  }, []).map(({ from, to }) => ({ from, to }));
}

/** How long the video gets when what plays at the pace plays at `speed`; a part with its own speed keeps it. */
export function lengthAt({ end, pace, pieces }, speed) {
  const own = pieces.filter((p) => p.rate !== pace).reduce((sum, p) => sum + (p.to - p.from) / p.rate, 0);
  return own + ((end - own) * pace) / speed;
}

/** Seconds as m:ss ('' for no time). */
export function clockText(seconds) {
  if (seconds === null || seconds === undefined || !Number.isFinite(Number(seconds))) return '';
  const s = Math.max(0, Math.floor(Number(seconds)));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** The length of the video as the screen says it, or another one worked out from it: "1:16", and "about 1:16" while the clock is an estimate. */
export const lengthSaid = (clock, seconds = clock.end) => (clock.about ? fmt(STRINGS.edit.about, { time: clockText(seconds) }) : clockText(seconds));

/** "1:12 → 0:54": the take's length, then the length after cuts. */
export const lengthText = (takeSeconds, clock) => `${clockText(takeSeconds)} → ${lengthSaid(clock)}`;

/** What the name of his series promises, beside the length; '' for a series that promises none. */
export function promiseText(pkg) {
  const name = pkg?.topic?.series;
  const seconds = promisedSeconds(name);
  return seconds ? fmt(PROMISE.series, { name, seconds }) : '';
}
