// What a scene already shows -> one of the looks, with a plain reason. Pure: no database, nothing is changed.
// The planner only ever answers a look in AI_LOOKS (face, screen, text, clip): never 'riso' (his rule), never '3d' (Q1).
import { pointKind } from '../analytics/edit-learning.js';

const FACE = 'face';
const SCREEN = 'screen';
const TEXT = 'text';
const CLIP = 'clip';

// pointKind(scene): face | visual | stock | page | recording | ai | big rules timeline access end quote.
const LOOK_OF_KIND = Object.freeze({
  face: FACE, visual: FACE, stock: FACE,
  page: SCREEN, recording: SCREEN,
  ai: CLIP,
  big: TEXT, rules: TEXT, timeline: TEXT, access: TEXT, end: TEXT, quote: TEXT,
});

/** The look a storyboard or point kind shows (an unknown kind shows his face). */
export const lookOfKind = (kind) => (Object.hasOwn(LOOK_OF_KIND, kind) ? LOOK_OF_KIND[kind] : FACE);

/** The fixed sentence per kind, used when the storyboard gave no reason of its own. */
export const REASONS = Object.freeze({
  face: 'You say this to the camera.',
  visual: 'You say this to the camera.',
  stock: 'A stock clip plays here.',
  page: 'A real page backs this line.',
  recording: 'Your screen recording plays here.',
  ai: 'An AI clip plays here.',
  text: 'One big fact, shown as a card.',
});

const kindOf = (scene) => {
  try {
    return pointKind(scene);
  } catch {
    return 'face'; // a damaged scene (broll without its motion) shows his face
  }
};

/** A full AI video has no face: a scene that would show him shows its card instead. */
export const NO_FACE_REASON = 'This video has no face, so a card shows this line.';

/**
 * { look, reason } for one scene. `sbEntry` is the storyboard's entry for it (storyboard.scenes[]) or null: its `why` is used
 * when it is a real sentence and he has not changed the point since (a point he changes keeps its old reason there).
 * `madeAs` 'ai' (a full AI video, presenter mode none) never gets 'face': that line is a Text card.
 */
export function lookOfPoint(scene, sbEntry, { madeAs = 'face' } = {}) {
  const asked = kindOf(scene);
  const kind = Object.hasOwn(LOOK_OF_KIND, asked) ? asked : 'face';
  if (madeAs === 'ai' && LOOK_OF_KIND[kind] === FACE) return Object.freeze({ look: TEXT, reason: NO_FACE_REASON });
  const look = LOOK_OF_KIND[kind];
  const why = typeof sbEntry?.why === 'string' ? sbEntry.why.trim() : '';
  const reason = why && sbEntry.by !== 'owner' ? why : REASONS[look === TEXT ? TEXT : kind];
  return Object.freeze({ look, reason });
}
