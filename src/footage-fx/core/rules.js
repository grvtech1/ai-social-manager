// "Not overdone", as checks. Pure. A warning keeps his choice; a refusal only stops what would look broken.
// Every sentence here is one he reads. All values are in RULES (frames at 30 a second).
import { holds, overlaps } from './frames.js';

export const RULES = Object.freeze({
  bigEvery: 300, // at most one big effect in 10 s
  bigMost: 5,
  gap: 45, // 1.5 s between any two effects
  bigGap: 120, // 4 s between two big ones
  whipsMost: 3,
  calm: 30, // 1 s with nothing new after a big effect
  zoomCap: 1.3, // the automatic zoom and the effect together
  soundGap: 15, // two effect sounds closer than 0.5 s: the second is dropped
});

/** The noise of his camera picture (standard deviation, 0..1), put back where a part enlarges or blurs it. */
export const GRAIN = 0.6 / 255; // measured 0.5 of 255 on his takes; the render passes clip.grain

export const WORDS_CUT = 'Its words were cut';
export const PICK_AGAIN = 'Pick the words again';
const SPLIT = 'This part uses a split picture, so the effect is not drawn.';
const PAGE = 'A full-screen page covers this, so the effect is not drawn.';

/** How much an effect may still zoom a picture that is already zoomed `auto` times. */
export const zoomRoom = (auto) => RULES.zoomCap / auto;

/** The frames on which the picture or the automatic zoom changes. */
export const changes = (clip) => [...clip.cuts, ...[...clip.zooms, ...clip.pages, ...clip.splits].flatMap((r) => [r.startFrame, r.startFrame + r.frames])];

/** Why there is no place for an effect whose words start on `frame`, or null. An 'under' effect is below the pages. */
export function noPlace(hook, frame, { splits, pages }) {
  if (splits.some((r) => holds(r, frame))) return SPLIT;
  return hook === 'under' && pages.some((r) => holds(r, frame)) ? PAGE : null;
}

/** Why a planned effect is not drawn, or null. `busy`: [{ what, startFrame, frames }]. What effects do to each other: places.js. */
export function refusal(part, { clip, busy }) {
  if (part.startFrame < 1 && !part.standing) return 'An effect cannot start on the first frame of the video.';
  if (clip.splits.some((r) => overlaps(part, r))) return SPLIT;
  if (part.hook === 'under' && clip.pages.some((r) => overlaps(part, r))) return PAGE;
  const there = busy.find((b) => overlaps(part, b));
  return there ? `${there.what} is on screen here, so the effect is not drawn.` : null;
}

const touches = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const ZONE_SENTENCE = { captions: 'This would cover the captions.', buttons: 'This would sit under the app buttons.', words: 'This would cover the marked words.', popups: 'This would cover a pop-up or card on screen.', him: 'This would cover your face, hands or mic.' };

/**
 * For an effect that lays a picture over the video: why its boxes may not be there, or null. `zones`:
 * [{ name: 'captions' | 'buttons' | 'popups', x, y, w, h, startFrame?, frames? }]; `him.boxes`: his face, hands and mic
 * over the whole part.
 */
export function coverProblem(boxes, { zones = [], him = null } = {}) {
  const zone = zones.find((z) => boxes.some((box) => touches(box, z)));
  if (zone) return ZONE_SENTENCE[zone.name];
  return (him?.boxes ?? []).some((own) => boxes.some((box) => touches(box, own))) ? 'This would cover your face, hands or mic.' : null;
}

const end = (part) => part.startFrame + part.frames;

/** The zones that are there at some frame of [from, to): one without frames is there all the time. */
export const zonesDuring = (zones, from, to) => (zones ?? []).filter((z) => z.startFrame === undefined || (z.startFrame < to && from < end(z)));

/** [{ id, message }] for the drawn parts ({ id, effect, startFrame, frames, big }, in time order). */
export function warnings(parts, busy = []) {
  const bigs = parts.filter((p) => p.big);
  const whips = parts.filter((p) => p.effect === 'whip');
  const warn = (list, message) => list.map((p) => ({ id: p.id, message }));
  const after = (list, test) => list.filter((p, i) => i > 0 && test(p, list[i - 1]));
  const apart = (p, q) => p.startFrame >= end(q); // effects laid on each other are one moment, not two close ones
  return [
    ...warn(after(bigs, (p, q) => !apart(p, q)), 'Two big effects are on screen at once.'),
    ...warn(after(bigs, (p, q) => apart(p, q) && p.startFrame - q.startFrame < RULES.bigEvery), 'Big effects come close together. Keep 10 seconds between two of them.'),
    ...warn(bigs.slice(RULES.bigMost), 'More than 5 big effects in one video is a lot.'),
    ...warn(after(parts, (p, q) => apart(p, q) && p.startFrame - end(q) < RULES.gap), 'This effect comes less than 1.5 seconds after the one before.'),
    ...warn(after(bigs, (p, q) => apart(p, q) && p.startFrame - end(q) < RULES.bigGap), 'Two big effects are less than 4 seconds apart.'),
    ...warn(whips.slice(RULES.whipsMost), 'More than 3 whips in one video is a lot.'),
    // another effect this soon is already named by the 1.5 s rule
    ...warn(bigs.filter((p) => busy.some((b) => b.startFrame >= end(p) && b.startFrame < end(p) + RULES.calm)), 'Something new starts less than 1 second after this effect.'),
    ...warn(parts.filter((p, i) => i > 1 && [parts[i - 1], parts[i - 2]].every((q) => q.effect === p.effect)), 'The same effect three times in a row gets tiring.'),
  ];
}

/** The sounds to add, one at a time: one that starts close to an earlier one, or to a sound the video already has, is dropped. */
export function oneSoundAtATime(sounds, taken = []) {
  return [...sounds].sort((a, b) => a.frame - b.frame).reduce((kept, sound) => (
    [...taken, ...kept.map((s) => s.frame)].some((frame) => Math.abs(sound.frame - frame) < RULES.soundGap) ? kept : [...kept, sound]
  ), []);
}
