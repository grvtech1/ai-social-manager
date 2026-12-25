// The one entry of the footage-effects engine. It plans, it runs nothing, and it imports nothing of the app.
//
// planFootage({ clip, words, effects, face, busy }) -> { parts, sounds, notes }
//   clip    { frames, presenter = true, cuts: [frame], zooms: [{ startFrame, frames, scale }], pages: [{ startFrame, frames }],
//             splits: [{ startFrame, frames }], soundFrames: [frame] } of the finished video. cuts = first frame of a new
//             picture; zooms = the automatic zoom already in the presenter picture; pages = full-screen pages.
//   words   [{ takeId, index, sceneId, start, end }] as the video plays them, in seconds (placeWords' result).
//   effects editSettings.effects.   face { x, y } fractions of the picture.   busy [{ what, startFrame, frames }].
//   parts   [{ id, effect, hook, startFrame, frames, steps: [{ tool: 'ffmpeg', graph }], change?, hardEdge? }]
//   sounds  [{ id, frame, name }]   notes [{ id, effect, drawn, message, nearestCut? }]
import { wordFrames } from './frames.js';
import { EFFECTS } from './registry.js';
import { PICK_AGAIN, WORDS_CUT, noPlace, oneSoundAtATime, refusal, warnings } from './rules.js';

export { ENGINE_VERSION } from './version.js';

const FACE = Object.freeze({ x: 0.5, y: 0.4 });

/** The frames the effect's words cover in this video, or null when none of them is played in its point. */
function spanOf(anchor, words) {
  const mine = words.filter((w) => w.takeId === anchor.takeId && w.sceneId === anchor.sceneId && w.index >= anchor.firstWord && w.index <= anchor.lastWord).map(wordFrames);
  return mine.length ? { start: Math.min(...mine.map((f) => f.start)), end: Math.max(...mine.map((f) => f.end)) } : null;
}

/** One effect alone: { part } or { refuse, nearestCut? }. */
function planOne(effect, { clip, words, face }) {
  const def = EFFECTS[effect.effect];
  if (!def) return { refuse: 'This app does not know this effect, so it is not drawn.' };
  if (!clip.presenter) return { refuse: 'This video has no presenter picture, so the effect is not drawn.' };
  if (!words.length) return { refuse: 'This clip has no word timing, so the effect is not drawn.' };
  const span = spanOf(effect.anchor, words);
  if (!span) return { refuse: effect.anchor.review && effect.anchor.why === PICK_AGAIN ? PICK_AGAIN : WORDS_CUT };
  const blocked = noPlace(def.hook, span.start, clip);
  if (blocked) return { refuse: blocked };
  const params = { ...def.defaults, ...effect.params };
  const planned = def.plan({ params, span, clip, face });
  if (planned.refuse) return planned;
  return { part: { ...planned, id: effect.id, effect: effect.effect, hook: def.hook, big: def.big(params), sounds: def.sounds(planned) } };
}

const asPart = ({ id, effect, hook, startFrame, frames, graph, change, hardEdge }) => ({
  id, effect, hook, startFrame, frames, steps: [{ tool: 'ffmpeg', graph }], ...(change === undefined ? {} : { change, hardEdge }),
});
const noteOf = ({ id, effect }, drawn, message, extra = {}) => ({ id, effect, drawn, message, ...extra });

export function planFootage({ clip, words, effects = [], face = FACE, busy = [] }) {
  const facts = { presenter: true, cuts: [], zooms: [], pages: [], splits: [], soundFrames: [], ...clip };
  const planned = effects.map((effect) => ({ effect, ...planOne(effect, { clip: facts, words, face }) }));
  const notes = planned.filter((p) => p.refuse).map((p) => noteOf(p.effect, false, p.refuse, p.nearestCut === undefined ? {} : { nearestCut: p.nearestCut }));
  const drawn = [];
  for (const part of planned.flatMap((p) => (p.part ? [p.part] : [])).sort((a, b) => a.startFrame - b.startFrame)) {
    const why = refusal(part, { drawn, clip: facts, busy });
    if (why) notes.push(noteOf(part, false, why));
    else drawn.push(part);
  }
  notes.push(...drawn.filter((p) => p.note).map((p) => noteOf(p, true, p.note)));
  notes.push(...warnings(drawn, busy).map((w) => noteOf(drawn.find((p) => p.id === w.id), true, w.message)));
  const sounds = oneSoundAtATime(drawn.flatMap((p) => p.sounds.map((s) => ({ id: p.id, ...s }))), facts.soundFrames);
  return { parts: drawn.map(asPart), sounds, notes };
}
