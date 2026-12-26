// Block: a number tag. A cut paper tag with a punched hole, pinned through it, its number printed in uneven ink. It is
// pinned in held poses, swinging on the pin until it hangs still. The art is painted once on a 2D canvas; the shader
// lays it on the picture with the tooth of paper and a flat shadow. Sizes are px of a 1080 x 1920 picture.
import { PIN_AT, POSES, TAG } from '../core/tag.js';

const DETAIL = 2; // canvas px per picture px
export { PIN_AT };

/** How the tag hangs on part frame k: { scale, turn, lift }, or null when it is not there. */
export function tagPose(tag, k) {
  const j = Math.round(k) - tag.at;
  if (j < 0 || j >= tag.frames) return null;
  const { scale, swing, lift } = POSES.find((p) => j < p.until);
  return { scale, turn: tag.turn + swing, lift };
}

// the same small numbers for the same tag every time
const scatter = (seed) => { let v = seed >>> 0; return () => { v = (Math.imul(v, 1664525) + 1013904223) >>> 0; return v / 4294967296; }; };

function outline(context, { w, h }) {
  context.beginPath();
  context.moveTo(34, 2);
  context.lineTo(w - 34, 2);
  context.lineTo(w - 3, 34);
  context.lineTo(w - 3, h - 14);
  context.quadraticCurveTo(w - 3, h - 3, w - 14, h - 3);
  context.lineTo(14, h - 3);
  context.quadraticCurveTo(3, h - 3, 3, h - 14);
  context.lineTo(3, 34);
  context.closePath();
}

/** The number alone, with dry pits where the ink did not take. */
function printed({ number, colour, seed }, { canvas, family }) {
  const context = canvas(TAG.w * DETAIL, TAG.h * DETAIL);
  context.scale(DETAIL, DETAIL);
  Object.assign(context, { fillStyle: colour, textAlign: 'center', textBaseline: 'alphabetic', font: `800 124px ${family}` });
  const { actualBoundingBoxAscent: up, actualBoundingBoxDescent: down } = context.measureText(number);
  context.fillText(number, TAG.w / 2, (TAG.h + PIN_AT + 20) / 2 + (up - down) / 2);
  context.globalCompositeOperation = 'destination-out';
  const next = scatter(seed);
  for (let i = 0; i < 900; i += 1) {
    context.globalAlpha = 0.25 + 0.6 * next();
    context.beginPath();
    context.arc(next() * TAG.w, next() * TAG.h, 0.3 + 1.1 * next(), 0, 2 * Math.PI);
    context.fill();
  }
  return context.canvas;
}

/** The whole tag on a clear ground: paper, frame, number, hole and pin. canvas(w, h): a new 2D context. */
export function paintTag(tag, { canvas, family }) {
  const context = canvas(TAG.w * DETAIL, TAG.h * DETAIL);
  context.scale(DETAIL, DETAIL);
  outline(context, TAG);
  context.fillStyle = '#f7f1e1';
  context.fill();
  context.lineWidth = 3;
  context.strokeStyle = tag.colour;
  context.globalAlpha = 0.85;
  context.stroke();
  context.globalAlpha = 1;
  context.drawImage(printed(tag, { canvas, family }), 0, 0, TAG.w, TAG.h);
  // the punched hole with its ring, and a flat-headed pin through it
  const disc = (x, y, r, fill) => { context.beginPath(); context.arc(x, y, r, 0, 2 * Math.PI); context.fillStyle = fill; context.fill(); };
  disc(TAG.w / 2, PIN_AT, 17, '#d9cfb8');
  disc(TAG.w / 2, PIN_AT, 9, '#b7ad98');
  disc(TAG.w / 2 + 3, PIN_AT + 5, 12, 'rgba(40, 30, 20, 0.28)');
  disc(TAG.w / 2, PIN_AT, 12, tag.colour);
  disc(TAG.w / 2 - 4, PIN_AT - 4, 3.5, 'rgba(255, 255, 255, 0.55)');
  return context.canvas;
}

export const tagBlock = Object.freeze({
  id: 'tag',
  place: 'front',
  glsl: `
uniform mat3 uSlip;    // picture px -> tag px
uniform vec2 uSlipSize;
uniform sampler2D uWord;
uniform float uLift;
uniform uint uWordSeed;
float cut(vec2 s) { return s.x < 0. || s.y < 0. || s.x > uSlipSize.x || s.y > uSlipSize.y ? 0. : 1.; }
/** The tag over the picture at point p: colour times cover, and cover, its shadow part of the cover. */
vec4 tagOver(vec2 p) {
  vec3 h = uSlip * vec3(p, 1.);
  vec2 s = h.xy / h.z;
  vec4 art = texture(uWord, s / uSlipSize) * cut(s);
  art.rgb *= 1. + (noise(s / 1.8, uWordSeed) - .5) * .07 + (noise(s / 55., uWordSeed + 1u) - .5) * .06;
  // the shadow of the same shape, lower and softer the further it is from the wall
  vec2 low = s - vec2(.45, 1.) * uLift;
  float shade = .3 * textureLod(uWord, low / uSlipSize, 2.5 + uLift / 14.).a * cut(low);
  return vec4(art.rgb, art.a + shade * (1. - art.a));
}`,
});

/** Picture px -> tag px: the tag turns and grows about its pin. */
export function tagMatrix({ box }, { scale, turn }) {
  const [c, s] = [Math.cos(turn) / scale, Math.sin(turn) / scale];
  const [x, y] = [box.x + box.w / 2, box.y + PIN_AT];
  return new Float32Array([c, -s, 0, s, c, 0, box.w / 2 - (c * x + s * y), PIN_AT - (c * y - s * x), 1]);
}
