// App v5 P1D (PR D4): Play all (pure). The shots move on the voice times: which shot is on at time t, the length, the clock.
// It previews the shots only; the final video is made later (Next: Check).

const FALLBACK_SECONDS = 3; // a line's share when neither the line times nor the video length are known

/** [{ lineId, n, from, to }] from the measured line times; an even split of the length when a time is missing. */
export function playSpans(state) {
  const lines = state.lines;
  const timed = lines.length > 0 && lines.every((l) => l.start !== null && l.end !== null && l.end > l.start);
  if (timed) return Object.freeze(lines.map((l) => Object.freeze({ lineId: l.lineId, n: l.n, from: l.start, to: l.end })));
  const share = state.seconds ? state.seconds / lines.length : FALLBACK_SECONDS;
  return Object.freeze(lines.map((l, i) => Object.freeze({ lineId: l.lineId, n: l.n, from: i * share, to: (i + 1) * share })));
}

/** The index of the span that holds t (from <= t < to); -1 before the start, after the end or between spans. */
export const shotAt = (spans, t) => spans.findIndex((s) => t >= s.from && t < s.to);

export const playLength = (spans) => (spans.length ? spans.at(-1).to : 0);

/** 48.2 -> '0:48'. */
export function clockText(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
