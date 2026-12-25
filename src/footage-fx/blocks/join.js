// Block: two shots side by side, sliding (other kinds of join have their own file). Every pixel is a pixel of one of the two: nothing is mirrored or made up.
// `axis` steps from the old picture to the new one; at slide 0 the screen shows the old one, at 1 the new one.
import { through } from '../core/motions.js';
import { tearAt } from './tear.js';

/** How far the join has gone (0 the old picture, 1 the new one) at moment t. */
export const slideAt = (join, t) => (join.kind === 'tear' ? tearAt(join, t) : through((t - join.at) / join.frames, join.k));

export const join = Object.freeze({
  id: 'join',
  place: 'join',
  glsl: `
uniform vec2 uAxis;
vec3 joined(vec2 q, float slide) {
  vec2 at = q + uAxis * clamp(slide, 0., 1.);
  bool next = any(lessThan(at, vec2(0.))) || any(greaterThan(at, vec2(1.)));
  return next ? footageFrom(uB, at - uAxis) : footageFrom(uA, at);
}`,
});
