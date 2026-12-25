// Block: the footage. Catmull-Rom (bicubic) while it is nearly still, so an enlarged picture stays sharp; plain bilinear
// under a long blur, where the difference cannot be seen. It never leaves the picture: the edge pixel is the last one.

export const footage = Object.freeze({
  id: 'footage',
  place: 'footage',
  glsl: `
uniform sampler2D uA, uB;
uniform bool uSharp;
vec3 footageFrom(sampler2D t, vec2 uv) {
  if (!uSharp) return textureLod(t, uv, 0.).rgb;
  vec2 size = vec2(textureSize(t, 0)), p = uv * size - .5, i = floor(p), f = p - i;
  vec2 w0 = f * (-.5 + f * (1. - .5 * f)), w1 = 1. + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (.5 + f * (2. - 1.5 * f)), w3 = f * f * (-.5 + .5 * f), w12 = w1 + w2;
  vec2 a = (i - .5) / size, b = (i + .5 + w2 / w12) / size, c = (i + 2.5) / size;
  vec3 top = textureLod(t, vec2(a.x, a.y), 0.).rgb * w0.x + textureLod(t, vec2(b.x, a.y), 0.).rgb * w12.x + textureLod(t, vec2(c.x, a.y), 0.).rgb * w3.x;
  vec3 mid = textureLod(t, vec2(a.x, b.y), 0.).rgb * w0.x + textureLod(t, vec2(b.x, b.y), 0.).rgb * w12.x + textureLod(t, vec2(c.x, b.y), 0.).rgb * w3.x;
  vec3 low = textureLod(t, vec2(a.x, c.y), 0.).rgb * w0.x + textureLod(t, vec2(b.x, c.y), 0.).rgb * w12.x + textureLod(t, vec2(c.x, c.y), 0.).rgb * w3.x;
  return clamp(top * w0.y + mid * w12.y + low * w3.y, 0., 1.);
}`,
});
