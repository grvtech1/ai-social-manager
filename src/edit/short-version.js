// The short version of a first edit: the sentences the free AI needs for a video of about N seconds (ask-meaning.js `short`), checked by the app
// before it is offered. It says only which sentences of the full version it leaves out: they stay lines of the edit, and one press brings them
// back. No short version is ever made up by rules. Each check is its own small function (test/short-version.test.js breaks them one by one). Pure.
import { outputClock, pauseRules } from '../../public/v5/features/edit/clock.model.js';
import { asks, asksHowMuch, cleanWord, onlyFiller, saysNumber } from './first-edit-words.js';

const USUAL_SECONDS = 60;
const LEAST_LINES = 3;
const LONGEST = 1.25; // times the length he set: at most this long is right, and a full version up to here needs no short one
const SHORTEST = 0.5;
export const NEAR = 1 / 12; // of the length he set: 60 seconds are 55 to 65, which is what the AI is asked for
const CLEARLY_SHORTER = 2 / 3; // of the full version: a short one of another length is still worth showing
const CLOSING_SHARE = 4; // the last sentence stands in the last quarter of what he said,
const CLOSING_LEAST = 4; // or among the last four, or it is the outcome the AI named: that one stands
const OUTCOME_FROM = 1 / 2; // in the second half
const TAKE_GAP = 100_000; // s: two takes never share a time
const MAX_SECONDS = 180; // src/qc/checks.js video.duration
const NUMBER_SOON = 3; // sentences after "how much" in which its number may come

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

const inOrder = (places) => [...new Set(places)].sort((a, b) => a - b);

/** The line of the full version that says what line i says: itself, or for one that is out there, the staying line that says it again. [] when none does. */
const staying = (lines, i) => (lines[i].state !== 'out' ? [i] : lines[i].like === null ? [] : [lines[i].like]);

/** The places the AI's answer says this of, in his order, each a line of the full version. */
const placesOf = (lines, answer, says) => inOrder(answer.flatMap((a, i) => (says(a) ? staying(lines, i) : [])));

const opens = (answer, { from }) => answer[from].part === 'opening';

/**
 * What the sentences make a stranger wait for, as the AI linked them (ask-meaning.js `answered_by`): [{ from, any }], the openings first, then in his order: places of the full version.
 * Each of `any` answers it by itself, the best one first; empty: he never says it, or not in the full version. The links of a telling that is out count only
 * where the staying one has none.
 */
const waitsOf = (lines, answer) => answer.flatMap((a, i) => (a.answers === undefined ? [] : staying(lines, i).filter((from) => from === i || answer[from].answers === undefined).map((from) => (
  { from, any: a.answers.flatMap((n) => staying(lines, n)).filter((at) => at > from) })))).sort((a, b) => opens(answer, b) - opens(answer, a) || a.from - b.from);

const ANSWERS_TRIED = 3; // of the lines the AI says answer one opening

/**
 * The version with what it makes a stranger wait for, one answer after another (an answer may open something itself), or undefined when there is none.
 * find: the best version that also holds these answers. An answer comes in only when the version stays in time and keeps every line the AI wants in it; what
 * finds no room is told (toCheck). Where there is no version without answers, the first one that makes one may be longer.
 */
function withWhatWaits({ waits, wanted, find, inTime }) {
  const step = ({ answers, places }, w) => {
    const has = places ?? wanted;
    if (!has.includes(w.from) || (places && w.any.some((at) => has.includes(at)))) return { answers, places };
    const held = has.filter((i) => wanted.includes(i));
    const first = [...w.any].sort((a, b) => wanted.includes(b) - wanted.includes(a)).slice(0, ANSWERS_TRIED); // what the AI wants in anyway goes first
    const tried = first.filter((at) => !places || inTime(inOrder([...held, at]))).map((at) => ({ answers: [...answers, at], places: find([...answers, at]) })).filter((t) => t.places);
    return tried.find((t) => inTime(t.places) && (!places || held.every((i) => t.places.includes(i)))) ?? (places ? undefined : tried[0]) ?? { answers, places };
  };
  const start = find([]);
  const once = waits.reduce(step, { answers: [], places: start });
  return (start ? once : waits.reduce(step, once)).places; // an answer that made no version alone may fit beside a later one
}

/**
 * What the short version may not lose, as the AI named it (ask-meaning.js `part`): { opening, why, outcome, late, all, end }. late: the outcome in the second
 * half; end: where the story may be over then, the last of it and of the reasons, else undefined; over: `end`, when the AI itself named an outcome there: what
 * he says after it may go. An answer that names nothing holds none. `answers`: lines that answer what others make wait for: they are part of the outcome.
 */
function storyOf(lines, answer, full, answers = []) {
  const part = (name) => placesOf(lines, answer, (a) => a.part === name);
  const [opening, why] = ['opening', 'why'].map(part);
  const outcome = inOrder([...part('outcome'), ...answers]);
  const late = outcome.filter((i) => full.indexOf(i) >= full.length * OUTCOME_FROM);
  const end = late.length ? Math.max(...why, ...late) : undefined;
  return { opening, why, outcome, late, all: inOrder([...opening, ...why, ...outcome]), end, over: late.some((i) => !answers.includes(i)) ? end : undefined };
}

/** Without what he says after the story is over, for a version that is longer than he asked for. */
const toTheEnd = (wanted, { over }) => (over === undefined ? wanted : wanted.filter((i) => i <= over));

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

/**
 * The place of the sentence that answers the one at i: the next he says (where that is out, the staying line that says it again), or for "how much" the
 * first of the next three with a number. undefined when it asks nothing, when it is itself what came of the story (`outcome`), or nothing comes after it.
 */
function answerTo(i, lines, outcome) {
  if (outcome.includes(i) || !asks(lines[i].text)) return undefined;
  const next = lines.flatMap((l, j) => (j > i ? [l.state === 'out' ? l.like : j] : [])).filter((at) => at > i);
  const number = asksHowMuch(lines[i].text) ? next.slice(0, NUMBER_SOON).find((at) => saysNumber(lines[at].text)) : undefined;
  return number ?? next[0];
}

/** With the answer to each question. */
function withAnswers(places, full, lines, outcome) {
  const inIt = new Set(places);
  full.forEach((i) => { const answer = inIt.has(i) ? answerTo(i, lines, outcome) : undefined; if (answer !== undefined) inIt.add(answer); });
  return full.filter((i) => inIt.has(i));
}

/** Without the questions whose answer is out, from the last to the first: a question may be what comes after another one. */
function withoutAsking(places, full, lines, outcome) {
  const inIt = new Set(places);
  [...full].reverse().forEach((i) => { const answer = answerTo(i, lines, outcome); if (answer !== undefined && !inIt.has(answer)) inIt.delete(i); });
  return full.filter((i) => inIt.has(i));
}

/** The step again and again until it changes nothing: what comes in may need a sentence too, and what goes may leave one alone. */
const untilSame = (step) => function again(places) {
  const next = step(places);
  return next.length === places.length ? places : again(next);
};

/** Without lines the AI wanted that another line of the short version says again, the first ones first, until it fits. */
function withoutTold(all, { wanted, story, lines, groups, complete, inTime }) {
  return wanted.slice(1, -1).filter((i) => !story.all.includes(i)).reduce((places, i) => {
    const less = places.filter((at) => at !== i);
    const again = lines[i].told && !asks(lines[i].text) && groups.some((g) => g.includes(i) && g.some((at) => less.includes(at)));
    return !inTime(places) && again && complete(less).length === less.length ? less : places;
  }, all);
}

/** The question the AI opens the video with does not go: with its answer it stays, or there is no short version. */
function opensAsWanted(places, wanted, lines) {
  return places.includes(wanted[0]) || !asks(lines[wanted[0]].text);
}

function enoughLines(places) {
  return places.length >= LEAST_LINES;
}

function endsWell(places, full, lines) {
  const closing = full.slice(-Math.max(CLOSING_LEAST, Math.ceil(full.length / CLOSING_SHARE)));
  return closing.includes(places.at(-1)) && !onlyFiller(wordsOf(lines[places.at(-1)]));
}

/** The story may be over before he stops talking: it ends where the AI said, with its outcome told, or on what the AI chose after the answers. */
const endsTheStory = (places, lines, { end, over }) => (places.at(-1) === end || (over === undefined && places.at(-1) > end)) && !onlyFiller(wordsOf(lines[places.at(-1)]));

function rightLength(seconds, whole, target) {
  return (seconds >= SHORTEST * target && seconds <= LONGEST * target) || seconds <= CLEARLY_SHORTER * whole;
}

const WHY = /^(kyun|kyu|kyoon|kyon|kyo|why|क्यों|क्यूं|क्यूँ)$/; // hinglish-ok: words he says
const BECAUSE = /(^| )(ky(u|o|oo)n? ki|thats why|क्य(ों|ूं|ूँ) कि)( |$)/; // hinglish-ok: these ask nothing

/** "To aisa kyun hua", said right before the reason: the question that turns the story from what happened to why. undefined when there is none. */
function turnOf({ why }, full, lines) {
  const before = full[full.indexOf(why[0]) - 1];
  const words = before === undefined ? [] : wordsOf(lines[before]);
  return words.some((w) => WHY.test(w)) && !BECAUSE.test(words.join(' ')) ? before : undefined;
}

/**
 * What he should look at before he posts this version: {} or { check, at }, `at` the line it is about, when it is about one. Nothing, when the AI said what
 * answers each opening, and all that waits has an answer: such a version may end before he stops talking.
 */
function toCheck(places, { story, waits, full, lines }) {
  const open = waits.find((w) => places.includes(w.from) && !w.any.some((at) => places.includes(at)));
  if (open) return open.any.length ? { check: 'left', at: open.any[0] } : { check: 'unanswered', at: open.from };
  if (story.opening.length && story.opening.every((i) => waits.some((w) => w.from === i))) return {};
  if (!endsWell(places, full, lines)) return { check: 'early' };
  if (story.outcome.length) return {};
  return story.opening.length ? { check: 'unanswered', at: story.opening.find((i) => !waits.some((w) => w.from === i)) } : { check: 'unknown' };
}

/** The best version that holds this story, as places, or undefined. chosen: what the AI wants in it; length: the seconds of places; whole: those of the full version. */
function bestOf({ story, chosen, lines, groups, full, length, whole, rate }) {
  const wanted = inOrder([...chosen, ...story.all]);
  const inTime = (places) => !needsShort(length(places), rate);
  const complete = untilSame((some) => withBefore(withAnswers(some, full, lines, story.late), full, lines));
  const unasked = (some) => withoutAsking(some, full, lines, story.late);
  const apart = untilSame((some) => unasked(withoutHanging(some, full, lines)));
  // What else a sentence needs comes too where it fits: the one it hangs on, and the answer to a question. An answer that does not fit takes the place
  // of a line that is said twice, or else its question goes too. Where nothing is short enough, a longer one may still be worth showing (rightLength).
  const triesOf = (some) => {
    const all = complete(some);
    const alone = unasked(some);
    return alone.length < some.length ? [all, withoutTold(all, { wanted: some, story, lines, groups, complete, inTime }), complete(alone)] : [all];
  };
  const less = toTheEnd(wanted, story);
  // Longer than he asked for: without the talk after the story, where that comes nearer to the length.
  const [long, cut] = [wanted, less].map((some) => length(complete(some)));
  const cutFirst = long > rate.seconds * (1 + NEAR) && Math.abs(cut - rate.seconds) < Math.abs(long - rate.seconds);
  const first = cutFirst ? [less, wanted] : [wanted, less];
  const holdsStory = (places) => story.all.every((i) => places.includes(i));
  const good = (places) => enoughLines(places) && holdsStory(places) && opensAsWanted(places, wanted, lines) && (endsWell(places, full, lines) || endsTheStory(places, lines, story)) && rightLength(length(places), whole, rate.seconds);
  const places = [...first.flatMap(triesOf).filter(inTime), ...[less, wanted].flatMap((some) => [apart(some), complete(some)]), apart(inOrder([...apart(chosen), ...story.all]))].find(good);
  const turn = places && turnOf(story, full, lines);
  if (turn === undefined || places.includes(turn) || (hangs(lines[turn]) && !places.includes(full[full.indexOf(turn) - 1]))) return places;
  const turned = inOrder([...places, turn]);
  return inTime(turned) && good(turned) ? turned : places;
}

/**
 * { takes, lines, groups: of firstEdit(), answer: the AI's checked answer, or null, rate: shortRate() } -> null when none is needed (the full
 * version is short enough, or no AI was asked), { failed: true } when the answer holds no good one, else { out: [{ at, once }] (the lines of
 * the full version it leaves out; once: neither the AI nor the app knows another telling), seconds, opens: true when the full version is longer than a post may be, and this one is not,
 * check: what he should look at, so it never opens by itself: 'early' (it ends on the outcome, before his last lines), 'unanswered' (something waits for an answer
 * and the AI found none), 'left' (that answer did not fit), or 'unknown' (the AI named no part of a story: this one may open); at: the line it is about }.
 */
export function shortVersion({ takes, lines, groups = [], answer, rate }) {
  if (answer?.length !== lines.length) return null;
  const full = lines.flatMap((l, i) => (l.state === 'out' ? [] : [i]));
  const length = (places) => secondsOf(takes, places.map((i) => lines[i]), rate);
  const whole = length(full);
  if (!needsShort(whole, rate)) return null;
  const chosen = placesOf(lines, answer, (a) => a.short);
  const named = storyOf(lines, answer, full);
  const waits = waitsOf(lines, answer);
  const find = (answers) => bestOf({ story: storyOf(lines, answer, full, answers), chosen, lines, groups, full, length, whole, rate });
  const places = withWhatWaits({ waits, wanted: [...chosen, ...named.all], find, inTime: (some) => !needsShort(length(some), rate) });
  if (!places) return { failed: true };
  const seconds = length(places);
  const { check, at: line } = toCheck(places, { story: named, waits, full, lines });
  const twice = (at) => lines[at].told || answer.some((a) => a.sameAs === at) || lines.some((l) => l.like === at) || groups.some((g) => g.includes(at));
  return { out: full.filter((i) => !places.includes(i)).map((at) => ({ at, once: answer[at].use && !twice(at) })), seconds, opens: (!check || check === 'unknown') && whole > MAX_SECONDS && seconds <= MAX_SECONDS, ...(check ? { check } : {}), ...(line === undefined ? {} : { at: line }) };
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
