// The words of each take with their times, and which lines of the script each take says (the Takes screen of ?ui=3). Read
// only. The editor's answer (GET .../editor) has the words too, but opening it makes an edit draft, and a draft made before
// the takes are chosen again locks Edit as "an older version".
import { scriptLines } from '../edit/lines.js';
import { savedTranscript } from '../media/transcript.js';
import { conflict } from '../core/errors.js';
import { MAX_STORY_WORDS, storyPlan } from './story-plan.js';
import { currentVersion } from './store.js';
import { takesOf } from './takes-job.js';

/** The numbers (from 1) of the script lines this one take says, by the planner's own line finder. */
const linesSaid = (scenes, id, words) => storyPlan({ scenes, takes: [{ id, words, exclude: [] }] }).lines
  .flatMap((line, i) => (line.status === 'kept' ? [i + 1] : []));

/** { lines: how many the script has, takes: [{ id, words: [{ text, start, end }], says: [numbers] | null (no words, or too many to read) }] } */
export function takeWords(db, contentId) {
  const version = currentVersion(db, contentId);
  if (!version) throw conflict('There is no script yet');
  const { scenes } = version.package;
  const lines = scriptLines({ scenes }).length;
  const takes = takesOf(db, contentId).map((take) => {
    const words = savedTranscript(take)?.words ?? [];
    const readable = lines > 0 && words.length > 0 && words.length <= MAX_STORY_WORDS;
    return {
      id: take.id,
      words: words.slice(0, MAX_STORY_WORDS).map(({ text, start, end }) => ({ text, start, end })),
      says: readable ? linesSaid(scenes, take.id, words) : null,
    };
  });
  return { lines, takes };
}
