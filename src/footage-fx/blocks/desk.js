// Block: the owner's light paper desk and the paper on it, shared by the page close-up and the tilt card. Needs the
// noise block before it.
export const desk = Object.freeze({
  glsl: `
const vec3 DESK = vec3(.902, .867, .800), PAPER = vec3(.985, .966, .922);
vec3 fibres(vec2 p, float amount) {
  float n = (noise(p / 1.6, 3u) - .5) * .9 + (noise(vec2(p.x / 38., p.y / 2.7), 5u) - .5) * .7
    + (noise(vec2(p.x / 2.7, p.y / 41.), 7u) - .5) * .5 + (noise(p / 190., 9u) - .5) * 1.4;
  return vec3(1. + n * amount);
}
float outside(vec2 q, vec2 size) { vec2 d = abs(q - size * .5) - size * .5; return length(max(d, 0.)) + min(max(d.x, d.y), 0.); }`,
});
