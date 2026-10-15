// The best takes for the whole video, chosen together (AI Edit plan, stage 4): for each point one
// attempt, the best scores with as few jumps between takes as possible (a cut from one take to
// another can jump in framing and light; inside one take it does not), never a part he excluded
// (a private call, a mistake). Then the cuts: never inside a word — from just before the first word
// to a breath after the last, snapped to the video's frames — and the transcript of the joined clip.
// The score a switch of takes must win back: a little for any cut between takes (his edits are jump
// cuts anyway), more the more the two takes differ in framing and light.
const SWITCH_COST = 0.03;
const FRAMING_COST = 0.25;
const BACKWARDS_COST = 0.02; // the same take, but an earlier part of it
export const CUT = Object.freeze({ lead: 0.12, breath: 0.2, guard: 0.02 });

const overlaps = (a, ranges = []) => ranges.some((r) => a.start < r.to && a.end > r.from);

/**
 * One attempt per point (or null when no take has it: record it again): DP over the points.
 * attempts: findAttempts() output; exclude: { [takeId]: [{ from, to }] } in seconds;
 * framing(takeA, takeB): 0–1, how different two takes look (0 = same framing and light).
 * Returns [{ sceneId, attempt | null, alternatives: [attempt] (the next best two) }].
 */
export function chooseTakes(scenes, attempts, { exclude = {}, framing = () => 0, switchCost = SWITCH_COST, framingCost = FRAMING_COST } = {}) {
  const usable = attempts.filter((a) => !overlaps(a, exclude[a.takeId]));
  const options = scenes.map((s) => usable.filter((a) => a.sceneId === s.id));
  const step = (prev, cur) => {
    if (!prev || !cur) return 0;
    if (prev.takeId !== cur.takeId) return switchCost + framingCost * framing(prev.takeId, cur.takeId);
    return cur.from < prev.from ? BACKWARDS_COST : 0;
  };
  // best[p][k]: the lowest cost ending with option k of point p (k = -1: no attempt for p).
  const layers = options.map((opts) => (opts.length ? opts : [null]));
  const cost = layers.map((l) => l.map(() => Infinity));
  const back = layers.map((l) => l.map(() => -1));
  layers[0].forEach((a, k) => { cost[0][k] = a ? 1 - a.score : 1; });
  for (let p = 1; p < layers.length; p += 1) {
    layers[p].forEach((a, k) => {
      layers[p - 1].forEach((prev, q) => {
        const c = cost[p - 1][q] + (a ? 1 - a.score : 1) + step(prev, a);
        if (c < cost[p][k]) {
          cost[p][k] = c;
          back[p][k] = q;
        }
      });
    });
  }
  const last = layers.length - 1;
  let k = cost[last].indexOf(Math.min(...cost[last]));
  const picks = [];
  for (let p = last; p >= 0; p -= 1) {
    picks.unshift(layers[p][k]);
    k = back[p][k];
  }
  return scenes.map((s, p) => ({
    sceneId: s.id,
    attempt: picks[p],
    alternatives: options[p].filter((a) => a !== picks[p]).sort((x, y) => y.score - x.score).slice(0, 2),
  }));
}

/** A time inside the gap [after, before] on a frame boundary: the one nearest `want`, else the gap's middle. */
function frameIn(want, after, before, fps) {
  const lo = Math.ceil(after * fps);
  const hi = Math.floor(before * fps);
  if (lo > hi) return Math.round(((after + before) / 2) * fps) / fps; // a gap under one frame
  return Math.min(hi, Math.max(lo, Math.round(want * fps))) / fps;
}

/**
 * The segments to join: [{ sceneId, takeId, in, out, words }] on each take's clock, in the video's
 * order. A cut is never inside a word: `in` falls between the word before and the first word
 * (CUT.lead before it), `out` between the last word and the next (a breath after it), both on
 * frames. `drop`: { [sceneId]: [{ start, end }] } — runs he added to leave out (the segment is
 * split round each). takes: { [takeId]: { words, duration } } (transcript words on its clock).
 */
export function cutList(choices, takes, { fps = 30, drop = {} } = {}) {
  const segments = [];
  for (const c of choices.filter((x) => x.attempt)) {
    const a = c.attempt;
    const words = takes[a.takeId].words;
    const duration = takes[a.takeId].duration ?? Infinity;
    // The attempt's first and last words on the take (by time: its words keep their times).
    const first = words.findIndex((w) => w.start >= a.start - 1e-6);
    const lastIdx = words.findLastIndex((w) => w.start < a.end - 1e-6);
    if (first < 0 || lastIdx < first) continue;
    const holes = [...(drop[c.sceneId] ?? [])].sort((x, y) => x.start - y.start);
    const pieces = [];
    let from = first;
    for (const h of holes) {
      const before = words.findLastIndex((w, i) => i >= from && i <= lastIdx && w.end <= h.start + 1e-6);
      const after = words.findIndex((w, i) => i > before && w.start >= h.end - 1e-6);
      if (before >= from && after > before && after <= lastIdx) {
        pieces.push([from, before]);
        from = after;
      }
    }
    pieces.push([from, lastIdx]);
    for (const [i0, i1] of pieces) {
      const prevEnd = i0 > 0 ? words[i0 - 1].end : 0;
      const nextStart = i1 + 1 < words.length ? words[i1 + 1].start : duration;
      const start = words[i0].start;
      const end = Number.isFinite(words[i1].end) ? words[i1].end : words[i1].start + 0.3;
      const cutIn = frameIn(Math.max(prevEnd + CUT.guard, start - CUT.lead), Math.max(0, prevEnd + CUT.guard), start, fps);
      const cutOut = frameIn(Math.min(nextStart - CUT.guard, end + CUT.breath), end, Math.min(duration, nextStart - CUT.guard), fps);
      segments.push({ sceneId: c.sceneId, takeId: a.takeId, in: cutIn, out: Math.max(cutOut, cutIn + 1 / fps), words: words.slice(i0, i1 + 1) });
    }
  }
  return segments;
}

/** The joined clip's transcript: each segment's words moved to where the segment lands. */
export function joinedWords(segments) {
  let t = 0;
  const out = [];
  for (const s of segments) {
    for (const w of s.words) out.push({ text: w.text, start: Math.max(0, w.start - s.in + t), end: Math.max(0, (Number.isFinite(w.end) ? w.end : w.start + 0.3) - s.in + t) });
    t += s.out - s.in;
  }
  return out.map((w) => ({ ...w, start: Math.round(w.start * 1000) / 1000, end: Math.round(w.end * 1000) / 1000 }));
}
