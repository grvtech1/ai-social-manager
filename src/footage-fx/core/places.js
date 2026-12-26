// The fixed places of a scene, bottom first, and the rule when two effects meet in one of them.
//   one      only one effect at a time: the second is refused, with the reason
//   stack    both are drawn, the later one on top
//   shared   drawn once, however many ask for it
//   multiply zooms multiply, and the total is capped
import { MOST_RINGS } from '../blocks/circle.js';

export const PLACES = Object.freeze({
  ground: Object.freeze({ meet: 'one', taken: 'Another effect already lays the picture on the desk here.' }),
  footage: Object.freeze({ meet: 'one', taken: 'Another effect already changes the timing of this picture.' }),
  wall: Object.freeze({ meet: 'stack' }),
  him: Object.freeze({ meet: 'shared' }),
  front: Object.freeze({ meet: 'stack' }),
  stamp: Object.freeze({ meet: 'one', taken: 'Another stamp is on screen here.' }),
  tag: Object.freeze({ meet: 'stack' }),
  camera: Object.freeze({ meet: 'multiply' }),
  page: Object.freeze({ meet: 'one', taken: 'A page is already on screen here.' }),
  print: Object.freeze({ meet: 'one', taken: 'The picture already stops here.' }),
  join: Object.freeze({ meet: 'one', taken: 'Another effect is already changing the picture here.' }),
  finish: Object.freeze({ meet: 'shared' }),
});

const together = (a, b) => a.hook === b.hook && a.startFrame < b.startFrame + b.frames && b.startFrame < a.startFrame + a.frames;

// a page fills the frame: nothing that changes the picture under it can be seen
const HIDDEN_BY_A_PAGE = ['ground', 'footage', 'wall', 'him', 'camera', 'stamp', 'tag', 'print'];
const HIDDEN = 'The page close-up covers the picture here.';

const CARRIED = 'A card on the desk would leave the marked words behind.';
const FULL = 'Four loops are already on screen here.';
const marksPicture = (e) => e.tracks.some((t) => t.place === 'front' && t.on === 'screen');
const lies = (e) => e.tracks.some((t) => t.place === 'ground');
const loops = (e) => e.tracks.filter((t) => t.shape === 'circle').length;

// what is behind him needs his own wall where the camera has it, and there is one of him to stand in front of it
export const ONE_BEHIND = 'Another effect behind you is already on screen here.';
const NOT_WITH_WALL = Object.freeze({ ground: 'A card on the desk would leave your wall behind.', stamp: 'Something on your wall is already here.', tag: 'Something on your wall is already here.' });
const STOPPED = 'The picture stops here, so this cannot run with it.';
const MOVES_A_STOP = ['camera', 'ground', 'footage', 'stamp', 'tag', 'front'];

/** Why these two sets of places cannot be behind or around him at once, or null. */
function behindClash(mine, others) {
  const both = (test) => test(mine, others) || test(others, mine);
  if (both((a, b) => (a.includes('wall') || a.includes('print')) && (b.includes('wall') || b.includes('print')))) return ONE_BEHIND;
  if (both((a, b) => a.includes('print') && b.some((place) => MOVES_A_STOP.includes(place)))) return STOPPED;
  if (mine.includes('wall')) return NOT_WITH_WALL[others.find((place) => Object.hasOwn(NOT_WITH_WALL, place))] ?? null;
  if (others.includes('wall')) return NOT_WITH_WALL[mine.find((place) => Object.hasOwn(NOT_WITH_WALL, place))] ?? null;
  return null;
}

/** Why `effect` ({ hook, startFrame, frames, tracks }) cannot share a scene with the ones already drawn, or null. */
export function cannotShare(effect, drawn) {
  const up = drawn.filter((other) => together(effect, other));
  if ((lies(effect) && up.some(marksPicture)) || (marksPicture(effect) && up.some(lies))) return CARRIED;
  if (loops(effect) && up.reduce((n, other) => n + loops(other), 0) >= MOST_RINGS) return FULL;
  const others = up.flatMap((other) => other.tracks.map((t) => t.place));
  const mine = effect.tracks.map((t) => t.place);
  if (others.includes('page') && mine.some((place) => HIDDEN_BY_A_PAGE.includes(place))) return HIDDEN;
  if (mine.includes('page') && others.some((place) => HIDDEN_BY_A_PAGE.includes(place))) return HIDDEN;
  const behind = behindClash(mine, others);
  if (behind) return behind;
  const clash = effect.tracks.find((t) => PLACES[t.place].meet === 'one' && others.includes(t.place));
  return clash ? PLACES[clash.place].taken : null;
}
