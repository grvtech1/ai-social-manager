// Block: torn paper. The old picture is a printed sheet: a ragged line runs down it beside his face, the crack opens
// from the top while the sheet still holds, then it lets go and both pieces fly out of the frame with weight. A torn edge
// shows the white inside of the paper, and each piece throws a flat printed shadow on the new picture under it.
// All sizes are px of a 1080 x 1920 picture. Every picture pixel is a pixel of one of the two shots.
// The line is worked out here, row by row, and handed to the shader as a picture one pixel high: with the noise in the
// shader itself the graphics chip's compiler took 18 s to build it.

const HOLD = 0.34; // the share of its time the sheet only cracks
const HELD = 0.12; // how far it has gone when it lets go
export const ROWS = 1920;

/** How far the tear has gone (0..1) at moment t of the scene. */
export function tearAt({ at, frames }, t) {
  const u = Math.min(1, Math.max(0, (t - at) / frames));
  return u < HOLD ? HELD * (u / HOLD) ** 1.5 : HELD + (1 - HELD) * ((u - HOLD) / (1 - HOLD)) ** 1.7;
}

/** Where the line runs, as fractions of the width at the top and the bottom: well to one side of his face. */
export function tearLine(face, seed) {
  const beside = face.x <= 0.5 ? face.x + 0.24 : face.x - 0.24;
  const lean = (seed & 1 ? 1 : -1) * (0.03 + ((seed >>> 1) % 5) / 100);
  const inside = (x) => Math.min(0.82, Math.max(0.18, x));
  return { top: inside(beside + lean / 2), bottom: inside(beside - lean), seed: (seed >>> 4) % 4096 };
}

const hash = (i, seed) => {
  let h = Math.imul(i ^ 0x5bd1e995, 0x85ebca6b) ^ Math.imul(seed + 1, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
};

/** Smooth noise along a line, 0..1. */
const wave = (v, seed) => {
  const i = Math.floor(v);
  const f = v - i;
  return hash(i, seed) + (hash(i + 1, seed) - hash(i, seed)) * f * f * (3 - 2 * f);
};

/**
 * The torn line as RGBA bytes, one pixel for each row of the picture: R, G where it runs (16 bits, 1/16 px), B and A how
 * far the white inside of the paper shows on the left and on the right piece (thirds of a px).
 */
export function tearProfile({ top, bottom, seed }) {
  const bytes = new Uint8Array(ROWS * 4);
  for (let y = 0; y < ROWS; y += 1) {
    // a long wander, small uneven bites and a hairy edge: no even teeth
    const x = (top + (bottom - top) * (y / ROWS)) * 1080 + (wave(y / 270, seed) - 0.5) * 120
      + (wave(y / 61, seed + 1) - 0.5) * 30 + (wave(y / 9.3, seed + 2) - 0.5) * 7 + (wave(y / 2.4, seed + 7) - 0.5) * 5
      + Math.max(0, wave(y / 37, seed + 13) - 0.74) * 90; // here and there a flap stays behind
    // wide on one piece, narrow on the other, its own ragged line
    const white = (most, own) => most * (0.15 + 1.7 * wave(y / 83, seed + own)) + 5 * wave(y / 3, seed + own + 1);
    const at = Math.min(65535, Math.max(0, Math.round(x * 16)));
    bytes.set([at >> 8, at & 255, Math.min(255, Math.round(white(34, 3) * 3)), Math.min(255, Math.round(white(13, 11) * 3))], y * 4);
  }
  return bytes;
}

export const tear = Object.freeze({
  id: 'tear',
  place: 'join',
  glsl: `
uniform vec4 uTear;    // the line's x at the top and at the bottom (shares of the width), seed
uniform sampler2D uLine; // the torn line, a row to a pixel
vec4 lineRow(float y) { return texelFetch(uLine, ivec2(clamp(int(y), 0, ${ROWS - 1}), 0), 0) * 255.; }
// the point of the sheet under screen point P, for the piece on side -1 (left) or 1 (right)
vec2 pieceAt(vec2 P, float side, float p) {
  float foot = uTear.y * 1080.;
  float turn = side * (.045 * smoothstep(0., .14, p) + .2 * p);
  vec2 go = vec2(side * ((side < 0. ? foot : 1080. - foot) + 220.) * p * p, 300. * p * p);
  vec2 d = P - go - vec2(foot, 1920.);
  return vec2(cos(turn) * d.x + sin(turn) * d.y, -sin(turn) * d.x + cos(turn) * d.y) + vec2(foot, 1920.);
}
// how far inside its piece the sheet point Q lies: x from the torn line, y from the sheet's own edges; negative: outside
vec2 inside(vec2 Q, float side) {
  vec4 row = lineRow(Q.y);
  return vec2(side * (Q.x - (row.x * 256. + row.y) / 16.), min(min(Q.x, 1080. - Q.x), min(Q.y, 1920. - Q.y)));
}
// how much of the sheet lies over P, its edge spread over the given px: for the shadow under it
float covered(vec2 P, float p, float soft) {
  vec2 left = inside(pieceAt(P, -1., p), -1.), right = inside(pieceAt(P, 1., p), 1.);
  return smoothstep(-soft, soft, max(min(left.x, left.y), min(right.x, right.y)));
}
vec3 torn(vec2 q, float p) {
  if (p <= 0.) return footageFrom(uA, q);
  uint seed = uint(uTear.z);
  vec2 P = q * vec2(1080., 1920.);
  float px = 1080. / uSize.x, lift = min(1., p * 7.);
  // a close, firm shadow and a wider, softer one: the sheet stands off the next picture
  float shade = .24 * covered(P - vec2(9., 17.) * lift, p, 5.) + .2 * covered(P - vec2(30., 52.) * lift, p, 34.);
  vec3 colour = footageFrom(uB, q) * (1. - shade);
  for (float side = -1.; side < 2.; side += 2.) {
    vec2 Q = pieceAt(P, side, p);
    vec2 at = inside(Q, side);
    // loose fibres stand out of the torn edge
    float d = at.x + (noise(Q / 2.6, seed + 6u) - .5) * 5. + (noise(Q / vec2(9., 4.), seed + 9u) - .5) * 4.;
    float cover = clamp(min(d, at.y) / px + .5, 0., 1.);
    if (cover <= 0.) continue;
    // the white inside of the paper, with fibres; it shows as the crack opens
    vec4 row = lineRow(Q.y);
    float wide = (side < 0. ? row.z : row.w) / 3. * min(1., p / .02);
    float fibre = noise(vec2(d / 2.2 + Q.y / 9., Q.y / 2.6), seed + 5u) - .5;
    vec3 paper = vec3(.962, .946, .906) * (1. + .11 * fibre) * (1. - .07 * smoothstep(.6, 1., d / max(wide, 1.)));
    float printed = clamp((d - wide) / px + .5, 0., 1.);
    colour = mix(colour, mix(paper, footageFrom(uA, Q / vec2(1080., 1920.)), printed), cover);
  }
  return colour;
}`,
});
