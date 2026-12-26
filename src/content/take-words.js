// The words of each take with their times, and which lines of the script each take says (the Takes screen of ?ui=3). Read
// only. The editor's answer (GET .../editor) has the words too, but opening it makes an edit draft, and a draft made before
// the takes are chosen again locks Edit as "an older version".
import { scriptLines } from '../edit/lines.js';
import { transcriptShift } from '../edit/levels.js';
import { savedTranscript } from '../media/transcript.js';
import { conflict } from '../core/errors.js';
import { MAX_STORY_WORDS, storyPlan } from './story-plan.js';
import { currentVersion } from './store.js';
import { takesOf } from './takes-job.js';

/** The numbers (from 1) of the script lines this one take says, by the planner's own line finder. */
const linesSaid = (scenes, id, words) => storyPlan({ scenes, takes: [{ id, words, exclude: [] }] }).lines
  .flatMap((line, i) => (line.status === 'kept' ? [i + 1] : []));

// A marked part is stored on the take's own (file) clock; words timed on its sound alone are moved onto it.
function wordsOf(transcript, shift) {
  const on = (t) => Math.round((t + shift) * 1000) / 1000;
  return transcript.words.slice(0, MAX_STORY_WORDS).map(({ text, start, end }) => ({ text, start: on(start), end: on(end) }));
}

/** { lines: how many the script has, takes: [{ id, words: [{ text, start, end }], says: [numbers] | null (no words, or too many to read), shift: seconds its transcript runs behind the file }] } */
export async function takeWords(db, contentId) {
  const version = currentVersion(db, contentId);
  if (!version) throw conflict('There is no script yet');
  const { scenes } = version.package;
  const lines = scriptLines({ scenes }).length;
  const takes = await Promise.all(takesOf(db, contentId).map(async (take) => {
    const transcript = savedTranscript(take);
    const words = transcript?.words ?? [];
    const shift = transcript ? await transcriptShift(take, transcript) : 0;
    const readable = lines > 0 && words.length > 0 && words.length <= MAX_STORY_WORDS;
    return {
      id: take.id,
      words: transcript ? wordsOf(transcript, shift) : [],
      says: readable ? linesSaid(scenes, take.id, words) : null,
      shift,
    };
  }));
  return { lines, takes };
}
