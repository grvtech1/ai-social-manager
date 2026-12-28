// The short version of a first edit: the sentences the free AI needs for a video of about N seconds (ask-meaning.js `short`), checked by the app
// before it is offered. It says only which sentences of the full version it leaves out: they stay lines of the edit, and one press brings them
// back. No short version is ever made up by rules. Each check is its own small function (test/short-version.test.js breaks them one by one). Pure.
import { outputClock, pauseRules } from '../../public/v5/features/edit/clock.model.js';
import { asks, cleanWord, onlyFiller } from './first-edit-words.js';

const USUAL_SECONDS = 60;
const LEAST_LINES = 3;
const LONGEST = 1.25; // times the length he set: at most this long is right, and a full version up to here needs no short one
const SHORTEST = 0.5;
const CLEARLY_SHORTER = 2 / 3; // of the full version: a short one of another length is still worth showing
const CLOSING_SHARE = 4; // the last sentence stands in the last quarter of what he said,
const CLOSING_LEAST = 4; // or among the last four
const TAKE_GAP = 100_000; // s: two takes never share a time
const MAX_SECONDS = 180; // src/qc/checks.js video.duration

/** What a length goes by: his own target, and his pauses and pace of Setup. */
export const shortRate = (settings) => ({
  seconds: settings?.production?.durationTargetSeconds ?? USUAL_SECONDS, pause: settings?.aiEdit?.pauseScale ?? 1, speed: settings?.aiEdit?.speed ?? 1,
});

/** Whether a full version of this length leaves something to choose. */
export const needsShort = (whole, rate) => whole > LONGEST * rate.seconds;

const FIRST = new Set('aur or to toh par lekin magar but and so और तो पर लेकिन मगर'.split(' ')); // hinglish-ok: words he says
// A sentence that starts with one of these hangs on the sentence before it.
const HANGS = new Set('jo jisko jisse jisne jiska jiske jiski jismein jisme jinko jinhone jinka jinke jinki kyunki kyuki kyonki because which usmein usme ismein isme unmein inmein usse isse isliye warna balki taaki taki ki जो जिसको जिससे जिसने जिसका जिसके जिसकी जिसमें जिनको क्योंकि उसमें इसमें उससे इससे इसलिए वरना बल्कि ताकि कि'.split(' ')); // hinglish-ok: words he says
const HANGS_WITH = [/^(uske|iske|उसके|इसके)$/, /^(baad|liye|wajah|saath|बाद|लिए|लिये|वजह|साथ)$/]; // hinglish-ok: "uske baad", "iske liye"

const wordsOf = (line) => String(line.text).split(/\s+/).map(cleanWord).filter(Boolean);

/** "kyunki ...", "jo ...", "aur usmein ...": not understood without the sentence before it. */
export function hangs(line) {
  const all = wordsOf(line);
  const [first, second] = FIRST.has(all[0]) ? all.slice(1) : all;
  return HANGS.has(first) || (HANGS_WITH[0].test(first) && HANGS_WITH[1].test(second));
}

/** Seconds of the video when these lines are in it, by the clock of the Edit screen: an estimate, as there. */
export function secondsOf(takes, lines, { pause, speed }) {
  const inside = (takeId, i) => lines.some((l) => l.takeId === takeId && i >= l.firstWord && i <= l.lastWord);
  const words = takes.flatMap((t, k) => t.words.map((w, i) => ({ start: w.start + k * TAKE_GAP, end: w.end + k * TAKE_GAP, kept: inside(t.id, i) }))).map((w, i) => ({ ...w, i }));
  return outputClock({ words }, { rules: pauseRules(pause, 'tight'), speed }).end;
}

/** The same for a made edit: the lines of its plan that are in the video now. */
export function secondsNow(takes, plan, rate) {
  const kept = new Set(plan.lines.filter((l) => l.status === 'kept').map((l) => l.id));
  const lines = (plan.lineChoices ?? []).filter((c) => kept.has(c.lineId)).map((c) => {
    const words = takes.find((t) => t.id === c.takeId)?.words ?? [];
    return { takeId: c.takeId, firstWord: words.findIndex((w) => w.end > c.start), lastWord: words.findLastIndex((w) => w.start < c.end) };
  });
  return secondsOf(takes, lines, rate);
}

/** The places the AI needs, in his order, each a line of the full version: for a line that is out there, the staying line that says it again. */
function wantedPlaces(lines, answer) {
  const at = answer.flatMap((a, i) => (!a.short ? [] : lines[i].state !== 'out' ? [i] : lines[i].like === null ? [] : [lines[i].like]));
  return [...new Set(at)].sort((a, b) => a - b);
}

/** With the sentence each hanging one hangs on, back to one that stands by itself. */
function withBefore(places, full, lines) {
  const inIt = new Set(places);
  for (let n = full.length - 1; n > 0; n -= 1) if (inIt.has(full[n]) && hangs(lines[full[n]])) inIt.add(full[n - 1]);
  return full.filter((i) => inIt.has(i));
}

/** Without the hanging sentences whose sentence before them is out. */
function withoutHanging(places, full, lines) {
  const inIt = new Set(places);
  full.forEach((i, n) => { if (n > 0 && inIt.has(i) && hangs(lines[i]) && !inIt.has(full[n - 1])) inIt.delete(i); });
  return full.filter((i) => inIt.has(i));
}

/** With the sentence after each question: it is often the answer. */
function withAnswers(places, full, lines) {
  const inIt = new Set(places);
  full.forEach((i, n) => { if (inIt.has(i) && asks(lines[i].text) && n + 1 < full.length) inIt.add(full[n + 1]); });
  return full.filter((i) => inIt.has(i));
}

function enoughLines(places) {
  return places.length >= LEAST_LINES;
}

function endsWell(places, full, lines) {
  const closing = full.slice(-Math.max(CLOSING_LEAST, Math.ceil(full.length / CLOSING_SHARE)));
  return closing.includes(places.at(-1)) && !onlyFiller(wordsOf(lines[places.at(-1)]));
}

function rightLength(seconds, whole, target) {
  return (seconds >= SHORTEST * target && seconds <= LONGEST * target) || seconds <= CLEARLY_SHORTER * whole;
}

/**
 * { takes, lines, groups: of firstEdit(), answer: the AI's checked answer, or null, rate: shortRate() } -> null when none is needed (the full
 * version is short enough, or no AI was asked), { failed: true } when the answer holds no good one, else { out: [{ at, once }] (the lines of
 * the full version it leaves out; once: neither the AI nor the app knows another telling), seconds, opens: true when the full version is longer than a post may be }.
 */
export function shortVersion({ takes, lines, groups = [], answer, rate }) {
  if (answer?.length !== lines.length) return null;
  const full = lines.flatMap((l, i) => (l.state === 'out' ? [] : [i]));
  const length = (places) => secondsOf(takes, places.map((i) => lines[i]), rate);
  const whole = length(full);
  if (!needsShort(whole, rate)) return null;
  const wanted = wantedPlaces(lines, answer);
  // What else a sentence needs comes too where it fits: the one it hangs on, and before that the one after a question; else the choice of the AI is kept.
  const places = [withAnswers(wanted, full, lines), wanted].map((some) => withBefore(some, full, lines)).find((some) => !needsShort(length(some), rate)) ?? withoutHanging(wanted, full, lines);
  const seconds = length(places);
  if (!enoughLines(places) || !endsWell(places, full, lines) || !rightLength(seconds, whole, rate.seconds)) return { failed: true };
  const twice = (at) => lines[at].told || answer.some((a) => a.sameAs === at) || lines.some((l) => l.like === at) || groups.some((g) => g.includes(at));
  return { out: full.filter((i) => !places.includes(i)).map((at) => ({ at, once: answer[at].use && !twice(at) })), seconds, opens: whole > MAX_SECONDS };
}

/**
 * The lines of the full version beside a short one, with fewer questions: a line that one leaves out is asked about only where a staying line
 * nearly says it. Of two asked lines that surely say the same, the later one stays then, and the other is out; but never one that is in the short
 * version, which was checked with it.
 */
export function askedLess(lines, { out = [] } = {}) {
  const left = new Set(out.map((o) => o.at));
  const settled = lines.map((l, i) => (l.state === 'ask' && left.has(i) && !l.heard ? { ...l, state: 'in', why: null, like: null, facts: [] } : l));
  const saidBy = (i) => {
    const t = lines[i].twin;
    const stays = t !== undefined && left.has(i) && lines[i].state === 'ask' && settled[t].state === 'in' && (lines[t].twin === undefined || (lines[t].twin === i && t > i));
    return stays ? t : null;
  };
  return settled.map((l, i) => (saidBy(i) === null ? l : { ...l, state: 'out', why: 'again', like: saidBy(i), facts: [] }));
}
