// One program from the blocks: the whole scene is evaluated at each moment of the shutter and the moments are averaged in
// linear light, then finished once.
import { camera } from '../blocks/camera.js';
import { finish } from '../blocks/finish.js';
import { footage } from '../blocks/footage.js';
import { join } from '../blocks/join.js';
import { MOST_MOMENTS } from './state.js';

export const VERTEX = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., 0., 1.); }`;

export const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform vec2 uSize;
uniform int uN;
uniform bool uFringed, uJitter;
uniform vec4 uView[${MOST_MOMENTS + 1}]; // s, tx, ty, slide
uniform vec4 uFringe;
out vec4 o;
${footage.glsl}
${camera.glsl}
${join.glsl}
${finish.glsl}
vec3 scene(vec2 p, vec4 v) { return joined(cameraView(p, v), v.w); }
vec3 moment(vec2 p, vec4 v) {
  return uFringed ? vec3(scene(p, v + uFringe).r, scene(p, v).g, scene(p, v - uFringe).b) : scene(p, v);
}
void main() {
  vec2 p = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y) / uSize; // (0, 0) is the top left of the picture
  vec3 colour;
  if (uN == 1) {
    colour = moment(p, mix(uView[0], uView[1], .5));
  } else {
    float shift = uJitter ? random(uvec3(gl_FragCoord.xy, uFinish.z)) : .5;
    vec3 sum = vec3(0.);
    for (int i = 0; i < uN; i++) sum += pow(moment(p, mix(uView[i], uView[i + 1], shift)), vec3(2.2));
    colour = pow(sum / float(uN), vec3(1. / 2.2));
  }
  o = vec4(finished(colour), 1.);
}`;
