// One program for each way of drawing a moment, built from the blocks it needs: the whole scene is evaluated at each
// moment of the shutter and the moments are averaged in linear light, then finished once. One program with every way in
// it took the graphics chip's compiler (Direct3D) minutes to build, because it copies every function into its caller.
import { camera } from '../blocks/camera.js';
import { desk } from '../blocks/desk.js';
import { finish } from '../blocks/finish.js';
import { footage } from '../blocks/footage.js';
import { join } from '../blocks/join.js';
import { noise } from '../blocks/noise.js';
import { roll } from '../blocks/roll.js';
import { tear } from '../blocks/tear.js';
import { tilt } from '../blocks/tilt.js';
import { MOST_MOMENTS } from './state.js';

// a block's code is written after the code it calls
const ORDER = Object.freeze([footage, camera, join, finish, noise, tear, roll, desk, tilt]);

/** The ways a moment is drawn: its blocks, what scene(p, v) returns, and whether the colours can be fringed. */
const KINDS = Object.freeze({
  slide: Object.freeze({ blocks: [join], scene: 'joined(cameraView(p, v), v.w)', fringe: true }),
  tear: Object.freeze({ blocks: [join, noise, tear], scene: 'torn(cameraView(p, v), v.w)' }),
  roll: Object.freeze({ blocks: [join, noise, roll], scene: 'rolled(cameraView(p, v), v.w)' }),
  card: Object.freeze({ blocks: [noise, desk, tilt], scene: 'carded(p, v)' }),
});

export const VERTEX = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., 0., 1.); }`;

/** Which program draws part frame k. */
export const kindOf = (scene) => (scene.cards ? 'card' : scene.join?.kind ?? 'slide');

/** The fragment shader of one of those kinds. */
export function fragment(kind) {
  const { blocks, scene, fringe } = KINDS[kind];
  const parts = [...new Set([footage, camera, finish, noise, ...blocks])];
  const moment = fringe
    ? 'uFringed ? vec3(scene(p, v + uFringe).r, scene(p, v).g, scene(p, v - uFringe).b) : scene(p, v)'
    : 'scene(p, v)';
  return `#version 300 es
precision highp float;
precision highp int;
uniform vec2 uSize;
uniform int uN;
uniform bool uFringed, uJitter;
uniform vec4 uView[${MOST_MOMENTS + 1}]; // s, tx, ty, slide
uniform vec4 uFringe;
out vec4 o;
${ORDER.filter((block) => parts.includes(block)).map((block) => block.glsl).join('\n')}
vec3 scene(vec2 p, vec4 v) { return ${scene}; }
vec3 moment(vec2 p, vec4 v) { return ${moment}; }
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
}
