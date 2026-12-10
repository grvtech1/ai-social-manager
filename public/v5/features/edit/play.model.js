// App v5 P1C (PR C4): Play on the take video skips the cut words. Pure: the kept stretches of the take (runs of
// neighbouring kept words, on the take's clock), and for the time the video is at: go on, jump, or stop.
const LEAD = 0.02; // s: a time this close before a stretch counts as inside it (the video lands just before a seek)

/** [{ from, to }]: runs of neighbouring kept words. */
export function playSpans(doc) {
  const spans = doc.words.reduce((out, w) => {
    if (!w.kept) return out;
    const last = out.at(-1);
    if (last && w.i === last.lastI + 1) return [...out.slice(0, -1), { ...last, to: w.end, lastI: w.i }];
    return [...out, { from: w.start, to: w.end, lastI: w.i }];
  }, []);
  return Object.freeze(spans.map(({ from, to }) => Object.freeze({ from, to })));
}

/** For the video at time t: { seek: null, stop: false } (go on), { seek: time } (jump to the next kept stretch) or { stop: true }. */
export function playStep(spans, t) {
  if (spans.some((s) => t >= s.from - LEAD && t < s.to)) return { seek: null, stop: false };
  const next = spans.find((s) => s.from > t);
  return next ? { seek: next.from, stop: false } : { seek: null, stop: true };
}

/** Where Play starts from time t: t inside a stretch, else the next stretch, else the first one; null when nothing is kept. */
export function playFrom(spans, t) {
  if (!spans.length) return null;
  if (spans.some((s) => t >= s.from && t < s.to)) return t;
  return (spans.find((s) => s.from > t) ?? spans[0]).from;
}
