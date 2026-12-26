// Number tag: how large it is and where it may hang. Beside his head for preference, lower or higher when other things
// hang there. Pure, in px of a 1080 x 1920 picture.
import { coverProblem } from './rules.js';
import { keptClear } from './stamp.js';

export const TAG = Object.freeze({ w: 156, h: 200 });
const STEP = TAG.h + 36; // from one tag of a list to the next one under it
export const PIN_AT = 30; // px below the top edge: the pin, and the point it swings on
// frames since it arrives -> how it hangs; the second pose is the contact
export const POSES = Object.freeze([
  Object.freeze({ until: 2, scale: 1.08, swing: 0.1, lift: 30 }),
  Object.freeze({ until: 4, scale: 1, swing: -0.07, lift: 7 }),
  Object.freeze({ until: 6, scale: 1, swing: 0.04, lift: 9 }),
  Object.freeze({ until: Infinity, scale: 1, swing: 0, lift: 9 }),
]);
const EDGE = 20; // from the sides of the picture
const TOP = 230; // below the app's top bar

/** The room a tag takes over all its poses, from its top left corner, with a little to spare. */
function reach(turn) {
  const corners = POSES.flatMap(({ scale, swing }) => [[-TAG.w / 2, -PIN_AT], [TAG.w / 2, -PIN_AT], [-TAG.w / 2, TAG.h - PIN_AT], [TAG.w / 2, TAG.h - PIN_AT]]
    .map(([x, y]) => [
      TAG.w / 2 + scale * (Math.cos(turn + swing) * x - Math.sin(turn + swing) * y),
      PIN_AT + scale * (Math.sin(turn + swing) * x + Math.cos(turn + swing) * y),
    ]));
  const [left, top] = [Math.min(...corners.map((c) => c[0])) - 4, Math.min(...corners.map((c) => c[1])) - 4];
  return { x: left, y: top, w: Math.max(...corners.map((c) => c[0])) + 4 - left, h: Math.max(...corners.map((c) => c[1])) + 12 - top };
}

/**
 * { x, y } the top left corner of a tag and `room` what it takes over its poses, or null when there is no free place.
 * { face: { x, y }, him?: { boxes }, zones?: [{ name, x, y, w, h }], views, turn, seed, last?: { x, y } }
 * A list reads downwards or to the right, never back: `last` is the tag of it that hung before. Without one, a place
 * with room for two more under it comes first.
 */
export function placeTag({ face, him, zones = [], views = [[1, 0, 0]], turn = 0, seed, last }) {
  const seen = keptClear({ face, him, views });
  const [fx, fy] = [face.x * 1080, face.y * 1920];
  const room = reach(turn);
  const free = ({ x, y }) => {
    const taken = { x: x + room.x, y: y + room.y, w: room.w, h: room.h };
    const inside = taken.x >= EDGE && taken.x + taken.w <= 1080 - EDGE && taken.y >= TOP;
    return inside && !coverProblem([taken], { zones, him: { boxes: seen } });
  };
  // beside his head, then nearer the edges
  const beside = [fx + 262 - room.x, fx - 262 - room.x - room.w];
  const edges = [1080 - EDGE - room.x - room.w, EDGE - room.x];
  // left of him unless he stands well left: the app's buttons run down the right side
  const sides = face.x < 0.45 ? [...beside, ...edges] : [...beside.reverse(), ...edges.reverse()];
  // high beside his head first (the first row is flush under the app's top bar), then lower
  const rows = [TOP - room.y, ...[-430, -310, -190, 50, -70, 170, 290].map((dy) => fy + dy + ((seed % 5) - 2) * 6)];
  const grid = rows.flatMap((y) => sides.map((x) => ({ x, y })));
  const next = last
    ? [{ x: last.x, y: last.y + STEP }, { x: last.x + TAG.w + 72, y: last.y }]
    : grid.filter(({ x, y }) => free({ x, y: y + STEP }) && free({ x, y: y + 2 * STEP }));
  const at = [...next, ...grid].find(free);
  return at ? { ...at, room: { x: at.x + room.x, y: at.y + room.y, w: room.w, h: room.h } } : null;
}
