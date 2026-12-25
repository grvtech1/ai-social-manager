// Where the captions' words meet the app, for a clip joined line by line: its lines (what he cut is marked by the join,
// or worked out here from the version's take plan for a clip joined before the join did that) and the script.
import { heardCaptionWords } from '../edit/captions.js';
import { markUnsaid } from '../edit/cut-captions.js';
import { savedTranscript } from '../media/transcript.js';

const takeWords = (db, id) => savedTranscript(db.get('SELECT * FROM assets WHERE id = ?', id))?.words;

/**
 * { words, lines, cut } — words: heardCaptionWords' answer; lines: the clip's lines as read; cut: whether any line
 * holds a word he never says. joinedFrom: the clip's meta; words: its own heard words.
 */
export function joinedCaptionWords({ db, pkg, joinedFrom, words }) {
  const wordCuts = pkg.takePlan?.wordCuts;
  const lines = wordCuts?.length
    ? markUnsaid(joinedFrom.lines, {
      told: pkg.takePlan.lines, wordCuts, segments: joinedFrom.segments, shifts: joinedFrom.shifts,
      wordsByTake: Object.fromEntries(wordCuts.map((x) => [x.takeId, takeWords(db, x.takeId)])),
    })
    : joinedFrom.lines;
  return { words: heardCaptionWords({ scenes: pkg.scenes, lines, words }), lines, cut: lines.some((l) => l.unsaid?.length > 0) };
}
