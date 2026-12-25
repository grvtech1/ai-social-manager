// The fixed places of a scene, bottom first, and the rule when two effects meet in one of them.
//   one      only one effect at a time: the second is refused, with the reason
//   stack    both are drawn, the later one on top
//   shared   drawn once, however many ask for it
//   multiply zooms multiply, and the total is capped
export const PLACES = Object.freeze({
  ground: Object.freeze({ meet: 'one', taken: 'Another effect already lays the picture on the desk here.' }),
  footage: Object.freeze({ meet: 'one', taken: 'Another effect already changes the timing of this picture.' }),
  wall: Object.freeze({ meet: 'stack' }),
  him: Object.freeze({ meet: 'shared' }),
  front: Object.freeze({ meet: 'stack' }),
  camera: Object.freeze({ meet: 'multiply' }),
  join: Object.freeze({ meet: 'one', taken: 'Another effect is already at this change of picture.' }),
  finish: Object.freeze({ meet: 'shared' }),
});

const together = (a, b) => a.hook === b.hook && a.startFrame < b.startFrame + b.frames && b.startFrame < a.startFrame + a.frames;

/** Why `effect` ({ hook, startFrame, frames, tracks }) cannot share a scene with the ones already drawn, or null. */
export function cannotShare(effect, drawn) {
  const others = drawn.filter((other) => together(effect, other)).flatMap((other) => other.tracks.map((t) => t.place));
  const clash = effect.tracks.find((t) => PLACES[t.place].meet === 'one' && others.includes(t.place));
  return clash ? PLACES[clash.place].taken : null;
}
