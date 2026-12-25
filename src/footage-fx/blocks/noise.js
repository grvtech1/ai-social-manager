// Block: smooth noise from the integer hash of the finish block, the same on every chip. For paper fibres and ink.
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
