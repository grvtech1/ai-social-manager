// The exact search behind "Mix looks for me" (P1D D1). Pure and deterministic.
// What it minimises, in this order: lines left without a look (only when no look can be put there), neighbours that match
// (a pair counts when at least one of the two lines is mixed; two of his own picks are his call), then it follows the role
// preferences and the least-used tie-break. The clip rules (the cap, and at most one clip in any 4 lines) always hold.
// Cost: a memoised walk over (line, previous look, which of the last 3 lines were clips, clips picked). That is about
// lines x 7 x 8 x (cap + 1) states, so it is linear in the number of lines (a 200-line video takes tens of milliseconds; a
// test holds it under 1.5 s). A line is left blank only when no look is allowed on it. When a match is left, up to two more
// walks without the clip rules (no clip state at all: lines x 7 states each) tell why; with no match they do not run.
export const CLIP = 'clip';
const CLIP_WINDOW = 4;
const START = Object.freeze({ prev: null, tail: Object.freeze([]), clips: 0 });

/** What a blank line costs: more than every match a video can have (a line has at most two neighbours), so blanks come first. */
export const unassignedPrice = (lineCount) => 2 * lineCount + 1;

/** The key of a walk state: JSON, so no look name (even "null" or one with a comma) can make two states look alike. */
export const stateKey = (i, s, clipRules) => JSON.stringify(clipRules ? [i, s.prev, s.tail.map((k) => k === CLIP), s.clips] : [i, s.prev]);

const pushTail = (tail, look) => [...tail, look].slice(-(CLIP_WINDOW - 1));
/** The state after a line got `look`; only a clip the mix picks counts against the cap (`mixed`), his own do not. */
const advance = (state, look, mixed) => ({ prev: look, tail: pushTail(state.tail, look), clips: state.clips + Number(mixed && look === CLIP) });

/**
 * `fixed`: the look of every locked line, null for a free line. `keys`: the looks that can be picked.
 * clipRules false: no cap and no window. freeOnly: count only matches between two mixed lines.
 */
function makeSolver({ fixed, keys, cap, clipRules, freeOnly = false, banned = [] }) {
  const memo = new Map();
  const blank = unassignedPrice(fixed.length);
  const clipAllowed = (i, s) => !clipRules || (s.clips < cap && !s.tail.includes(CLIP) && !fixed.slice(i + 1, i + CLIP_WINDOW).includes(CLIP));
  const options = (i, s) => {
    const allowed = keys.filter((k) => !banned[i]?.includes(k) && (k !== CLIP || clipAllowed(i, s)));
    return allowed.length ? allowed : [null]; // blank only when nothing is allowed here
  };
  const matches = (i, s, look) => (freeOnly ? Number(look === s.prev && !fixed[i - 1]) : Number(look === s.prev) + Number(fixed[i + 1] === look));
  const cost = (i, s, look) => (look === null ? blank : matches(i, s, look));
  /** The cheapest total for lines i and on, from this state. */
  function best(i, s) {
    if (i >= fixed.length) return 0;
    const key = stateKey(i, s, clipRules);
    if (!memo.has(key)) {
      memo.set(key, fixed[i]
        ? best(i + 1, advance(s, fixed[i], false))
        : Math.min(...options(i, s).map((k) => cost(i, s, k) + best(i + 1, advance(s, k, true)))));
    }
    return memo.get(key);
  }
  const total = (i, s, look) => cost(i, s, look) + best(i + 1, advance(s, look, true));
  return { best, options, total };
}

function pickLeastUsed(top, used) {
  return top.reduce((chosen, key) => ((used.get(key) ?? 0) < (used.get(chosen) ?? 0) ? key : chosen));
}

/** Of the looks that keep the total as low as it can be, the top two in the line's order; the one used least so far wins. */
function chooseFor({ solver, i, state, rankedLine, used }) {
  const target = solver.best(i, state);
  const allowed = solver.options(i, state);
  const optimal = rankedLine.filter((k) => allowed.includes(k) && solver.total(i, state, k) === target);
  return optimal.length ? pickLeastUsed(optimal.slice(0, 2), used) : null;
}

/**
 * Why the matches that are left could not be avoided (only matches that really remain count, never blank lines):
 * the clip limits, when dropping them would remove some; his picks, when even with no clip rules a match with one of his picks
 * stays (the best total is above the best total of matches between two mixed lines); too few looks, when even with no clip
 * rules two mixed lines still match.
 */
function causesOf({ pairs, fixed, keys, banned }) {
  if (!pairs.length) return { clips: false, locked: false, fewLooks: false };
  const loose = makeSolver({ fixed, keys, cap: 0, clipRules: false, banned }).best(0, START);
  const looseFree = makeSolver({ fixed, keys, cap: 0, clipRules: false, freeOnly: true, banned }).best(0, START);
  return { clips: loose < pairs.length, locked: loose > looseFree, fewLooks: looseFree > 0 };
}

function explain({ looks, fixed, keys, banned }) {
  const pairs = looks.filter((look, i) => i > 0 && look && look === looks[i - 1] && !(fixed[i] && fixed[i - 1]));
  return {
    forced: looks.map((look, i) => Boolean(look) && !fixed[i] && (look === looks[i - 1] || look === fixed[i + 1])),
    causes: causesOf({ pairs, fixed, keys, banned }),
    unassigned: looks.filter((look) => !look).length,
  };
}

/**
 * ranked[i]: the looks line i likes, best first. banned[i]: looks line i may not get (default none). Returns frozen { looks, forced, causes, unassigned }: looks[i] is the final look of
 * line i (his pick, the mix's choice, or null when nothing can be put there); forced[i] says a mixed line matches a neighbour.
 */
export function searchLooks({ fixed, ranked, keys, cap, banned = [] }) {
  const solver = makeSolver({ fixed, keys, cap, clipRules: true, banned });
  const used = new Map();
  for (const look of fixed.filter(Boolean)) used.set(look, (used.get(look) ?? 0) + 1); // his picks count from the start
  const looks = [];
  let state = START;
  fixed.forEach((locked, i) => {
    const look = locked ?? chooseFor({ solver, i, state, rankedLine: ranked[i], used });
    if (look && !locked) used.set(look, (used.get(look) ?? 0) + 1);
    looks.push(look);
    state = advance(state, look, !locked);
  });
  return Object.freeze({ looks: Object.freeze(looks), ...explain({ looks, fixed, keys, banned }) });
}
