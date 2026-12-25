// Block: torn paper. The old picture is a printed sheet: a ragged line runs down it beside his face, the crack opens
// from the top while the sheet still holds, then it lets go and both pieces fly out of the frame with weight. A torn edge
// shows the white inside of the paper, and each piece throws a flat printed shadow on the new picture under it.
// All sizes are px of a 1080 x 1920 picture. Every picture pixel is a pixel of one of the two shots.

const HOLD = 0.34; // the share of its time the sheet only cracks
const HELD = 0.12; // how far it has gone when it lets go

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

export const tear = Object.freeze({
  id: 'tear',
  place: 'join',
  glsl: `
uniform vec4 uTear; // the line's x at the top and at the bottom (shares of the width), seed
float tornAt(float y, uint seed) {
  // a long wander, small uneven bites and a hairy edge: no even teeth
  return mix(uTear.x, uTear.y, y / 1920.) * 1080. + (noise(vec2(y / 270., .5), seed) - .5) * 120.
    + (noise(vec2(y / 61., .5), seed + 1u) - .5) * 30. + (noise(vec2(y / 9.3, .5), seed + 2u) - .5) * 9.
    + (noise(vec2(y / 2.4, .5), seed + 7u) - .5) * 5.;
}
// the point of the sheet under screen point P, for the piece on side -1 (left) or 1 (right)
vec2 pieceAt(vec2 P, float side, float p) {
  float foot = uTear.y * 1080.;
  float turn = side * (.045 * smoothstep(0., .14, p) + .2 * p);
  vec2 go = vec2(side * ((side < 0. ? foot : 1080. - foot) + 220.) * p * p, 300. * p * p);
  vec2 d = P - go - vec2(foot, 1920.);
  return vec2(cos(turn) * d.x + sin(turn) * d.y, -sin(turn) * d.x + cos(turn) * d.y) + vec2(foot, 1920.);
}
// how far inside its piece the sheet point Q lies from the torn line; negative: not on the piece
float inside(vec2 Q, float side, uint seed) {
  if (Q.x < 0. || Q.x > 1080. || Q.y < 0. || Q.y > 1920.) return -1.;
  return side * (Q.x - tornAt(Q.y, seed));
}
bool covered(vec2 P, float p, uint seed) {
  return inside(pieceAt(P, -1., p), -1., seed) >= 0. || inside(pieceAt(P, 1., p), 1., seed) >= 0.;
}
vec3 torn(vec2 q, float p) {
  if (p <= 0.) return footageFrom(uA, q);
  uint seed = uint(uTear.z);
  vec2 P = q * vec2(1080., 1920.);
  for (float side = -1.; side < 2.; side += 2.) {
    vec2 Q = pieceAt(P, side, p);
    float d = inside(Q, side, seed);
    if (d < 0.) continue;
    // the white inside of the paper: wide on one piece, narrow on the other, its own ragged line, with fibres
    float wide = (side < 0. ? 34. : 13.) * (.15 + 1.7 * noise(vec2(Q.y / 83., 3.5), seed + 3u)) + 5. * noise(vec2(Q.y / 3., 7.5), seed + 4u);
    if (d > wide * min(1., p / .02)) return footageFrom(uA, Q / vec2(1080., 1920.));
    float fibre = noise(vec2(d / 2.2 + Q.y / 9., Q.y / 2.6), seed + 5u) - .5;
    return vec3(.962, .946, .906) * (1. + .11 * fibre) * (1. - .07 * smoothstep(.6, 1., d / wide));
  }
  float lift = min(1., p * 7.);
  float shade = (covered(P - vec2(10., 18.) * lift, p, seed) ? .2 : 0.) + (covered(P - vec2(24., 44.) * lift, p, seed) ? .13 : 0.)
    + (covered(P - vec2(42., 76.) * lift, p, seed) ? .08 : 0.);
  return footageFrom(uB, q) * (1. - shade);
}`,
});
