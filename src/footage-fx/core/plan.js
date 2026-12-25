// Words, effects and the facts of the video -> parts, sounds and notes. Pure: it runs in Node (the render) and in the
// browser (the live preview) alike. Effects of one hook that are on screen together become one part with one scene.
import { zoomOf } from '../blocks/camera.js';
import { compileEffect } from './compile.js';
import { readEffect } from './controls.js';
import { holds, stressFrame, wordFrames } from './frames.js';
import { cannotShare } from './places.js';
import { GRAIN, PICK_AGAIN, WORDS_CUT, noPlace, oneSoundAtATime, refusal, warnings, zoomRoom } from './rules.js';

const FACE = Object.freeze({ x: 0.5, y: 0.4 }); // where his eyes are, as fractions of the picture
const TOO_MUCH = 'Together these zoom more than the limit, so the zoom is held at the limit.';

/** The frames the effect's words cover in this video, or null when none of them is played in its point. */
function spanOf(anchor, words) {
  const mine = words.filter((w) => w.takeId === anchor.takeId && w.sceneId === anchor.sceneId && w.index >= anchor.firstWord && w.index <= anchor.lastWord)
    .sort((a, b) => a.start - b.start);
  if (!mine.length) return null;
  const frames = mine.map(wordFrames);
  return { start: frames[0].start, end: Math.max(...frames.map((f) => f.end)), stress: stressFrame(mine[0]) };
}

const isBig = ({ big }, params) => big === true || !Object.entries(big.unless).every(([name, value]) => params[name] === value);

/** One effect alone: { drawn } or { refuse, nearestCut? }. */
function planOne(effect, { clip, words, face, effects }) {
  const { def, params, refuse } = readEffect(effect, effects);
  if (refuse) return { refuse };
  const { recipe } = def;
  if (!clip.presenter) return { refuse: 'This video has no presenter picture, so the effect is not drawn.' };
  if (!words.length) return { refuse: 'This clip has no word timing, so the effect is not drawn.' };
  const span = spanOf(effect.anchor, words);
  if (!span) return { refuse: effect.anchor.review && effect.anchor.why === PICK_AGAIN ? PICK_AGAIN : WORDS_CUT };
  const blocked = noPlace(recipe.hook, span.start, clip);
  if (blocked) return { refuse: blocked };
  const key = `${effect.id}|${effect.anchor.takeId}|${effect.anchor.firstWord}`;
  const made = compileEffect(recipe, params, { span, clip, face, key });
  if (made.refuse) return made;
  return { drawn: { ...made, id: effect.id, effect: effect.effect, hook: recipe.hook, big: isBig(recipe, params) } };
}

const end = (item) => item.startFrame + item.frames;

/** Effects in time order -> groups that share a part: only 'under' effects merge, when they are on screen together. */
const grouped = (drawn) => drawn.reduce((groups, item) => {
  const last = groups.findLast((g) => g[0].hook === item.hook);
  if (item.hook === 'under' && last && item.startFrame < Math.max(...last.map(end))) return groups.map((g) => (g === last ? [...g, item] : g));
  return [...groups, [item]];
}, []);

const shifted = (move, by) => ({ ...move, at: move.at - by });

function inputsOf(hook, startFrame, frames, change) {
  if (hook === 'under') return { a: { role: 'presenter', first: startFrame, count: frames, holdLast: false } };
  return {
    a: { role: 'joined', first: startFrame, count: change - startFrame, holdLast: true },
    b: { role: 'joined', first: change, count: startFrame + frames - change, holdFirst: true },
  };
}

function partOf(group, { clip, sounds }) {
  const { hook, change } = group[0];
  const startFrame = Math.min(...group.map((p) => p.startFrame));
  const frames = Math.max(...group.map(end)) - startFrame;
  const room = hook === 'under' ? zoomRoom(clip.zooms.find((r) => holds(r, startFrame))?.scale ?? 1) : 1;
  const tracks = group.flatMap((p) => p.tracks);
  const layers = tracks.filter((t) => t.place === 'camera').map(({ place: _place, rise, drift, fall, ...rest }) => (
    { ...rest, rise: shifted(rise, startFrame), drift: shifted(drift, startFrame), fall: shifted(fall, startFrame) }
  ));
  const slide = tracks.find((t) => t.place === 'join');
  // whether the zooms, frame by frame, really multiply past the limit (sharing a part does not mean they are up together)
  const over = layers.length > 1 && Array.from({ length: frames }, (_, k) => layers.reduce((z, l) => z * zoomOf(l, k), 1)).some((z) => z > room + 1e-9);
  const scene = {
    v: 1,
    shutter: Math.max(...group.map((p) => p.shutter)),
    fringe: Math.max(...group.map((p) => p.fringe)),
    room,
    grain: clip.grain ?? GRAIN,
    seed: startFrame,
    camera: layers,
    join: slide ? { at: slide.at - startFrame, frames: slide.frames, k: slide.k, axis: [...slide.axis] } : null,
  };
  const ids = group.map((p) => p.id);
  return {
    part: {
      id: ids.join('+'),
      hook,
      startFrame,
      frames,
      inputs: inputsOf(hook, startFrame, frames, change),
      scene,
      moments: Math.max(...group.map((p) => p.moments)),
      sounds: sounds.filter((s) => ids.includes(s.id)).map(({ cue, frame, level }) => ({ cue, frame, level })),
      notes: [...group.flatMap((p) => (p.note ? [p.note] : [])), ...(over ? [TOO_MUCH] : [])],
    },
    together: over ? { id: group.at(-1).id, effect: group.at(-1).effect, drawn: true, message: TOO_MUCH } : null,
  };
}

const noteOf = ({ id, effect }, drawn, message, extra = {}) => ({ id, effect, drawn, message, ...extra });

export function planFootage({ clip, words, effects = [], face = FACE, busy = [] }, registry) {
  const facts = { presenter: true, cuts: [], zooms: [], pages: [], splits: [], soundFrames: [], ...clip };
  const planned = effects.map((effect) => ({ effect, ...planOne(effect, { clip: facts, words, face, effects: registry }) }));
  const notes = planned.filter((p) => p.refuse).map((p) => noteOf(p.effect, false, p.refuse, p.nearestCut === undefined ? {} : { nearestCut: p.nearestCut }));
  const drawn = [];
  for (const item of planned.flatMap((p) => (p.drawn ? [p.drawn] : [])).sort((a, b) => a.startFrame - b.startFrame)) {
    const why = refusal(item, { clip: facts, busy }) ?? cannotShare(item, drawn);
    if (why) notes.push(noteOf(item, false, why));
    else drawn.push(item);
  }
  const sounds = oneSoundAtATime(drawn.flatMap((p) => p.sounds.map((s) => ({ id: p.id, ...s }))), facts.soundFrames);
  const built = grouped(drawn).map((group) => partOf(group, { clip: facts, sounds }));
  notes.push(...drawn.filter((p) => p.note).map((p) => noteOf(p, true, p.note)));
  notes.push(...built.flatMap((b) => (b.together ? [b.together] : [])));
  notes.push(...warnings(drawn, busy).map((w) => noteOf(drawn.find((p) => p.id === w.id), true, w.message)));
  return { parts: built.map((b) => b.part).sort((a, b) => a.startFrame - b.startFrame), sounds, notes };
}
