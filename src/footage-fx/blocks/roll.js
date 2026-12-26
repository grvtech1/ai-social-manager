// Block: print roll. The two shots are prints on one paper strip that is pulled up through the frame. While it moves
// each print draws in from the edges, so the paper shows round it; at both ends the picture is untouched.
// All sizes are px of a 1080 x 1920 picture.

const GAP = 96; // paper between the two prints, on top of their margins

export const roll = Object.freeze({
  id: 'roll',
  place: 'join',
  glsl: `
vec3 rolled(vec2 q, float s) {
  if (s <= 0.) return footageFrom(uA, q);
  if (s >= 1.) return footageFrom(uB, q);
  float open = smoothstep(0., .16, s) * (1. - smoothstep(.84, 1., s)); // how far the margins are open
  float keep = 1. - .085 * open;
  vec2 P = q * vec2(1080., 1920.);
  float y = P.y + s * ${1920 + GAP}.;
  bool next = y > ${1920 + GAP / 2}.;
  vec2 at = (vec2(P.x, next ? y - ${1920 + GAP}. : y) - vec2(540., 960.)) / keep + vec2(540., 960.);
  vec2 past = abs(at - vec2(540., 960.)) - vec2(540., 960.); // beyond the print's edge
  if (max(past.x, past.y) <= 0.) {
    vec2 uv = at / vec2(1080., 1920.);
    return next ? footageFrom(uB, uv) : footageFrom(uA, uv);
  }
  vec2 strip = vec2(P.x, y);
  float tooth = (noise(strip / 2.3, 11u) - .5) * .045 + (noise(strip / 70., 12u) - .5) * .05;
  // the print lies on the strip: a thin shade just under and beside it
  vec2 low = abs(at - vec2(542., 968.)) - vec2(540., 960.);
  float shade = .17 * open * (1. - smoothstep(0., 13., length(max(low, 0.))));
  return vec3(.962, .946, .906) * (1. + tooth) * (1. - shade);
}`,
});
