// #/edit/<id>?at=17.2, the way from a line on Check (features/review/ways.model.js): Edit opens on the sentence that plays at that second of
// the video, with the player there. First with the estimate of the times, once more when the join's own times are there; his first press ends it.
import { lineTime, takeTime } from './clock.model.js';

const LATE = 0.05; // s: a sentence that starts this much after the asked second is meant

/** The sentence that plays at second `t` of the video, or null. */
export function lineAt(doc, clock, t) {
  const timed = doc.lines.map((line) => ({ line, from: lineTime(doc, clock, line) })).filter((x) => x.from !== null && x.from <= t + LATE);
  return timed.reduce((best, x) => (!best || x.from >= best.from ? x : best), null)?.line ?? null;
}

/** at: what the address says. now(): { doc, clock }. open(k): the sentence, seen and open. seek(t): a second of his recording. */
export function createArrival({ at, now, open, seek }) {
  const given = at === undefined || at === '' ? NaN : Number(at);
  let wanted = Number.isFinite(given) && given >= 0 ? given : null;
  return Object.freeze({
    look() {
      const { doc, clock } = now();
      if (wanted === null || !doc || !clock?.pieces?.length) return;
      const line = lineAt(doc, clock, wanted);
      if (line) open(line.k);
      seek(takeTime(clock)(wanted));
      if (!clock.about) wanted = null;
    },
    end() { wanted = null; },
  });
}
