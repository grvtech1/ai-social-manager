// Where the captions' words meet the app, for a clip joined line by line: its lines (what he cut is marked by the join,
// or worked out here from the version's take plan for a clip joined before the join did that) and the script.
import { heardCaptionWords } from '../edit/captions.js';
import { markUnsaid } from '../edit/cut-captions.js';
import { savedTranscript } from '../media/transcript.js';
import { parseJson } from '../core/util.js';

const takeWords = (db, id) => savedTranscript(db.get('SELECT * FROM assets WHERE id = ?', id))?.words;
const joinedLinesClip = (joinedFrom) => joinedFrom?.engine === 'lines' && Array.isArray(joinedFrom.lines);
const holdsCutWords = (lines) => lines.some((l) => l.unsaid?.length > 0);

/** The clip's lines with what he never says marked (markUnsaid); without word cuts in the package, as they are. */
function markedLines(db, pkg, joinedFrom) {
  const wordCuts = pkg.takePlan?.wordCuts;
  if (!wordCuts?.length) return joinedFrom.lines;
  return markUnsaid(joinedFrom.lines, {
    told: pkg.takePlan.lines, wordCuts, segments: joinedFrom.segments, shifts: joinedFrom.shifts,
    wordsByTake: Object.fromEntries(wordCuts.map((x) => [x.takeId, takeWords(db, x.takeId)])),
  });
}

/**
 * { words, lines, cut, everyWord } — words: heardCaptionWords' answer; lines: the clip's lines as read; cut: whether
 * any line holds a word he never says; everyWord (null without one): the same answer with every script word in its
 * place, for what counts the narration's words (effect anchors, the cold open). joinedFrom: the clip's meta; words:
 * its own heard words.
 */
export function joinedCaptionWords({ db, pkg, joinedFrom, words }) {
  const lines = markedLines(db, pkg, joinedFrom);
  const cut = holdsCutWords(lines);
  const everyWord = cut ? heardCaptionWords({ scenes: pkg.scenes, lines: lines.map(({ unsaid: _u, ...l }) => l), words }) : null;
  return { words: heardCaptionWords({ scenes: pkg.scenes, lines, words }), lines, cut, everyWord };
}

/**
 * A clip's notes with its lines marked, for a render elsewhere (the cloud gets neither the take plan nor the takes'
 * words). Notes of anything else, and of a video without word cuts, come back as they are.
 */
export function withMarkedLines(db, pkg, metaJson) {
  const meta = parseJson(metaJson, null);
  if (!pkg.takePlan?.wordCuts?.length || !joinedLinesClip(meta?.joinedFrom)) return metaJson;
  return JSON.stringify({ ...meta, joinedFrom: { ...meta.joinedFrom, lines: markedLines(db, pkg, meta.joinedFrom) } });
}

/** Whether the video's presenter clip leaves out a script word: the same answer here and in the cloud. */
export function presenterHasCutWords(db, pkg) {
  const id = pkg.presenter?.assetId;
  const asset = id ? db.get('SELECT meta_json FROM assets WHERE id = ?', id) : null;
  const joinedFrom = parseJson(asset?.meta_json, null)?.joinedFrom;
  return joinedLinesClip(joinedFrom) && holdsCutWords(markedLines(db, pkg, joinedFrom));
}
