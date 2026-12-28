// Where the captions' words meet the app, for a clip joined line by line: its lines (what he cut is marked by the join,
// or worked out here from the version's take plan for a clip joined before the join did that) and the script.
import { heardCaptionWords, onScreenWords, shownLines } from '../edit/captions.js';
import { markUnsaid } from '../edit/cut-captions.js';
import { savedTranscript } from '../media/transcript.js';
import { parseJson } from '../core/util.js';
import { captionLineEdits, captionLinesFor, withCaptions } from './caption-lines.js';
import { markFixes, withCorrections } from './caption-truth.js';

const takeWords = (db, id) => savedTranscript(db.get('SELECT * FROM assets WHERE id = ?', id))?.words;
const joinedLinesClip = (joinedFrom) => joinedFrom?.engine === 'lines' && Array.isArray(joinedFrom.lines);
const holdsCutWords = (lines) => lines.some((l) => l.unsaid?.length > 0);

/**
 * The clip's lines with what he never says marked (markUnsaid), and what he wants on screen instead (withCaptions);
 * without word cuts and caption changes in the package, as they are. joinedFrom: { lines, segments, shifts }.
 */
export function markedLines(db, pkg, joinedFrom) {
  const mark = (lines) => cutsMarked(db, pkg, joinedFrom, lines);
  return withCaptions(mark(joinedFrom.lines), pkg, mark);
}

function cutsMarked(db, pkg, joinedFrom, lines) {
  const wordCuts = pkg.takePlan?.wordCuts;
  if (!wordCuts?.length) return lines;
  return markUnsaid(lines, {
    told: pkg.takePlan.lines, wordCuts, segments: joinedFrom.segments, shifts: joinedFrom.shifts,
    wordsByTake: Object.fromEntries(wordCuts.map((x) => [x.takeId, takeWords(db, x.takeId)])),
  });
}

/**
 * { words, lines, cut, everyWord } — words: heardCaptionWords' answer; lines: the clip's lines as read; cut: whether
 * any line holds a word he never says; everyWord (null without one): the same answer with every script word in its
 * place, for what counts the narration's words (effect anchors, the cold open); onScreen (null without a caption he
 * changed): per point, the words the captions show and the stretches he changed (onScreenWords). joinedFrom: the clip's
 * meta; words: its own heard words.
 */
export function joinedCaptionWords({ db, pkg, joinedFrom, words }) {
  const lines = markedLines(db, pkg, joinedFrom);
  const cut = holdsCutWords(lines);
  const everyWord = cut ? heardCaptionWords({ scenes: pkg.scenes, lines: lines.map(({ unsaid: _u, ...l }) => l), words }) : null;
  const onScreen = lines.some((l) => l.caption || l.shift) ? onScreenWords({ scenes: pkg.scenes, lines, words }) : null;
  return { words: heardCaptionWords({ scenes: pkg.scenes, lines, words }), lines, cut, everyWord, onScreen };
}

/**
 * The words the video shows of each sentence, for the player of the Edit screen: { line id: { text, words: [[text, start, end]] } }, in seconds of the
 * video. text: the caption they were made for (captionLinesFor). plan: the join's (planStoryJoin); wordsByTake: the takes' saved words.
 */
export function shownWords(db, pkg, { edit, geometry }, wordsByTake = keptTakeWords(db, pkg)) {
  const lines = markedLines(db, pkg, { ...geometry, lines: edit.lines });
  const textOf = new Map((captionLinesFor(pkg, wordsByTake)?.lines ?? []).map((l) => [l.id, l.text]));
  return Object.fromEntries(shownLines({ scenes: pkg.scenes, lines, words: edit.words })
    .map(({ id, words }) => [id, { text: textOf.get(id), words: words.map((w) => [w.text, w.start, w.end]) }]));
}

/** What each sentence of a draft shows on screen (captionLinesFor), with the saved words of the takes it is on. */
export function captionLinesOf(db, pkg) {
  const words = keptTakeWords(db, pkg);
  return markFixes(pkg, captionLinesFor(pkg, words), words);
}

/** The saved words of the takes that the kept sentences are on: { take id: words }. */
export function keptTakeWords(db, pkg) {
  const takes = new Set((pkg.takePlan?.lines ?? []).filter((l) => l.status === 'kept' && l.takeId).map((l) => l.takeId));
  return Object.fromEntries([...takes].map((id) => [id, takeWords(db, id)]));
}

/** The package he saves, with every caption he corrected in its script too, and what it teaches (caption-truth.js). */
export const correctedCaptions = (db, pkg, before = null) => (captionLineEdits(pkg).length ? withCorrections(pkg, keptTakeWords(db, pkg), before) : { package: pkg });

/**
 * A clip's notes with its lines marked, for a render elsewhere (the cloud gets neither the take plan nor the takes'
 * words). Notes of anything else, and of a video without word cuts and caption changes, come back as they are.
 */
export function withMarkedLines(db, pkg, metaJson) {
  const meta = parseJson(metaJson, null);
  if (!joinedLinesClip(meta?.joinedFrom)) return metaJson;
  const lines = markedLines(db, pkg, meta.joinedFrom);
  return lines === meta.joinedFrom.lines ? metaJson : JSON.stringify({ ...meta, joinedFrom: { ...meta.joinedFrom, lines } });
}

/** Whether the video's presenter clip leaves out a script word: the same answer here and in the cloud. */
export function presenterHasCutWords(db, pkg) {
  const id = pkg.presenter?.assetId;
  const asset = id ? db.get('SELECT meta_json FROM assets WHERE id = ?', id) : null;
  const joinedFrom = parseJson(asset?.meta_json, null)?.joinedFrom;
  return joinedLinesClip(joinedFrom) && holdsCutWords(markedLines(db, pkg, joinedFrom));
}
