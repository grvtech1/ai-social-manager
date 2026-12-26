// What the chip needs for one frame, worked out from the scene and the frame number alone: how many moments of the
// shutter to draw, the view at each, the colour fringe and the finish. Pure, so it is tested without a browser.
import { cameraAt } from '../blocks/camera.js';
import { grainSigma } from '../blocks/finish.js';
import { pressAt } from '../blocks/ink.js';
import { slideAt } from '../blocks/join.js';
import { cardAt } from '../blocks/tilt.js';

export const MOST_MOMENTS = 64;
const STILL = 0.75; // output pixels: less movement than this within the shutter is drawn once
const SPACING = 1.5; // output pixels between two moments
const FRINGE_FRAMES = 0.04; // red and blue see the picture this much apart in time (at fringe 1)
const FRINGE_MOST = 3; // pixels at 1080 wide

/** How far the join, or the card on the desk, has gone at moment t. */
export const gone = (scene, t) => (scene.cards ? Math.max(...scene.cards.map((card) => cardAt(card, t))) : scene.join ? slideAt(scene.join, t) : 0);

/** [s, tx, ty, slide] at moment t of a scene. A stamp presses the picture a little, around where it lands. */
export function viewAt(scene, t) {
  const [s, tx, ty] = cameraAt(scene.camera, t, scene.room);
  const slide = gone(scene, t);
  const press = pressAt(scene.stamps, t);
  if (press === 1) return [s, tx, ty, slide];
  const { box } = scene.stamps.find((stamp) => pressAt([stamp], t) !== 1);
  const [x, y] = [(box.x + box.w / 2) / 1080, (box.y + box.h / 2) / 1920];
  return [s / press, tx + x * s * (1 - 1 / press), ty + y * s * (1 - 1 / press), slide];
}

const CORNERS = [[0, 0], [1, 0], [0, 1], [1, 1]];

/** The furthest a point of the picture moves on the output, in pixels, between two views. */
export function travel(from, to, { width, height, axis = [0, 0] }) {
  const corner = Math.max(...CORNERS.map(([x, y]) => Math.hypot(
    ((x * from[0] + from[1] - to[1]) / to[0] - x) * width,
    ((y * from[0] + from[2] - to[2]) / to[0] - y) * height,
  )));
  return corner + Math.abs(to[3] - from[3]) * (Math.abs(axis[0]) * width + Math.abs(axis[1]) * height);
}

/** For part frame k drawn at width x height with at most `max` moments. `views` holds n + 1 views across the shutter. */
export function frameState(scene, k, { width, height, max }) {
  // a card draws in from the edges by about this share of the picture
  const size = { width, height, axis: scene.cards ? [0.1, 0.1] : scene.join?.axis };
  const at = (share) => viewAt(scene, k + (share - 0.5) * scene.shutter);
  const along = [0, 0.25, 0.5, 0.75, 1].map(at);
  const smear = along.slice(1).reduce((sum, view, i) => sum + travel(along[i], view, size), 0);
  const most = Math.max(1, Math.min(max, MOST_MOMENTS));
  const n = smear < STILL ? 1 : Math.min(most, Math.max(2, Math.ceil(smear / SPACING)));
  const views = new Float32Array((n + 1) * 4);
  for (let i = 0; i <= n; i += 1) views.set(at(i / n), i * 4);

  const scale = width / 1080;
  const middle = along[2];
  const apart = scene.fringe * FRINGE_FRAMES;
  const ahead = viewAt(scene, k + apart);
  const behind = viewAt(scene, k - apart);
  const shift = middle.map((_, i) => (ahead[i] - behind[i]) / 2);
  const px = travel(middle, middle.map((v, i) => v + shift[i]), size);
  const fringe = px < 0.2 || smear > 40 * scale ? [0, 0, 0, 0] : shift.map((v) => v * Math.min(1, (FRINGE_MOST * scale) / px));

  return {
    n,
    views,
    smear,
    fringe,
    sharp: smear < 6 * scale,
    jitter: smear / n > 2, // too far apart to read as one smear: each pixel takes its own moments
    grain: grainSigma(scene.grain, middle[0], smear),
    dither: n > 1 || middle[0] < 1,
    seed: scene.seed + k,
  };
}
