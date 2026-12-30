// R5 P3b: the context the P3a checks run on, built from the DATABASE and the settings only. Nothing in it comes from the
// client: who made the version, which AI route is set, whether a render is a baked import, the takes' measured words, the
// caption cues, the video's length, and whether the recording's point order is free.
import { conflict } from '../../core/errors.js';
import { parseJson } from '../../core/util.js';
import { savedTranscript } from '../../media/transcript.js';
import { assertMovableRecording, trimTakeWords } from '../edit-drafts.js';
import { editorCaptions } from '../editor-preview.js';
import { captionLinesFor } from '../caption-lines.js';
import { currentVersion, latestRender } from '../store.js';
import { asksOfHisWords, exactWords, holdsHisWords } from '../his-words.js';

const MAX_TAKES = 30; // the editor lists at most this many takes

/**
 * { createdBy, aiMode, imported }: what refusalFor needs. `imported` is true when any render of the current version is marked
 * imported (a baked reel), whatever created_by says. Throws a conflict for a video without a saved version.
 */
export function baseFacts(db, settings, contentId) {
  const version = currentVersion(db, contentId);
  if (!version) throw conflict('Create the script before asking for suggestions');
  const imported = db.all('SELECT timings_json FROM renders WHERE version_id = ?', version.id).some((r) => Boolean(parseJson(r.timings_json, null)?.imported));
  return { createdBy: version.created_by, aiMode: settings.aiEdit?.ai, imported };
}

/**
 * Takes of this video with a saved transcript: { [assetId]: { words (file clock), trimWords, limitS } }, the way the editor reads
 * them. `marked` are the parts he said not to use, `exact` the words on their exact times: for those parts alone. `trimWords` are the words a trim reads (aligned times when production.captions.alignedTimes is on), from the editor's own function.
 */
function takesOf(db, contentId) {
  const rows = db.all("SELECT * FROM assets WHERE content_id = ? AND kind = 'take_video' ORDER BY created_at, id LIMIT ?", contentId, MAX_TAKES);
  return Object.fromEntries(rows.flatMap((row) => {
    const words = savedTranscript(row)?.words;
    if (!words) return [];
    const meta = parseJson(row.meta_json, {});
    return [[row.id, { words, trimWords: trimTakeWords(db, { ...row, meta }), ...exactWords(words, meta.transcriptAligned), marked: meta.exclude ?? [], limitS: meta.takeLook?.seconds ?? words.at(-1)?.end ?? 0 }]];
  }));
}

/** On a video cut sentence by sentence: what each sentence shows on screen (seconds of its take). A fix belongs to the sentence (`lineId`), not to a caption of an older render. */
function sentenceCaptions(pkg, takes) {
  const words = Object.fromEntries(Object.entries(takes).map(([id, take]) => [id, take.words]));
  const lines = new Map(pkg.takePlan.lines.map((l) => [l.id, l]));
  const cues = (captionLinesFor(pkg, words)?.lines ?? []).filter((l) => !l.hide && l.text).map(({ id, text }) => ({ start: lines.get(id).start, end: lines.get(id).end, text, lineId: id }));
  return { cues, durationS: null, captionSource: 'sentences' };
}

/** Caption cues (seconds), the length of the video and where the cues come from; without any, no cues and 'not-rendered'. */
function captionsOf(db, contentId, pkg, takes) {
  try {
    if (pkg?.takePlan?.engine === 'lines' && !pkg.editSettings?.captions?.cues?.length) return sentenceCaptions(pkg, takes);
    const found = editorCaptions(db, contentId);
    return { cues: found.cues, durationS: latestRender(db, found.versionId)?.duration_s ?? null, captionSource: found.source };
  } catch {
    return { cues: [], durationS: null, captionSource: 'not-rendered' };
  }
}

/**
 * Is the order of the points fixed? `false` only when the editor's own assertMovableRecording passes for this video; it
 * throws for a recording with a fixed order, and anything else that goes wrong also means "fixed" (fail closed).
 */
function orderFixed(db, contentId, pkg) {
  try {
    assertMovableRecording(db, contentId, pkg);
    return false;
  } catch {
    return true;
  }
}

/** The whole context for one video and its draft `project`. A frozen plain object (no handle, no function). */
export function proposalContext(db, settings, contentId, project) {
  const takes = takesOf(db, contentId);
  return Object.freeze({ ...baseFacts(db, settings, contentId), spoken: holdsHisWords(db, contentId), heard: asksOfHisWords(db, contentId, true), takes, ...captionsOf(db, contentId, project?.package, takes), pointOrderFixed: orderFixed(db, contentId, project?.package) });
}
