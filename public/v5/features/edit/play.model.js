// Play on Edit plays the video as it will be: its parts one after another (clock.model.js `pieces`), over what is cut and over the pauses made short, each at its own
// rate. Pure: for the second the player stands at, the part that plays and the second to go to. A part is { from, to, rate?, lead?, tail? }, seconds of the player.
const NEAR = 0.02; // s: this close before a part counts as in it (a video lands just before the second it was sent to)
const AHEAD = 0.02; // s: a jump is asked for so long before a part ends, a frame or so: the join leaves 0.06 s of quiet there (src/edit/cut.js TAIL_MIN)
const LATE = 1; // s: so far behind its end the player still comes from the part: its frames came late
export const AT_END = 0.1; // s: this close to the end of the video he stands at the end

const startOf = (p) => p.from - (p.lead ?? 0);
const endOf = (p) => p.to + (p.tail ?? 0);
const same = (p, q) => p.from === q.from && p.to === q.to;

/** The second one goes on where the first one ends: nothing is left out between them. */
export const touches = (p, next) => !p.tail && !next.lead && Math.abs(p.to - next.from) < 1e-3;

/** Second t lies in the part, or a hair beside it. */
export const holds = (p, t) => t >= startOf(p) - NEAR && t <= endOf(p) + NEAR;

/** The number of the part that second t belongs to: the one it was in, else the last one that starts before it in the recording; -1 before all of them. */
function partAt(parts, t, was) {
  const held = was ? parts.findIndex((p) => same(p, was)) : -1;
  if (held >= 0 && t >= startOf(was) - NEAR && t < endOf(was) + LATE) return held;
  return parts.reduce((best, p, n) => (startOf(p) - NEAR <= t && (best < 0 || startOf(p) > startOf(parts[best])) ? n : best), -1);
}

const OVER = Object.freeze({ part: null, seek: null });
const into = (part) => ({ part, seek: startOf(part) });

/**
 * The player is at second t, and was in part `was` a frame ago: { part, seek } the part that plays from here on, and the second to go to for it (null: it is there);
 * part null: the last one has played. ended: the file of the player is over.
 */
export function playStep(parts, t, was = null, ended = false) {
  let n = partAt(parts, t, was);
  if (n < 0) return parts.length ? into(parts[0]) : OVER;
  for (; ; n += 1) {
    const [p, next] = [parts[n], parts[n + 1]];
    const on = Boolean(next) && !ended && touches(p, next);
    if (!ended && t < endOf(p) - (next && !on ? AHEAD : 0)) return { part: p, seek: null };
    if (!next) return OVER;
    if (!on) return into(next);
  }
}

/** Where Play starts when he stands at second t: as playStep, and from the top when he is at the end; null when nothing is in the video. */
export function playFrom(parts, t, was = null) {
  const step = playStep(parts, t, was);
  const last = parts.at(-1);
  if (step.part && !(step.part === last && t >= endOf(last) - AT_END)) return step;
  return parts.length ? into(parts[0]) : null;
}
