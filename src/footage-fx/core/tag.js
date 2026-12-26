// Number tag: how large it is and where it may hang. Beside his head for preference, lower or higher when other things
// hang there. Pure, in px of a 1080 x 1920 picture.
import { coverProblem } from './rules.js';
import { keptClear } from './stamp.js';

export const TAG = Object.freeze({ w: 168, h: 214 });
export const PIN_AT = 30; // px below the top edge: the pin, and the point it swings on
// frames since it arrives -> how it hangs; the second pose is the contact
export const POSES = Object.freeze([
  Object.freeze({ until: 2, scale: 1.12, swing: 0.16, lift: 30 }),
  Object.freeze({ until: 4, scale: 1, swing: -0.1, lift: 7 }),
  Object.freeze({ until: 6, scale: 1, swing: 0.05, lift: 9 }),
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
 * last: the tag of the list that hangs already. The next one goes under it (over it when there is no room under).
 */
export function placeTag({ face, him, zones = [], views = [[1, 0, 0]], turn = 0, seed, last }) {
  const seen = keptClear({ face, him, views });
  const [fx, fy] = [face.x * 1080, face.y * 1920];
  const room = reach(turn);
  // beside his head, then nearer the edges; high beside his head first, so that a list fits under it
  const beside = [fx + 262 - room.x, fx - 262 - room.x - room.w];
  const edges = [1080 - EDGE - room.x - room.w, EDGE - room.x];
  // left of him unless he stands well left: the app's buttons run down the right side
  const sides = face.x < 0.45 ? [...beside, ...edges] : [...beside.reverse(), ...edges.reverse()];
  const rows = [-430, -310, -550, -190, 50, -670, -70, 170, 290].map((dy) => fy + dy + ((seed % 5) - 2) * 6);
  const column = last ? [TAG.h + 40, -(TAG.h + 70)].map((dy) => ({ x: last.x, y: last.y + dy })) : [];
  const free = ({ x, y }) => {
    const taken = { x: x + room.x, y: y + room.y, w: room.w, h: room.h };
    const inside = taken.x >= EDGE && taken.x + taken.w <= 1080 - EDGE && taken.y >= TOP;
    return inside && !coverProblem([taken], { zones, him: { boxes: seen } });
  };
  const at = [...column, ...rows.flatMap((y) => sides.map((x) => ({ x, y })))].find(free);
  return at ? { ...at, room: { x: at.x + room.x, y: at.y + room.y, w: room.w, h: room.h } } : null;
}
