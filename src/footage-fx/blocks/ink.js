// Block: a stamped word. A small slip of paper with the word printed on it in uneven ink, slapped onto the picture in four
// held poses; on contact the whole picture gives a very little. All sizes are px of a 1080 x 1920 picture.

import { ENTRY } from '../core/stamp.js';

// frames since the start -> how it stands. The third pose is the contact: that is the frame of the word.
const POSES = [
  { until: 2, ...ENTRY, lift: 40, press: 1 },
  { until: 4, scale: 1.09, turn: 0.05, rise: 9, lift: 22, press: 1 },
  { until: 6, scale: 0.95, turn: -0.012, rise: 0, lift: 3, press: 1.008 },
  { until: 8, scale: 1, turn: 0, rise: 0, lift: 7, press: 1.003 },
];
const RESTING = { ...POSES[3], press: 1 };

const poseOf = (j) => POSES.find((p) => j < p.until) ?? RESTING;

/** How the slip stands on part frame k: { scale, turn, rise, lift }, or null when it is not there. */
export function stampPose(stamp, k) {
  const j = Math.round(k) - stamp.at;
  if (j < 0 || j >= stamp.frames) return null;
  const { scale, turn, rise, lift } = poseOf(j);
  return { scale, turn: stamp.turn + turn, rise, lift };
}

/** How much the picture is enlarged by the stamps that touch it on frame k (held, so it never smears). */
export const pressAt = (stamps = [], k) => stamps.reduce((press, stamp) => {
  const j = Math.round(k) - stamp.at;
  return j < 0 || j >= stamp.frames ? press : press * poseOf(j).press;
}, 1);

const DETAIL = 2; // canvas px per picture px, so the first, largest pose is still sharp

/** The ink of the slip, white on clear: two frames and the word, fitted inside them. canvas(w, h): a new 2D context. */
export function paintStamp(stamp, { canvas, family }) {
  const { w, h } = stamp.box;
  const context = canvas(Math.ceil(w * DETAIL), Math.ceil(h * DETAIL));
  context.scale(DETAIL, DETAIL);
  const size = h / 1.55;
  Object.assign(context, { strokeStyle: '#fff', fillStyle: '#fff', textAlign: 'center', textBaseline: 'alphabetic', lineJoin: 'round' });
  for (const [inset, width] of [[0.1, 0.065], [0.2, 0.022]]) {
    context.lineWidth = width * size;
    context.beginPath();
    context.roundRect(inset * size, inset * size, w - 2 * inset * size, h - 2 * inset * size, (0.24 - inset / 2) * size);
    context.stroke();
  }
  context.font = `800 ${size}px ${family}`;
  const fit = Math.min(1, (w - 0.75 * size) / context.measureText(stamp.text).width);
  context.font = `800 ${size * fit}px ${family}`;
  const { actualBoundingBoxAscent: up, actualBoundingBoxDescent: down } = context.measureText(stamp.text);
  context.fillText(stamp.text, w / 2, h / 2 + (up - down) / 2);
  return context.canvas;
}

export const inkBlock = Object.freeze({
  id: 'ink',
  place: 'front',
  glsl: `
uniform mat3 uSlip;      // picture px -> slip px
uniform vec2 uSlipSize;
uniform sampler2D uWord;
uniform vec3 uRed;
uniform float uLift;
uniform uint uWordSeed;
float outside(vec2 q, vec2 size) { vec2 d = abs(q - size * .5) - size * .5; return length(max(d, 0.)) + min(max(d.x, d.y), 0.); }
/** The slip over the picture at point p: colour times cover, and cover. Its shadow is part of the cover. */
vec4 stampOver(vec2 p) {
  vec3 h = uSlip * vec3(p, 1.);
  vec2 s = h.xy / h.z;
  float shade = .24 * (1. - smoothstep(-uLift, uLift * 2.2, outside(s - vec2(.5, 1.) * uLift, uSlipSize)))
    + .14 * (1. - smoothstep(-2., 8., outside(s - vec2(1.5, 4.), uSlipSize)));
  float d = outside(s, uSlipSize) + (noise(s / 6., uWordSeed) - .5) * 3. + (noise(s / 29., uWordSeed + 1u) - .5) * 3.;
  float paper = clamp(.5 - d / max(fwidth(d), 1e-3), 0., 1.);
  float tooth = (noise(s / 1.7, 3u) - .5) * .05 + (noise(s / 90., 9u) - .5) * .05;
  vec3 face = vec3(.985, .962, .912) * (1. + tooth);
  // the ink: fuller here, starved there, with little dry pits, never pale all over
  vec2 wobble = vec2(noise(s / 4.5, uWordSeed + 2u), noise(s / 4.5, uWordSeed + 3u)) - .5;
  float ink = texture(uWord, (s + wobble * 2.2) / uSlipSize).a;
  float load = .8 + .26 * noise(s / 46., uWordSeed + 4u) + .1 * noise(s / 9., uWordSeed + 5u);
  float pits = smoothstep(.66, .86, noise(s / 2.6, uWordSeed + 6u)) * .5;
  face *= mix(vec3(1.), uRed, ink * clamp(load - pits, 0., 1.));
  return vec4(face * paper, paper + shade * (1. - paper));
}`,
});

/** Picture px -> slip px for the pose, column by column for the shader. */
export function slipMatrix({ box }, { scale, turn, rise }) {
  const [c, s] = [Math.cos(turn) / scale, Math.sin(turn) / scale];
  const [x, y] = [box.x + box.w / 2, box.y + box.h / 2 - rise];
  return new Float32Array([c, -s, 0, s, c, 0, box.w / 2 - (c * x + s * y), box.h / 2 - (c * y - s * x), 1]);
}
