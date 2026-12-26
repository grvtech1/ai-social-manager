// Block: the camera. Zooms around a point that stays where it is on the screen (his eyes). A view is [s, tx, ty]: the
// picture point shown at screen point p is p * s + (tx, ty). Several zooms multiply, up to `room`.
import { progress } from '../core/motions.js';

const EASE_IN = 10; // frames over which the drift comes up to its speed

const soft = (frames) => (frames <= 0 ? 0 : frames - EASE_IN * (1 - Math.exp(-frames / EASE_IN)));

/** How many times one move enlarges the picture at moment t (frames). The drift goes on under the return: no bump. */
export function zoomOf({ peak, rise, drift, fall }, t) {
  const amount = (peak - 1) * progress(rise.motion, t, rise.at, rise.frames) + drift.perFrame * soft(t - drift.at);
  return Math.max(1, 1 + amount * (1 - progress('glide', t, fall.at, fall.frames)));
}

export function cameraAt(layers, t, room) {
  let [s, tx, ty] = [1, 0, 0];
  let cap = room;
  for (const layer of layers) {
    const zoom = zoomOf(layer, t);
    if (zoom > 1 && layer.room < cap) cap = layer.room; // a layer under the automatic zoom has less room than the part
    const k = 1 / zoom;
    [s, tx, ty] = [s * k, tx * k + layer.focus[0] * (1 - k), ty * k + layer.focus[1] * (1 - k)];
  }
  if (s >= 1 / cap) return [s, tx, ty];
  const held = (1 - 1 / cap) / (1 - s); // back towards the whole picture, around the same point
  return [1 / cap, tx * held, ty * held];
}

export const camera = Object.freeze({
  id: 'camera',
  place: 'camera',
  glsl: `
vec2 cameraView(vec2 p, vec4 v) { return p * v.x + v.yz; }`,
});
