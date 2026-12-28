// A video made of several takes, as the Edit screen reads it. Pure and immutable. The takes' light copies stand one
// after the other in one file with one clock, the roll. The screen gets ONE take, 'roll': the words in the order of the
// video, on screen time, which runs on without holes. A piece (words that follow each other in one take) keeps its own
// inner times; between two pieces stands a gap of GAP. Three clocks: screen (what the page speaks), take (what the
// server speaks: at, fromTake, toTake) and roll (what the video file plays: toRoll, toScreen).
// One take whose sentences are not in the order he said them (a later one opens the video) is read the same way; its own file plays.
import { ownFile } from '../../core/own-path.js';

export const ROLL_ID = 'roll';
export const GAP = 0.3;
const EDGE = GAP / 2; // what a piece plays before its first word and after its last, when the take has room
const EPS = 0.001; // doc.model.js insideLine
const r1 = (x) => Math.round(x * 10) / 10;
const r3 = (x) => Math.round(x * 1000) / 1000;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

const inPlan = (l) => Boolean(l.takeId) && (l.status === 'kept' || l.status === 'dropped');
/** The takes the plan's lines use, in the order the video first uses them. */
export const takesUsed = (pkg) => [...new Set((pkg?.takePlan?.lines ?? []).filter(inPlan).map((l) => l.takeId))];
/** The sentences of the video do not follow each other as he said them. */
function reordered(pkg) {
  const at = pkg.takePlan.lines.filter((l) => inPlan(l) && l.status === 'kept').map((l) => l.start);
  return at.some((t, n) => n > 0 && t < at[n - 1] - EPS);
}
const OWN_FILE = Object.freeze({ state: 'skipped', takes: [] }); // one take needs no joined file

/**
 * Each line with the indices of the take's words that are its own: a word belongs to the first line that holds it, one
 * that is in the video before one that is out (a sentence may play the words of another one's telling).
 */
function blocksOf(lines, byId) {
  const claimed = new Set();
  const all = lines.filter((l) => inPlan(l) && byId.has(l.takeId));
  const own = new Map([...all.filter((l) => l.status === 'kept'), ...all.filter((l) => l.status !== 'kept')].map((l) => {
    const words = byId.get(l.takeId).words.flatMap((w, i) => (!claimed.has(`${l.takeId}:${i}`) && w.start >= l.start - EPS && w.end <= l.end + EPS ? [i] : []));
    words.forEach((i) => claimed.add(`${l.takeId}:${i}`));
    return [l, words];
  }));
  return all.map((l) => ({ id: l.id, takeId: l.takeId, words: own.get(l) })).filter((b) => b.words.length);
}

/**
 * [{ takeId, word }] in the order of the video: each line's words where the line stands; words in no line after the line
 * before them in their take (before its first line: in front of that line); a take with no line at all comes last.
 */
function orderOf(lines, takes) {
  const blocks = blocksOf(lines, new Map(takes.map((t) => [t.id, t])));
  const owner = new Map(blocks.flatMap((b, n) => b.words.map((i) => [`${b.takeId}:${i}`, n])));
  const before = blocks.map(() => []);
  const after = blocks.map(() => []);
  const rest = takes.flatMap((t) => {
    let line = null;
    let lead = [];
    t.words.forEach((_, i) => {
      const n = owner.get(`${t.id}:${i}`);
      if (n !== undefined) {
        if (lead.length) before[n].push(...lead);
        lead = [];
        line = n;
      } else if (line === null) lead.push({ takeId: t.id, word: i });
      else after[line].push({ takeId: t.id, word: i });
    });
    return lead;
  });
  const order = [...blocks.flatMap((b, n) => [...before[n], ...b.words.map((word) => ({ takeId: b.takeId, word })), ...after[n]]), ...rest];
  return { order, blocks };
}

/** Runs of the order that follow each other in one take: { takeId, from, to (take words), first, last (screen words) }. */
const runsOf = (order) => order.reduce((out, ref, i) => {
  const p = out.at(-1);
  if (p && p.takeId === ref.takeId && ref.word === p.to + 1) out[out.length - 1] = { ...p, to: ref.word, last: i };
  else out.push({ takeId: ref.takeId, from: ref.word, to: ref.word, first: i, last: i });
  return out;
}, []);

/** Each run with what it plays of its take (a to b, take seconds) and where it stands on the screen (at). */
function placed(runs, byId) {
  let end = null; // screen time of the last word placed
  return runs.map((p) => {
    const { words, seconds } = byId.get(p.takeId);
    const [first, last, prev, next] = [words[p.from], words[p.to], words[p.from - 1], words[p.to + 1]];
    const a = Math.max(0, first.start - clamp(prev ? (first.start - prev.end) / 2 : EDGE, 0, EDGE));
    const room = next ? (next.start - last.end) / 2 : Math.min(EDGE, (seconds > 0 ? seconds : Infinity) - last.end);
    const b = last.end + clamp(room, 0, EDGE);
    const at = end === null ? 0 : end + GAP - (first.start - a);
    end = at + (last.end - a);
    return Object.freeze({ ...p, a, b, at });
  });
}

/** The state the preview is in for the page: the server's word, unless it cannot be played with what the page holds. */
function stateOf(roll, used, froms) {
  if (roll.state !== 'ready') return roll.state === 'failed' || roll.state === 'skipped' ? roll.state : 'making';
  if (used.some((id) => !Number.isFinite(froms.get(id)))) return 'making'; // a take the joined file does not hold yet
  return ownFile(roll.url) ? 'ready' : 'failed';
}

function timesOf(pieces, froms) {
  const length = (p) => p.b - p.a;
  const pieceAt = (screen) => Math.max(0, pieces.findLastIndex((p) => screen >= p.at - EPS));
  const rollStart = (k) => (froms.get(pieces[k].takeId) || 0) + pieces[k].a;
  const rollEnd = (k) => rollStart(k) + length(pieces[k]);
  const toRoll = (screen) => {
    const k = pieceAt(screen);
    const into = screen - pieces[k].at;
    if (into > length(pieces[k]) && pieces[k + 1]) return rollStart(k + 1); // between two pieces nothing plays
    return rollStart(k) + clamp(into, 0, length(pieces[k]));
  };
  const toScreen = (rollSeconds, k) => pieces[k].at + clamp(rollSeconds - rollStart(k), 0, length(pieces[k]));
  const at = (screen) => {
    const p = pieces[pieceAt(screen)];
    return { takeId: p.takeId, time: p.a + clamp(screen - p.at, 0, length(p)) };
  };
  const fromTake = (takeId, time) => {
    const away = (p) => Math.max(0, p.a - time, time - p.b);
    const p = pieces.filter((x) => x.takeId === takeId).sort((x, y) => away(x) - away(y))[0];
    return p ? p.at + clamp(time - p.a, 0, length(p)) : 0;
  };
  return { pieceAt, rollStart, rollEnd, toRoll, toScreen, at, fromTake };
}

/**
 * { pkg (the plan as the server holds it), takes: [{ id, words, seconds }] (GET .../editor), roll and files
 *   ([{ id, url, proxyUrl }]), both of GET .../takes }. `fileOf(piece)` is set when the takes' own files play.
 * -> the video of several takes, or null when the screen has nothing of the sort (one take in use, in the order he said it, or no roll given):
 * { state, url, key, takeIds, main, pieces, take: { id: 'roll', words, seconds }, sig, pieceAt, rollStart, rollEnd,
 *   toRoll(screen), toScreen(roll, piece), at(screen) -> { takeId, time }, fromTake(takeId, time) -> screen,
 *   toTake(screenWord) -> { takeId, word }, toWords(takeId, first, last) -> screen words, lineSpan(lineId), wordsOf(takeId),
 *   secondsOf(takeId), frame(screen) -> its address }.
 */
export function createRoll({ pkg, takes = [], roll: joined, files = [] }) {
  const used = takesUsed(pkg);
  const roll = used.length > 1 ? joined : used.length === 1 && reordered(pkg) ? OWN_FILE : null;
  if (!roll) return null;
  const given = new Map((roll.takes ?? []).map((t) => [t.id, t]));
  const list = [...new Set([...given.keys(), ...used])].flatMap((id) => {
    const t = takes.find((x) => x.id === id);
    return t?.words?.length ? [{ id, words: t.words, seconds: Number(given.get(id)?.seconds ?? t.seconds) || 0 }] : [];
  });
  if (!list.length) return null;
  const byId = new Map(list.map((t) => [t.id, t]));
  const { order, blocks } = orderOf(pkg.takePlan.lines, list);
  const pieces = placed(runsOf(order), byId);
  const froms = new Map((roll.takes ?? []).map((t) => [t.id, typeof t.from === 'number' ? t.from : NaN]));
  const made = stateOf(roll, used.filter((id) => byId.has(id)), froms);
  // No preview could be made: each take's own file plays, one after the other, and its seconds are the file's.
  const alone = made === 'failed' || made === 'skipped';
  const own = new Map(files.map((t) => [t.id, t.proxyUrl ?? t.url]));
  if (alone && !pieces.every((p) => ownFile(own.get(p.takeId)))) return null; // the screen of one take, as before
  const times = timesOf(pieces, alone ? new Map() : froms);
  const words = pieces.flatMap((p) => byId.get(p.takeId).words.slice(p.from, p.to + 1)
    .map((w) => Object.freeze({ text: w.text, est: w.est, ...(w.unheard ? { unheard: true } : {}), start: r3(p.at + (w.start - p.a)), end: r3(p.at + (w.end - p.a)) })));
  const where = new Map(order.map((ref, i) => [`${ref.takeId}:${ref.word}`, i]));
  const state = alone ? 'ready' : made;
  const fileOf = alone ? (k) => own.get(pieces[k].takeId) : null;
  const count = (id) => byId.get(id).words.length;
  // a sentence's place on the screen; `shift`: what is added to a second of its take to get the screen's
  const spans = new Map(blocks.map((b) => {
    const first = words[where.get(`${b.takeId}:${b.words[0]}`)];
    const end = words[where.get(`${b.takeId}:${b.words.at(-1)}`)].end;
    return [b.id, Object.freeze({ start: first.start, end, shift: first.start - byId.get(b.takeId).words[b.words[0]].start })];
  }));
  const last = pieces.at(-1);
  return Object.freeze({
    ...times,
    state,
    url: alone ? fileOf(0) : state === 'ready' ? roll.url : null,
    fileOf,
    key: roll.key ?? null,
    takeIds: Object.freeze(list.map((t) => t.id)),
    main: list.map((t) => t.id).sort((a, b) => count(b) - count(a))[0],
    pieces: Object.freeze(pieces),
    take: Object.freeze({ id: ROLL_ID, words: Object.freeze(words), seconds: r3(last.at + (last.b - last.a)) }),
    sig: pieces.map((p) => `${p.takeId}:${p.from}-${p.to}`).join(' '),
    toTake: (i) => order[i] ?? null,
    lineSpan: (lineId) => spans.get(lineId) ?? null,
    wordsOf: (id) => byId.get(id)?.words ?? null,
    secondsOf: (id) => byId.get(id)?.seconds || byId.get(id)?.words.at(-1)?.end || 0,
    toWords: (takeId, first, final) => Array.from({ length: final - first + 1 }, (_, n) => where.get(`${takeId}:${first + n}`))
      .filter((i) => i !== undefined).sort((a, b) => a - b),
    frame: (screen) => {
      const { takeId, time } = times.at(screen);
      return `/api/takes/${encodeURIComponent(takeId)}/frame?t=${r1(time)}`;
    },
  });
}
