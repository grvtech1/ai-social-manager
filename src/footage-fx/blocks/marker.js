// Block: marker strokes. A chisel tip with a slightly uneven edge, a little transparent, drag streaks and paper tooth in
// it, darker where two strokes lie on each other. The shader gets how far each stroke has grown, nothing about time.

import { MOST_RINGS, rgb } from './circle.js';

export const MOST_STROKES = 40; // 28 words at most, plus a piece for every line a stroke turns on
const OPACITY = { under: 0.82, through: 0.4 };
const HAND = 1.7; // how the grown length rises over a stroke's frames (1 = evenly)

/**
 * The strokes of these marks as they stand on part frame k: `rects` [x, y, grown width, height] and `tones`
 * [colour, opacity] each. A stroke is already on the paper on its first frame; the hand starts slowly and ends quickly.
 */
export function strokesAt(marks, k) {
  const grown = (s) => Math.min(1, Math.max(0, (k - s.at + 1) / s.frames)) ** HAND;
  const rects = new Float32Array(MOST_STROKES * 4);
  const tones = new Float32Array(MOST_STROKES * 4);
  const all = marks.filter((mark) => !(k >= mark.until)).flatMap((mark) => (mark.segments ?? []).map((s) => ({ ...s, tone: [...rgb(mark.colour), OPACITY[mark.stroke]] })));
  all.slice(0, MOST_STROKES).forEach((s, i) => {
    rects.set([s.x, s.y, s.w * grown(s), s.h], i * 4);
    tones.set(s.tone, i * 4);
  });
  return { rects, tones };
}

export const marker = Object.freeze({
  id: 'marker',
  place: 'front',
  glsl: `
uniform vec4 uStroke[${MOST_STROKES}]; // x, y, grown width, height
uniform vec4 uTone[${MOST_STROKES}];   // colour, opacity
uniform uint uInkSeed;
float strokeCover(vec2 p, vec4 r, float opacity, uint seed) {
  vec2 q = p - r.xy;
  if (r.z <= 0. || q.x < -14. || q.x > r.z + 14. || q.y < -r.w - 3. || q.y > r.w * 2. + 3.) return 0.;
  // a hand does not rule a line: a slow rise and fall that neighbouring strokes of one line share, and a small shake
  float wave = (noise(vec2(p.x / 170., r.y / 13.), uInkSeed) - .5) * r.w * .55 + (noise(vec2(p.x / 46., r.y / 13.), seed) - .5) * r.w * .14;
  float half_ = r.w * .5 * (.9 + .2 * noise(vec2(p.x / 24., r.y / 7.), seed + 1u));
  float tip = q.x + (q.y / r.w - .5) * min(r.w * .35, 8.); // the slanted chisel
  float d = max(max(-tip, tip - r.z), abs(q.y - r.w * .5 - wave) - half_) + (noise(p / 3., seed + 2u) - .5) * 1.8;
  float streak = noise(vec2(p.x / 80., q.y / 2.6), seed + 3u);
  float tooth = .6 * noise(p / 2.1, seed + 4u) + .4 * noise(p / 6.5, seed + 5u);
  return (1. - smoothstep(-.9, .9, d)) * clamp(opacity * (.82 + .3 * streak) * (.84 + .32 * tooth), 0., .96);
}
float cover(vec2 p, int i) { return strokeCover(p, uStroke[i], uTone[i].a, uInkSeed + uint(i) * 11u); }
// what the strokes leave of the light of the paper under p: two strokes on one spot are darker than one
vec3 inkThrough(vec2 p) {
  vec3 left = vec3(1.);
  float laid = 0.;
  for (int i = 0; i < ${MOST_STROKES}; i++) {
    float a = cover(p, i);
    // a second stroke on the same spot adds only a little: a shade darker, never a blot
    left = min(left, mix(vec3(1.), uTone[i].rgb, a)) * mix(vec3(1.), uTone[i].rgb, .22 * min(a, laid));
    laid = max(laid, a);
  }
  for (int i = 0; i < ${MOST_RINGS}; i++) {
    float a = ringCover(p, i, uInkSeed + uint(i) * 13u);
    left = min(left, mix(vec3(1.), uRingTone[i].rgb, a)) * mix(vec3(1.), uRingTone[i].rgb, .22 * min(a, laid));
    laid = max(laid, a);
  }
  return left;
}
// the strokes laid over the picture: colour times cover, and cover
vec4 inkOver(vec2 p) {
  vec4 sum = vec4(0.);
  for (int i = 0; i < ${MOST_STROKES}; i++) { float a = cover(p, i) * (1. - .75 * sum.a); sum = vec4(uTone[i].rgb * a, a) + sum * (1. - a); }
  for (int i = 0; i < ${MOST_RINGS}; i++) { float a = ringCover(p, i, uInkSeed + uint(i) * 13u) * (1. - .75 * sum.a); sum = vec4(uRingTone[i].rgb * a, a) + sum * (1. - a); }
  return sum;
}`,
});
