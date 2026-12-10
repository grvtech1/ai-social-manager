// App v5 P1C (PR C4): times after cuts. Pure. The join cuts on his sound (src/edit/cut.js), so these are estimates: the
// screen says "Times are after cuts (about)". Rules: walk the kept words in order; between two of them, a gap with
// left-out words in it becomes min(gap before, gap after, rules.keep); a gap longer than rules.long becomes rules.keep;
// any other gap stays. Everything is divided by the pace (takePlan.speed, 1 to 1.05).
const FACE = Object.freeze({ long: 0.8, keep: 0.3 }); // src/edit/cut.js RULES.face

/** The join's face pause rules scaled by his pause scale (0.6 to 1.4; anything else = 1), as src/edit/cut.js scaledRules. */
export function pauseRules(scale = 1) {
  const n = Number(scale);
  const s = Math.min(1.4, Math.max(0.6, Number.isFinite(n) && n > 0 ? n : 1));
  return Object.freeze({ long: FACE.long * s, keep: FACE.keep * s });
}

/** { starts: [output start or null per word], end }: where each kept word starts on the output clock, and the length. */
export function outputClock(doc, { rules = FACE, speed = 1 } = {}) {
  const pace = Number(speed) >= 1 ? Number(speed) : 1;
  const words = doc.words;
  const gapBefore = (w, prev) => (w.i > prev.i + 1
    ? Math.min(words[prev.i + 1].start - prev.end, w.start - words[w.i - 1].end, rules.keep)
    : (w.start - prev.end > rules.long ? rules.keep : w.start - prev.end));
  let end = 0;
  let prev = null;
  const starts = words.map((w) => {
    if (!w.kept) return null;
    const at = prev ? end + Math.max(0, gapBefore(w, prev)) : 0;
    end = at + Math.max(0, w.end - w.start);
    prev = w;
    return at / pace;
  });
  return Object.freeze({ starts: Object.freeze(starts), end: end / pace, pace });
}

/** A line's output time: its first kept word's start, or null (nothing kept). */
export function lineTime(doc, clock, line) {
  const first = line.words.find((i) => typeof clock.starts[i] === 'number');
  return first === undefined ? null : clock.starts[first];
}

/** An insert's span on the output clock: { from, to } (its first and last kept word), or null when all its words are cut. */
export function insertSpan(doc, clock, ins) {
  const kept = doc.words.slice(ins.fromWord, ins.toWord + 1).filter((w) => typeof clock.starts[w.i] === 'number');
  if (!kept.length) return null;
  const last = kept.at(-1);
  return Object.freeze({ from: clock.starts[kept[0].i], to: clock.starts[last.i] + (last.end - last.start) / clock.pace });
}

/** Seconds as m:ss ('' for no time). */
export function clockText(seconds) {
  if (seconds === null || seconds === undefined || !Number.isFinite(Number(seconds))) return '';
  const s = Math.max(0, Math.floor(Number(seconds)));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** "1:12 → 0:54": the take's length, then the length after cuts. */
export const lengthText = (takeSeconds, outSeconds) => `${clockText(takeSeconds)} → ${clockText(outSeconds)}`;
