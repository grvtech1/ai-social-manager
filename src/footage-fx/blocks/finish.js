// Block: the end of the line, once per frame. The camera's grain is put back where enlarging or blur took it away, and a
// faint dither stops banding. A picture at rest gets neither: it comes out as it went in.

/** Noise to add (standard deviation, 0..1) for a picture shown at view scale `s` (1 / zoom) and smeared `smear` pixels. */
export const grainSigma = (noise, s, smear) => noise * Math.sqrt(Math.max(0, 1 - (s * s) / (1 + smear / 2)));

export const finish = Object.freeze({
  id: 'finish',
  place: 'finish',
  glsl: `
uniform vec3 uFinish; // grain (standard deviation), dither (0 or 1), seed
float random(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z;
  return float(v.x >> 8u) / 16777216.;
}
vec3 finished(vec3 c) {
  uvec2 at = uvec2(gl_FragCoord.xy);
  uint seed = uint(uFinish.z);
  float grain = (random(uvec3(at, seed)) + random(uvec3(at, seed + 7919u)) - 1.) * uFinish.x * 2.449;
  float dither = (random(uvec3(at, seed + 104729u)) - random(uvec3(at, seed + 1299709u))) * uFinish.y * .5 / 255.;
  return c + grain + dither;
}`,
});
