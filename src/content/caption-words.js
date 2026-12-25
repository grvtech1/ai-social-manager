// Where the captions' words meet the app, for a clip joined line by line: its lines (what he cut is marked by the join,
// or worked out here from the version's take plan for a clip joined before the join did that) and the script.
import { heardCaptionWords } from '../edit/captions.js';
import { markUnsaid } from '../edit/cut-captions.js';
import { savedTranscript } from '../media/transcript.js';

const takeWords = (db, id) => savedTranscript(db.get('SELECT * FROM assets WHERE id = ?', id))?.words;

/**
 * { words, lines, cut, everyWord } — words: heardCaptionWords' answer; lines: the clip's lines as read; cut: whether
 * any line holds a word he never says; everyWord (null without one): the same answer with every script word in its
 * place, for what counts the narration's words (effect anchors, the cold open). joinedFrom: the clip's meta; words:
 * its own heard words.
 */
export function joinedCaptionWords({ db, pkg, joinedFrom, words }) {
  const wordCuts = pkg.takePlan?.wordCuts;
  const lines = wordCuts?.length
    ? markUnsaid(joinedFrom.lines, {
      told: pkg.takePlan.lines, wordCuts, segments: joinedFrom.segments, shifts: joinedFrom.shifts,
      wordsByTake: Object.fromEntries(wordCuts.map((x) => [x.takeId, takeWords(db, x.takeId)])),
    })
    : joinedFrom.lines;
  const cut = lines.some((l) => l.unsaid?.length > 0);
  const everyWord = cut ? heardCaptionWords({ scenes: pkg.scenes, lines: lines.map(({ unsaid: _u, ...l }) => l), words }) : null;
  return { words: heardCaptionWords({ scenes: pkg.scenes, lines, words }), lines, cut, everyWord };
}
