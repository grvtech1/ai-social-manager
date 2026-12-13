// App v5 P1C (PR C4): Play on the take video skips the cut words. Pure: the kept stretches of the take (runs of
// neighbouring kept words, on the take's clock), and for the time the video is at: go on, jump, or stop.
const LEAD = 0.02; // s: a time this close before a stretch counts as inside it (the video lands just before a seek)

/**
 * [{ from, to, rate? }]: runs of neighbouring kept words, a new run where the playback rate changes (a part with its own
 * speed, phase 1; else the pace). The pause at such a change plays at the pace, as the join plays it: a sped part
 * starts at its first word and ends at its last. `rate` is there only when it is not 1.
 */
export function playSpans(doc, pace = 1) {
  const spans = doc.words.reduce((out, w) => {
    if (!w.kept) return out;
    const last = out.at(-1);
    const rate = w.speed || pace;
    if (last && w.i === last.lastI + 1 && rate === last.rate) return [...out.slice(0, -1), { ...last, to: w.end, lastI: w.i }];
    if (last && w.i === last.lastI + 1) {
      const edge = w.speed ? w.start : last.to;
      return [...out.slice(0, -1), { ...last, to: edge }, { from: edge, to: w.end, lastI: w.i, rate }];
    }
    return [...out, { from: w.start, to: w.end, lastI: w.i, rate }];
  }, []);
  return Object.freeze(spans.map(({ from, to, rate }) => Object.freeze(rate === 1 ? { from, to } : { from, to, rate })));
}

/** The playback rate at time t: its span's rate, 1 outside every span. */
export function rateAt(spans, t) {
  const span = spans.find((s) => t >= s.from - LEAD && t < s.to);
  return span?.rate ?? 1;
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

