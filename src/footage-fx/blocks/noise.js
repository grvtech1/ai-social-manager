// Block: smooth noise from the integer hash of the finish block, the same on every chip. For paper fibres and ink.
const hash = (x, y, seed) => {
  let v = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 2246822519)) | 0;
  v = Math.imul(v ^ (v >>> 13), 1274126177);
  return ((v ^ (v >>> 16)) >>> 0) / 4294967296;
};

/** The same kind of smooth noise for what is painted on a canvas, 0 to 1. */
export function valueNoise(x, y, seed) {
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const ease = (t) => t * t * (3 - 2 * t);
  const [f, g] = [ease(x - i), ease(y - j)];
  const top = hash(i, j, seed) * (1 - f) + hash(i + 1, j, seed) * f;
  const low = hash(i, j + 1, seed) * (1 - f) + hash(i + 1, j + 1, seed) * f;
  return top * (1 - g) + low * g;
}

export const noise = Object.freeze({
  glsl: `
float noise(vec2 p, uint seed) {
  vec2 i = floor(p), f = p - i;
  f = f * f * (3. - 2. * f);
  uvec2 a = uvec2(ivec2(i) + 65536);
  return mix(mix(random(uvec3(a, seed)), random(uvec3(a + uvec2(1u, 0u), seed)), f.x),
    mix(random(uvec3(a + uvec2(0u, 1u), seed)), random(uvec3(a + uvec2(1u, 1u), seed)), f.x), f.y);
}`,
});
