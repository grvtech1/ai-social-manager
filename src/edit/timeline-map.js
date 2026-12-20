// Pure: where a moment of his takes lands in the joined clip, and back (the one mapping the plan, the join's captions
// and the editor's player share). A plan's segments ([{ takeId, in, out, f0, f1, frames, speed? }], file clock, in
// output order) play one after another; a segment plays at its own speed, else at the plan's pace.
import { FPS } from './cut.js';

/**
 * Where moment t (file clock) of a part lands in the joined clip (s): the part starts at output frame `startFrame`
 * and plays its frames f0..f1 at `rate`. A moment outside the part is held to its nearer edge.
 */
export const outTime = (seg, t, rate) => (seg.startFrame + Math.max(0, Math.min(seg.f1 - seg.f0, (t - seg.in) * FPS)) / rate) / FPS;

/** The plan's segments with where each starts in the joined clip (startFrame) and the rate it plays at. */
function placed(edit) {
  const pace = edit.speed ?? 1;
  return edit.segments.reduce((out, s) => {
    const prev = out.at(-1);
    const startFrame = prev ? prev.startFrame + prev.frames : 0;
    return [...out, { ...s, startFrame, rate: s.speed ?? pace }];
  }, []);
}

/**
 * The mapping of a plan (buildEdit's result: { segments, speed }):
 * - toOutput(takeId, t): where moment t of the take (file clock) lands in the joined clip (s), or null when that
 *   moment was cut out;
 * - toSource(outT): { takeId, t } that the joined clip plays at outT (s), or null outside the clip;
 * - spanToOutput(takeId, from, to): the pieces of the take's [from, to) the clip keeps, in output order, each
 *   { from, to, start, end, rate, part } (take seconds and output seconds; rate = playback speed of that piece; part = the
 *   index of the plan's segment it comes from, in output order);
 * - seconds: the joined clip's length.
 */
export function timelineMap(edit) {
  const segs = placed(edit);
  const frames = segs.reduce((t, s) => t + s.frames, 0);
  const holds = (s, t) => t >= s.in - 1e-9 && t < s.out - 1e-9;
  const toOutput = (takeId, t) => {
    const seg = segs.find((s) => s.takeId === takeId && holds(s, t));
    return seg ? outTime(seg, t, seg.rate) : null;
  };
  const toSource = (outT) => {
    const f = outT * FPS;
    const seg = segs.find((s) => f >= s.startFrame - 1e-9 && f < s.startFrame + s.frames - 1e-9);
    if (!seg) return null;
    return { takeId: seg.takeId, t: Math.min(seg.out, seg.in + ((f - seg.startFrame) * seg.rate) / FPS) };
  };
  const spanToOutput = (takeId, from, to) => segs
    .flatMap((s, part) => (s.takeId === takeId && s.out > from && s.in < to ? [{ s, part }] : []))
    .map(({ s, part }) => {
      const a = Math.max(from, s.in);
      const b = Math.min(to, s.out);
      return { from: a, to: b, start: outTime(s, a, s.rate), end: outTime(s, b, s.rate), rate: s.rate, part };
    });
  return Object.freeze({ toOutput, toSource, spanToOutput, seconds: frames / FPS });
}
