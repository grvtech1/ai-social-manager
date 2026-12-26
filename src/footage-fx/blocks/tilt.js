// Block: tilt card. The picture becomes a print: it draws back, turns a little, tips away at the top and lies on the
// light paper desk with a white margin and its shadow, then comes up again. At both ends it is the picture itself,
// sampled the same way. Sizes are px of a 1080 x 1920 picture.

const settle = (u) => 1 - (1 - u) ** 3; // fast off the frame, soft onto the desk
const rise = (u) => u * u * (3 - 2 * u);
const share = (t, at, frames) => Math.min(1, Math.max(0, (t - at) / frames));

/** How far the picture lies on the desk (0 the picture itself, 1 the print at rest) at moment t of the scene. */
export function cardAt({ at, into, back, frames }, t) {
  return t < back ? settle(share(t, at, into)) : 1 - rise(share(t, back, frames));
}

/** Where a box of the picture comes to lie when the card is down (the inverse of the shader): its bounding box. */
export function onCard({ x, y, w, h }, lean) {
  const k = 0.055 / 960;
  const [c, s] = [Math.cos(lean), Math.sin(lean)];
  const corners = [[x, y], [x + w, y], [x, y + h], [x + w, y + h]].map(([px, py]) => {
    const [ux, uy] = [(px - 540) * 0.83, (py - 960) * 0.83];
    const dy = (1 - Math.sqrt(Math.max(0, 1 - 4 * k * uy))) / (2 * k);
    const dx = ux / (1 - k * dy);
    return [540 + c * dx - s * dy, 914 + s * dx + c * dy];
  });
  const [left, top] = [Math.min(...corners.map((q) => q[0])), Math.min(...corners.map((q) => q[1]))];
  return { x: left, y: top, w: Math.max(...corners.map((q) => q[0])) - left, h: Math.max(...corners.map((q) => q[1])) - top };
}

export const tilt = Object.freeze({
  id: 'tilt',
  place: 'ground',
  glsl: `
uniform vec2 uCard; // lean in radians, seed
vec3 carded(vec2 p, vec4 v) {
  float c = v.w;
  if (c <= 0.) return footageFrom(uA, cameraView(p, v));
  vec2 P = p * vec2(1080., 1920.);
  float turn = uCard.x * c;
  vec2 d = P - vec2(540., 960. - 46. * c);
  d = vec2(cos(turn) * d.x + sin(turn) * d.y, -sin(turn) * d.x + cos(turn) * d.y);
  // tipped away: the far (upper) edge is narrower than the near one
  float depth = 1. - .055 * c * d.y / 960.;
  vec2 s = d * depth / (1. - .17 * c) + vec2(540., 960.); // px of the picture
  float margin = 34. * c;
  vec2 size = vec2(1080., 1920.), q = s + margin, sheet = size + 2. * margin;
  vec3 colour = DESK * fibres(P, .045) * mix(1.045, .93, smoothstep(0., 2100., length(P - vec2(150., 120.))));
  float lift = 40. * c;
  colour *= 1. - .2 * (1. - smoothstep(-lift, lift * 2.4, outside(q - vec2(.6, 1.) * lift, sheet)))
    - .15 * (1. - smoothstep(-2., 10., outside(q - vec2(3., 6.), sheet)));
  float edge = outside(q, sheet) + (noise(q / 9., 41u) - .5) * 2.2 * c;
  float cover = clamp(.5 - edge / max(fwidth(edge), 1e-3), 0., 1.);
  if (cover <= 0.) return colour;
  bool printed = all(greaterThanEqual(s, vec2(0.))) && all(lessThanEqual(s, size));
  vec3 face = printed ? footageFrom(uA, cameraView(s / size, v)) : PAPER * fibres(s + 3000., .03);
  return mix(colour, face, cover);
}`,
});
