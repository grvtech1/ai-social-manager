// Block: him, in front of what lies on his wall. Inside him (his cut-out 0.97 and more) the picture is the camera's own
// pixel. At his edge only the wall's share of a pixel is changed, so no rim of the wall stays round him. What lies on
// the wall takes the wall's own light and grain, and he casts a small soft shadow on it, away from the light of the
// room. Where nothing lies on the wall and no shadow falls, the picture is left as the camera filmed it.
import { finish } from './finish.js';
import { noise } from './noise.js';

export const SOLID = 0.97;
export const HIM_SHADE = 0.38; // how much of the light his shadow takes where it is deepest, in linear light
const FALL = Object.freeze({ side: 18, down: 22 }); // px his shadow falls from him

const luma = (data, i) => (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;

/**
 * The light of the room, read from the empty wall (RGBA): { level: its mean lightness, fall: [x, y] px his shadow
 * falls, away from the side the wall is lighter on }.
 */
export function lightOf({ data, width, height }) {
  const sum = [0, 0, 0];
  const count = [0, 0, 0];
  let all = 0;
  let seen = 0;
  const step = Math.max(1, Math.floor(width / 68));
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const light = luma(data, 4 * (y * width + x));
      const third = Math.floor((3 * x) / width);
      all += light;
      seen += 1;
      if (y < height * 0.6) { sum[third] += light; count[third] += 1; }
    }
  }
  const left = sum[0] / (count[0] || 1);
  const right = sum[2] / (count[2] || 1);
  return { level: all / (seen || 1), fall: [left >= right ? FALL.side : -FALL.side, FALL.down] };
}

export const HIM_UNIFORMS = ['uA', 'uHim', 'uWall', 'uThing', 'uSize', 'uFinish', 'uLit', 'uBox', 'uShow', 'uSwing', 'uDetail', 'uBlur', 'uSeed'];

/** Draws the camera's picture with what lies on the wall behind him, pixel for pixel of the video. */
export const HIM_SHADER = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D uA, uHim, uWall, uThing;
uniform vec2 uSize;
uniform vec4 uLit;     // the wall's mean lightness, where his shadow falls (px), how dark it is
uniform vec4 uBox[2];  // each word: x, y, w, h (px of the 1080 wide picture)
uniform vec2 uShow[2]; // how far it is painted on (1: all of it), and its size as it is pressed on
uniform vec3 uSwing;   // the pin a sheet swings on, and its angle
uniform float uDetail; // how much of the wall's grain shows through: paint takes it, paper hides it
uniform float uBlur;   // how broadly the wall's light is read
uniform uint uSeed;
out vec4 o;
${finish.glsl}
${noise.glsl}
float lightness(vec3 c) { return dot(c, vec3(.2126, .7152, .0722)); }
vec3 linear(vec3 c) { return pow(c, vec3(2.2)); }
// what lies on the wall under picture point p, premultiplied
vec4 thing(vec2 p) {
  vec2 q = p;
  float show = 1.;
  if (uSwing.z != 0.) {
    float c = cos(uSwing.z), s = sin(uSwing.z);
    q = uSwing.xy + mat2(c, -s, s, c) * (p - uSwing.xy);
  }
  for (int i = 0; i < 2; i++) {
    vec4 b = uBox[i];
    if (b.z <= 0. || p.x < b.x || p.y < b.y || p.x > b.x + b.z || p.y > b.y + b.w) continue;
    q = b.xy + .5 * b.zw + (p - b.xy - .5 * b.zw) / uShow[i].y;
    // a brush goes from left to right, ahead at the top, with a ragged front
    float front = b.x + uShow[i].x * (b.z + 90.) - (p.y - b.y) * .14;
    show = uShow[i].x >= 1. ? 1. : clamp((front - p.x - 26. * noise(p / 17., uSeed)) / 10., 0., 1.);
  }
  return texture(uThing, q * (uSize.x / 1080.) / uSize) * show;
}
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy); // row 0 is the top of the picture, as it was uploaded
  vec3 camera = texelFetch(uA, at, 0).rgb;
  float him = texelFetch(uHim, at, 0).r;
  o = vec4(camera, 1.);
  if (him >= ${SOLID}) return;
  float perPixel = 1080. / uSize.x;
  vec4 lies = thing(gl_FragCoord.xy * perPixel);
  vec2 from = gl_FragCoord.xy - uLit.yz / perPixel;
  float cast_ = 0.;
  for (int i = 0; i < 5; i++) {
    vec2 step_ = vec2(i == 1 ? 1. : i == 2 ? -1. : 0., i == 3 ? 1. : i == 4 ? -1. : 0.) * 13. / perPixel;
    cast_ += textureLod(uHim, (from + step_) / uSize, 3.6 - log2(perPixel)).r;
  }
  // full on what lies on the wall, faint on the bare wall, which has his own shadow already
  float shade = uLit.w * cast_ / 5. * (.3 + .7 * lies.a);
  if (lies.a <= 0. && shade < .004) return;
  vec2 uv = gl_FragCoord.xy / uSize;
  vec3 wall = texelFetch(uWall, at, 0).rgb;
  float level = lightness(textureLod(uWall, uv, uBlur - log2(perPixel)).rgb);
  float near = lightness(textureLod(uWall, uv, 3. - log2(perPixel)).rgb);
  // a little darker where the wall is, hardly ever lighter: ink and paper never shine
  float light = clamp(level / max(uLit.x, .05), .62, 1.05);
  float grain = clamp(lightness(wall) / max(near, .02), .84, 1.12);
  vec3 ink = clamp(lies.rgb / max(lies.a, .001) * light * mix(1., grain, uDetail), 0., 1.);
  // at his edge the wall's colour is the empty wall's; away from him the camera sees the wall itself
  vec3 bare = mix(camera, wall, smoothstep(.02, .25, him));
  vec3 behind = mix(linear(bare), linear(ink), lies.a) * (1. - shade);
  vec3 made = linear(camera) + (1. - him) * (behind - linear(bare));
  o = vec4(pow(clamp(made, 0., 1.), vec3(1. / 2.2)), 1.);
}`;
