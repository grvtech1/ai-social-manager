// What another opening (opening-move.js, pure) needs from the database: the words of his takes as the join reads them, and whether a clip or a card
// over the words is still seen at its new place.
import { invalid } from '../core/errors.js';
import { TRANSCRIPT_CLOCK } from '../cloud/asr-kaggle.js';
import { savedTranscript } from '../media/transcript.js';
import { withoutEmptyPoints } from './empty-points.js';
import { placeReader } from './over-words.js';
import { takeForStory } from './story-plan.js';
import { takesOf } from './takes-job.js';

const NOT_SEEN = 'The clip, picture or card over these words would not be seen at the start of the video. Take it off first, or choose another opening.';
/** The places where a card of the app over his words is not drawn (insert-notes.js); a clip or picture of his is drawn at none of them. */
const NO_CARD = ['split-video', 'split', 'cold-open'];

/** Every heard take of the video as the join reads it (planStoryJoin). An old take whose sound offset was never measured counts as having none. */
export const openingTakes = (db, contentId, pkg) => takesOf(db, contentId).flatMap((take) => {
  const heard = savedTranscript(take);
  return heard ? [takeForStory(pkg, take, heard.words, heard.clock === TRANSCRIPT_CLOCK ? 0 : take.meta.takeLook?.offset ?? 0)] : [];
});

/** Refuses an opening that would hide what he put over the words: it was seen before, and has no place there now. */
export function assertOverDrawn(db, settings, before, after) {
  const shown = (after.editSettings?.inserts ?? []).filter((i) => i.look === 'file' || settings.production.editorCards);
  if (!shown.length) return;
  const [was, now] = [before, after].map((pkg) => placeReader({ db, settings, pkg: withoutEmptyPoints(pkg) }));
  const unseen = (place, insert) => place !== null && (insert.look === 'file' || NO_CARD.includes(place));
  if (shown.some((i) => unseen(now(i), i) && !unseen(was(i), i))) throw invalid(NOT_SEEN, { opening: 'over' });
}
