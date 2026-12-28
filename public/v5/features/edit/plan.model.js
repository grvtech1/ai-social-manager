// The join's own plan of the edit (GET .../editor/plan, src/content/editor-plan.js) as the clock of the screen (clock.model.js), and what the estimate of
// the next change takes over from it. Pure.
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/** A word of the screen as the server names it: { takeId, word }. */
const namesOf = (doc, roll) => (i) => (roll ? roll.toTake(i) : { takeId: doc.takeId, word: i });

/**
 * A part of the plan on the screen of several takes (roll.model.js): one part for each piece of the screen it plays, for sentences with a short pause between them are one part
 * of the plan, and on the screen they can stand apart (an opening he hears, openings.route.js). The screen has no place for what the join plays beyond a piece's edges: these
 * seconds are its lead and its tail; those between two pieces are the tail of the first one. A piece is played when one of its words is: a part ends in a little quiet, and that
 * can reach into the piece beside it.
 */
function onRoll(p, roll) {
  const said = roll.wordsOf(p.takeId);
  const mine = roll.pieces.filter((r) => r.takeId === p.takeId && said[r.from].start < p.out && said[r.to].end > p.in).toSorted((x, y) => x.a - y.a);
  return mine.map((r, n) => {
    const [from, to] = [n ? r.a : p.in, mine[n + 1]?.a ?? p.out];
    const onScreen = (t) => r.at + clamp(t, r.a, r.b) - r.a;
    const [lead, tail] = [r.a - from, to - r.b];
    return { from: onScreen(from), to: onScreen(to), at: p.at + (from - p.in + Math.max(0, lead)) / p.rate, rate: p.rate, ...(lead > 0 ? { lead } : {}), ...(tail > 0 ? { tail } : {}) };
  });
}

/** For JSON.stringify: the names in an object always in one order. */
const sorted = (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x);

/**
 * What the join's plan of a package is made of (src/content/story-plan.js planStoryJoin), as one text: while it is the same the plan is the same. These
 * are his cuts, tellings, speeds and pauses, the points in their order with their words, and what decides whether a point shows his whole face. The rest of
 * the take plan is left out: the server writes some of it anew with every change.
 */
export function madeOf(pkg) {
  const { mode, assetId, layout } = pkg.presenter ?? {};
  const { engine, lines = [], lineChoices = [], wordCuts = [], takeExcludes = [], speedRanges = [], speed, pauseScale, pauseScales, pauseRule } = pkg.takePlan ?? {};
  const said = lines.map((l) => [l.id, l.sceneId, l.text, l.status, l.decision]);
  const points = (pkg.scenes ?? []).map((s) => [s.id, s.narration, s.role, s.shot, s.layout, s.broll?.kind, s.broll?.assetId, s.visual?.type, s.visual?.assetId]);
  return JSON.stringify([said, points, lineChoices, wordCuts, takeExcludes, speedRanges, { engine, speed, pauseScale, pauseScales, pauseRule, mode, assetId, layout, coldOpen: pkg.coldOpen }], sorted);
}

/** The plan as the screen's clock: every length and time in it is the join's own. A word that is not in the shown document (or that the join left out) has no time. */
export function planClock(plan, doc, roll = null) {
  const takes = new Map(plan.takes.map((t) => [t.id, t]));
  const nameOf = namesOf(doc, roll);
  const times = (side) => Object.freeze(doc.words.map((w) => {
    const name = w.kept ? nameOf(w.i) : null;
    return name ? takes.get(name.takeId)?.[side][name.word] ?? null : null;
  }));
  const pieces = roll ? plan.pieces.flatMap((p) => onRoll(p, roll))
    : plan.pieces.filter((p) => p.takeId === doc.takeId).map(({ in: from, out: to, at, rate }) => ({ from, to, at, rate }));
  return Object.freeze({
    starts: times('starts'), ends: times('ends'), end: plan.seconds, pace: plan.pace,
    rates: Object.freeze(doc.words.map((w) => w.speed || plan.pace)), pieces: Object.freeze(pieces.map((p) => Object.freeze(p))),
    coldOpen: plan.coldOpen, // seconds of the clip that opens the video (fx.plan.model.js)
    shown: new Map(plan.lines.map((l) => [l.id, l.shown])), // the words of the video's captions, sentence by sentence (cap.cues.js)
  });
}

/**
 * What the last plan did, for the estimate of the edit after it (clock.model.js outputClock `known`): length(i): how long word i is at normal speed, as the join
 * cut it; gap(i, j): the seconds of the video between two words that followed each other; both undefined where the plan does not know. lead, tail: before its first word, after its last.
 */
export function learnedFrom(plan, doc, roll = null) {
  const nameOf = namesOf(doc, roll);
  const key = (takeId, word) => `${takeId} ${word}`;
  const words = plan.takes.flatMap((t) => t.starts.flatMap((start, i) => (start === null ? [] : [{ key: key(t.id, i), start, end: t.ends[i] }]))).sort((a, b) => a.start - b.start);
  const nth = new Map(words.map((w, n) => [w.key, n]));
  const placeOf = (i) => { const name = nameOf(i); return name ? nth.get(key(name.takeId, name.word)) : undefined; };
  const rateAt = (t) => plan.pieces.findLast((p) => p.at <= t + 1e-3)?.rate ?? plan.pace;
  return Object.freeze({
    length: (i) => { const w = words[placeOf(i)]; return w && (w.end - w.start) * rateAt(w.start); },
    gap: (i, j) => { const n = placeOf(i); return n !== undefined && placeOf(j) === n + 1 ? words[n + 1].start - words[n].end : undefined; },
    lead: words[0]?.start ?? 0,
    tail: words.length ? plan.seconds - words.at(-1).end : 0,
  });
}
