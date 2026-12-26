// Block: a hand-drawn loop round words. One stroke of the marker's ink that starts near the upper left, runs round
// without touching the letters and stops a little short, a little wider than it began. It is drawn in held poses.
// All sizes are px of the thing it lies on: the 1080 x 1920 picture, or the slip of a page close-up.
/** '#RRGGBB' -> [r, g, b] 0..1, for the inks. */
export const rgb = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);

export const POSES = Object.freeze([0.13, 0.29, 0.46, 0.63, 0.78, 0.91, 1]); // how much of the loop is there
export const HOLD = 2; // frames each pose stands
export const MOST_RINGS = 4;
const OPACITY = 0.84;
const SPIRAL = 0.09; // how much wider the loop is at its end than at its start
export const SQUARE = 3.6; // 2 is an ellipse; higher stays clear of a word's ends with less room above and below
const ROUND = 2.5; // round a thing on the picture, where there is room: nearer a hand's own loop

/** The loop round these boxes: centre, radii, where it starts, how far it goes, its lean and the pen's width. */
export function ringOf(boxes, seed, on = 'page') {
  const [left, top] = [Math.min(...boxes.map((b) => b.x)), Math.min(...boxes.map((b) => b.y))];
  const [right, bottom] = [Math.max(...boxes.map((b) => b.x + b.w)), Math.max(...boxes.map((b) => b.y + b.h))];
  const line = boxes[0].h;
  // round words it stays close: the lines above and below are only a third of a line away. A thing on the picture gets
  // more air, a heavier pen and a rounder loop, and a long one needs more at its ends
  const [beside, above, width, square] = on === 'screen'
    ? [Math.max(Math.min(80, Math.max(34, line * 0.6)), (right - left) * 0.15), Math.min(60, Math.max(28, line * 0.5)),
      Math.min(18, Math.max(12, line * 0.2)), ROUND]
    : [Math.max(20, line * 0.34, (right - left) * 0.045), Math.max(14, line * 0.25), Math.min(16, Math.max(9, line * 0.14)), SQUARE];
  return {
    cx: (left + right) / 2,
    cy: (top + bottom) / 2,
    rx: (right - left) / 2 + beside,
    ry: (bottom - top) / 2 + above,
    start: -2.55 + ((seed % 9) - 4) * 0.05,
    sweep: 2 * Math.PI - 0.34 - ((seed >>> 3) % 5) * 0.025,
    tilt: (seed & 1 ? 1 : -1) * (0.008 + ((seed >>> 5) % 5) * 0.003),
    width,
    square,
  };
}

/** The room the loop takes, with its stroke. */
export function ringBounds({ cx, cy, rx, ry, tilt, width }) {
  const [w, h] = [rx * (1 + SPIRAL) + width, ry * (1 + SPIRAL) + Math.abs(tilt) * rx + width];
  return { x: cx - w, y: cy - h, w: 2 * w, h: 2 * h };
}

/** The loops of these marks as they stand on part frame k: [cx, cy, rx, ry], [start, drawn, width, tilt] and tones. */
export function ringsAt(marks, k) {
  const [rings, pens, tones] = [0, 1, 2].map(() => new Float32Array(MOST_RINGS * 4));
  marks.filter((m) => m.ring && !(k >= m.until)).slice(0, MOST_RINGS).forEach(({ ring, at, colour }, i) => {
    const pose = Math.floor((Math.round(k) - at) / HOLD);
    const drawn = pose < 0 ? 0 : POSES[Math.min(pose, POSES.length - 1)] * ring.sweep;
    rings.set([ring.cx, ring.cy, ring.rx, ring.ry], i * 4);
    pens.set([ring.start, drawn, ring.width, ring.tilt], i * 4);
    tones.set([...rgb(colour), ring.square], i * 4);
  });
  return { rings, pens, tones };
}

export const circle = Object.freeze({
  id: 'circle',
  place: 'front',
  glsl: `
uniform vec4 uRing[${MOST_RINGS}];     // centre, radii
uniform vec4 uRingPen[${MOST_RINGS}];  // start angle, angle drawn so far, width, lean
uniform vec4 uRingTone[${MOST_RINGS}]; // colour, how square the loop is
float spread(vec2 c, float square) { return pow(pow(abs(c.x), square) + pow(abs(c.y), square), 1. / square); }
// the point of the loop an angle a after its start, from the centre
vec2 onRing(vec4 r, vec4 pen, float a, float square) {
  vec2 c = vec2(cos(pen.x + a), sin(pen.x + a));
  return c / spread(c, square) * r.zw * (1. + ${SPIRAL} * (a / 6.283185 - .4));
}
float ringCover(vec2 p, int i, uint seed) {
  vec4 r = uRing[i], pen = uRingPen[i];
  vec2 d = p - r.xy;
  if (pen.y <= 0. || abs(d.x) > r.z * 1.2 + 24. || abs(d.y) > r.w * 1.4 + 24.) return 0.;
  d = vec2(cos(pen.w) * d.x + sin(pen.w) * d.y, -sin(pen.w) * d.x + cos(pen.w) * d.y);
  vec2 q = d / r.zw;
  float square = uRingTone[i].a, len = spread(q, square);
  vec2 rise = sign(q) * pow(abs(q) / max(len, 1e-2), vec2(square - 1.)) / r.zw; // how fast len grows, per px
  float a = mod(atan(q.y, q.x) - pen.x, 6.283185);
  // a hand does not trace a shape exactly: a slow drift and a small shake
  float wave = (noise(vec2(a * r.z / 150., .5), seed) - .5) * pen.z * 1.1 + (noise(vec2(a * r.z / 40., 4.5), seed + 1u) - .5) * pen.z * .25;
  float across = (len - 1. - ${SPIRAL} * (a / 6.283185 - .4)) / max(length(rise), 1e-4) + wave;
  float off = a <= pen.y ? abs(across) : min(length(d - onRing(r, pen, pen.y, square)), length(d - onRing(r, pen, 0., square)));
  // pressed at the start, lifting toward the end
  float half_ = pen.z * .5 * (1.18 - .42 * a / 6.283185) * (.88 + .24 * noise(vec2(a * r.z / 26., 2.5), seed + 2u));
  float ragged = off - half_ + (noise(p / 3., seed + 3u) - .5) * 1.8;
  float streak = noise(vec2(a * r.z / 80., across / 2.6), seed + 4u);
  float tooth = .6 * noise(p / 2.1, seed + 5u) + .4 * noise(p / 6.5, seed + 6u);
  return (1. - smoothstep(-.9, .9, ragged)) * clamp(${OPACITY} * (.82 + .3 * streak) * (.84 + .32 * tooth), 0., .96);
}`,
});
