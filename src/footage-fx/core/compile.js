// One recipe + its settings + its words + the changes of picture -> the moves of one effect, on exact whole frames of the
// video. Frames of moves may be fractions (a move begins between two frames); a part is always whole frames. The printed
// effects (page, marker, stamp) are built in compile-paper.js.
// Rest rule: nothing moves within half a frame of a part's first and last frame, so no moment of their shutter can differ.
import { front, page, stamp } from './compile-paper.js';
import { settingsOf } from './controls.js';
import { FPS, holds } from './frames.js';
import { MOTIONS, SPRING_OVERSHOOT } from './motions.js';
import { zoomRoom } from './rules.js';

const MIN_RAMP = 4; // the shortest ease that still reads as a move
const SMALLER = 'This shot is already zoomed in, so the zoom is smaller here.';

/** The frames on which the picture or the automatic zoom changes. */
const changes = (clip) => [...clip.cuts, ...[...clip.zooms, ...clip.pages, ...clip.splits].flatMap((r) => [r.startFrame, r.startFrame + r.frames])];

// FNV-1a: small differences between uses that are the same every time the same effect is planned
const hashOf = (text) => [...text].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);

function camera({ recipe, track, set, span, clip, face, seed }) {
  const marks = changes(clip);
  const motion = set.feel;
  const natural = track.frames ?? MOTIONS[motion].frames;
  const fromStart = track.from === 'start';
  const target = track.arrive === 'words.end' ? span.end - 1 : span.stress;
  const lead = fromStart ? span.start - track.lead : Math.min(span.start - track.lead, Math.floor(target - natural - 1));
  const startFrame = Math.max(1, lead, ...marks.filter((f) => f <= span.start)); // a word at the very start: a shorter rise
  const end = Math.min(clip.frames, ...marks.filter((f) => f > startFrame));
  const room = zoomRoom(clip.zooms.find((r) => holds(r, startFrame))?.scale ?? 1);
  if (room <= 1.001) return { refuse: 'This shot is already zoomed in as far as it can go.' };

  // from here on, frames of the part
  const t = target - startFrame;
  const squeezed = Math.max(MIN_RAMP, Math.min(natural, t - 0.5));
  const riseAt = fromStart ? 0.5 : Math.max(0.5, t - squeezed);
  let arrival = fromStart ? Math.max(t, riseAt + track.minRise) : riseAt + squeezed;
  const wanted = set.hold === 'words'
    ? Math.max(Math.ceil(arrival) + track.minHold - 1, span.end - 1 - startFrame)
    : Math.ceil(arrival + set.hold * FPS);
  const available = end - startFrame - 2; // the return ends one rest frame before the part does
  const soonest = fromStart ? Math.ceil(riseAt) + 12 : Math.ceil(arrival);
  const planned = track.back + ((seed >>> 1) % 4) - 1; // one or two frames of difference
  const hold = Math.min(wanted, Math.max(soonest, available - planned));
  const back = Math.min(planned, available - hold);
  if (back < MIN_RAMP) {
    return { refuse: end === clip.frames ? 'This is too close to the end of the video to zoom and come back.' : 'The picture changes too soon after this word to zoom and come back.' };
  }
  arrival = Math.min(arrival, hold);

  const overshoot = motion === 'springy' ? SPRING_OVERSHOOT : 0;
  const peak = Math.min(set.size, 1 + (room - 1) / (1 + overshoot));
  const rate = (track.drift ?? 0) / FPS;
  const outwards = !(seed & 1) || peak + overshoot * (peak - 1) + rate * (hold + back - arrival) > room;
  const focus = set.focus === 'face' ? face : set.focus;
  return {
    startFrame,
    frames: hold + back + 2,
    tracks: [{
      place: 'camera',
      focus: [focus.x, focus.y],
      peak,
      rise: { at: startFrame + riseAt, frames: arrival - riseAt, motion },
      drift: { at: startFrame + arrival, perFrame: outwards ? -rate : rate },
      fall: { at: startFrame + hold, frames: back },
    }],
    moments: 32,
    ...(set.size > room ? { note: SMALLER } : {}),
  };
}

function join({ track, set, span, clip }) {
  const away = (cut) => Math.max(span.start - cut, cut - span.end, 0);
  const change = [...clip.cuts].sort((a, b) => away(a) - away(b) || a - b)[0] ?? null;
  if (change === null || away(change) > track.reach) return { refuse: 'No change of picture here', nearestCut: change };
  // the slide may not have another new picture inside it: a cut, or a full-screen page coming or going
  const others = [...clip.cuts, ...clip.pages.flatMap((p) => [p.startFrame, p.startFrame + p.frames])].filter((c) => c !== change);
  const fits = (n) => change - n / 2 >= 1 && change + n / 2 <= clip.frames && !others.some((c) => c > change - n / 2 && c < change + n / 2);
  const frames = track.length.find(fits);
  if (!frames) {
    const half = track.length.at(-1) / 2;
    if (change - half < 1) return { refuse: 'This is too close to the start of the video for a whip.' };
    return { refuse: change + half > clip.frames ? 'This is too close to the end of the video for a whip.' : 'Two changes of picture are too close together for a whip.' };
  }
  const startFrame = change - frames / 2;
  return {
    startFrame,
    frames,
    change,
    // centred between the last frame of the old picture and the first of the new one
    tracks: [{ place: 'join', at: startFrame + 0.5, frames: frames - 2, k: set.curve, axis: set.axis }],
    moments: 64,
  };
}

const PLACES_BUILT = { camera, join, page, front, stamp };

/** A track's '$name' stands for that control's value; '$box.name' for a box the app gives with the effect. */
const filled = (track, settings, box = {}) => Object.fromEntries(Object.entries(track).map(([key, value]) => {
  if (typeof value !== 'string' || !value.startsWith('$')) return [key, value];
  return [key, value.startsWith('$box.') ? box[value.slice(5)] : settings[value.slice(1)]];
}));

/**
 * { refuse, nearestCut? } or { startFrame, frames, tracks, moments, shutter, fringe, sounds, change?, note? }.
 * span { start, end, stress, words: [{ start, end }] } in frames of the video; key names this use of the effect (for its
 * small differences); given { page, box }: what the app knows about the things the effect is on; around: the effects already drawn.
 */
export function compileEffect(recipe, params, { span, clip, face, key, given = {} }) {
  const chosen = settingsOf(recipe, params);
  const track = recipe.tracks[0];
  const values = filled(track, chosen, given.box);
  const set = { ...chosen, feel: values.motion, curve: values.curve, axis: values.axis, size: values.to ?? chosen.size, step: values.step, colour: values.colour, word: chosen.word };
  const made = PLACES_BUILT[track.place]({ recipe, track, set, span, clip, face, seed: hashOf(key), given });
  if (made.refuse) return made;
  const at = { 'word.stress': span.stress, 'words.start': span.start, change: made.change };
  const [least, most] = recipe.shutter;
  return {
    ...made,
    shutter: least + (most - least) * (chosen.blur ?? 0),
    fringe: chosen.fringe ?? 0,
    sounds: chosen.sound ? recipe.sound.map((s) => ({ cue: s.cue, frame: at[s.at], level: s.level })) : [],
  };
}
