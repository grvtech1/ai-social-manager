// App v5 P1C (PR C4): times after cuts. Pure. The join cuts on his sound (src/edit/cut.js), so these are estimates: the
// screen says "Times are after cuts (about)". Rules: walk the kept words in order; between two of them, a gap with
// left-out words in it becomes min(gap before, gap after, rules.keep); a gap longer than rules.long becomes rules.keep;
// any other gap stays. Everything is divided by the pace (takePlan.speed, 1 to 1.05), or by a part's own speed (1.15 to
// 1.25, takePlan.speedRanges) inside that part.
const FACE = Object.freeze({ long: 0.8, keep: 0.3 }); // src/edit/cut.js RULES.face

/** The join's face pause rules scaled by his pause scale (0.6 to 1.4; anything else = 1), as src/edit/cut.js scaledRules. */
export function pauseRules(scale = 1) {
  const n = Number(scale);
  const s = Math.min(1.4, Math.max(0.6, Number.isFinite(n) && n > 0 ? n : 1));
  return Object.freeze({ long: FACE.long * s, keep: FACE.keep * s });
}

/**
 * { starts: [output start or null per word], end, pace, rates: [each word's playback rate] }: where each kept word
 * starts on the output clock, and the length. A word in a part with its own speed (phase 1, doc word.speed) plays at
 * that speed, and so does the pause between two words of that same part (not between two separate parts); everything else plays at the pace.
 * order: the words as they follow each other in the video, when that is not how he said them.
 */
export function outputClock(doc, { rules = FACE, speed = 1, order = doc.words } = {}) {
  const pace = Number(speed) >= 1 ? Number(speed) : 1;
  const words = doc.words;
  const gapBefore = (w, prev) => (w.i !== prev.i + 1
    ? Math.min((words[prev.i + 1]?.start ?? Infinity) - prev.end, w.start - (words[w.i - 1]?.end ?? -Infinity), rules.keep)
    : (w.start - prev.end > rules.long ? rules.keep : w.start - prev.end));
  let base = 0; // take seconds played at the pace (divided by it once, as the join does)
  let fast = 0; // output seconds of the parts at their own speed
  let prev = null;
  const startOf = new Map(order.filter((w) => w.kept).map((w) => {
    const gap = prev ? Math.max(0, gapBefore(w, prev)) : 0;
    if (prev && w.speed && prev.part === w.part) fast += gap / w.speed;
    else base += gap;
    const at = base / pace + fast;
    const length = Math.max(0, w.end - w.start);
    if (w.speed) fast += length / w.speed;
    else base += length;
    prev = w;
    return [w.i, at];
  }));
  const starts = words.map((w) => startOf.get(w.i) ?? null);
  const rates = words.map((w) => w.speed || pace);
  return Object.freeze({ starts: Object.freeze(starts), end: base / pace + fast, pace, rates: Object.freeze(rates) });
}

/** The clock with the sentences in the order of the video (rows: cap.model.js captionRows): a point he moved stands somewhere else in the video than in his recording. */
export function videoClock(doc, rows, clock) {
  if (rows.every((r, n) => n === 0 || r.k > rows[n - 1].k)) return clock;
  return outputClock(doc, { rules: doc.rules, speed: clock.pace, order: rows.flatMap((r) => doc.lines[r.k].words.map((i) => doc.words[i])) });
}

/**
 * (seconds of his recording) -> seconds of the video. In a pause that the video makes shorter, or cuts out, it waits at the end of the word before
 * and then runs up to the word that comes; when the video goes on somewhere else after that word, it only waits.
 */
export function videoTime(doc, clock) {
  const kept = doc.words.filter((w) => typeof clock.starts[w.i] === 'number');
  const inVideo = [...kept].sort((a, b) => clock.starts[a.i] - clock.starts[b.i]);
  const after = new Map(inVideo.map((w, n) => [w.i, inVideo[n + 1]?.i]));
  return (t) => {
    const n = kept.findLastIndex((w) => w.start <= t);
    const [w, next] = [kept[n], kept[n + 1]];
    if (!w) return next ? clock.starts[next.i] - (next.start - t) : 0;
    const at = (x) => clock.starts[w.i] + (x - w.start) / clock.rates[w.i];
    if (t < w.end || !next) return at(t);
    return after.get(w.i) === next.i ? Math.max(at(w.end), clock.starts[next.i] - (next.start - t) / clock.rates[next.i]) : at(w.end);
  };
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
  return Object.freeze({ from: clock.starts[kept[0].i], to: clock.starts[last.i] + (last.end - last.start) / (clock.rates?.[last.i] ?? clock.pace) });
}

/** Seconds as m:ss ('' for no time). */
export function clockText(seconds) {
  if (seconds === null || seconds === undefined || !Number.isFinite(Number(seconds))) return '';
  const s = Math.max(0, Math.floor(Number(seconds)));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** "1:12 → 0:54": the take's length, then the length after cuts. */
export const lengthText = (takeSeconds, outSeconds) => `${clockText(takeSeconds)} → ${clockText(outSeconds)}`;
