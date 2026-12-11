// The exact search behind "Mix looks for me" (P1D D1). Pure and deterministic. A video has at most 10 lines, but the search stays
// cheap for any length: it is a memoised walk over (line, previous look, last three looks, clips picked), not a try-everything.
// What it minimises, in this order: lines left without a look (only when no look can be put there), neighbours that match
// (a pair counts when at least one of the two lines is mixed; two of his own picks are his call), then it follows the role
// preferences and the least-used tie-break. The clip rules (the cap, and at most one clip in any 4 lines) always hold.
export const CLIP = 'clip';
const CLIP_WINDOW = 4;
const UNASSIGNED = 1000; // the price of a line without a look: far above any number of matches
const START = Object.freeze({ prev: null, tail: Object.freeze([]), clips: 0 });

const pushTail = (tail, look) => [...tail, look].slice(-(CLIP_WINDOW - 1));
/** The state after a line got `look`; only a clip the mix picks counts against the cap (`mixed`), his own do not. */
const advance = (state, look, mixed) => ({ prev: look, tail: pushTail(state.tail, look), clips: state.clips + Number(mixed && look === CLIP) });

/** `fixed`: the look of every locked line, null for a free line. `keys`: the looks that can be picked. */
function makeSolver({ fixed, keys, cap, clipRules }) {
  const memo = new Map();
  const clipAllowed = (i, s) => !clipRules || (s.clips < cap && !s.tail.includes(CLIP) && !fixed.slice(i + 1, i + CLIP_WINDOW).includes(CLIP));
  const options = (i, s) => [...keys.filter((k) => k !== CLIP || clipAllowed(i, s)), null];
  const cost = (i, s, look) => (look === null ? UNASSIGNED : Number(look === s.prev) + Number(fixed[i + 1] === look));
  /** The cheapest total for lines i and on, from this state. */
  function best(i, s) {
    if (i >= fixed.length) return 0;
    const key = `${i}|${s.prev}|${s.tail.join(',')}|${s.clips}`;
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

/** Which matches are left, and why they could not be avoided (his picks, the clip limits, or too few looks). */
function explain({ looks, fixed, keys, cap }) {
  const pairs = looks.flatMap((look, i) => (i > 0 && look && look === looks[i - 1] && !(fixed[i] && fixed[i - 1]) ? [{ withLocked: Boolean(fixed[i] || fixed[i - 1]) }] : []));
  const strict = makeSolver({ fixed, keys, cap, clipRules: true }).best(0, START);
  const clipLimited = makeSolver({ fixed, keys, cap, clipRules: false }).best(0, START) < strict;
  return {
    forced: looks.map((look, i) => Boolean(look) && !fixed[i] && (look === looks[i - 1] || look === fixed[i + 1])),
    causes: { clips: clipLimited, locked: !clipLimited && pairs.some((p) => p.withLocked), fewLooks: !clipLimited && pairs.some((p) => !p.withLocked) },
    unassigned: looks.filter((look) => !look).length,
  };
}

/**
 * ranked[i]: the looks line i likes, best first. Returns frozen { looks, forced, causes, unassigned }: looks[i] is the final look of
 * line i (his pick, the mix's choice, or null when nothing can be put there); forced[i] says a mixed line matches a neighbour.
 */
export function searchLooks({ fixed, ranked, keys, cap }) {
  const solver = makeSolver({ fixed, keys, cap, clipRules: true });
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
  return Object.freeze({ looks: Object.freeze(looks), ...explain({ looks, fixed, keys, cap }) });
}
