// R5 P3b: the context the P3a checks run on, built from the DATABASE and the settings only. Nothing in it comes from the
// client: who made the version, which AI route is set, whether a render is a baked import, the takes' measured words, the
// caption cues, the video's length, and whether the recording's point order is free.
import { conflict } from '../../core/errors.js';
import { parseJson } from '../../core/util.js';
import { savedTranscript } from '../../media/transcript.js';
import { assertMovableRecording, trimTakeWords } from '../edit-drafts.js';
import { editorCaptions } from '../editor-preview.js';
import { currentVersion, latestRender } from '../store.js';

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
 * them. `trimWords` are the words a trim reads (aligned times when production.captions.alignedTimes is on), from the editor's own function.
 */
function takesOf(db, contentId) {
  const rows = db.all("SELECT * FROM assets WHERE content_id = ? AND kind = 'take_video' ORDER BY created_at, id LIMIT ?", contentId, MAX_TAKES);
  return Object.fromEntries(rows.flatMap((row) => {
    const words = savedTranscript(row)?.words;
    if (!words) return [];
    const meta = parseJson(row.meta_json, {});
    return [[row.id, { words, trimWords: trimTakeWords(db, { ...row, meta }), limitS: meta.takeLook?.seconds ?? words.at(-1)?.end ?? 0 }]];
  }));
}

/** Caption cues (seconds), the length of the video and where the cues come from; without any, no cues and 'not-rendered'. */
function captionsOf(db, contentId) {
  try {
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
  return Object.freeze({ ...baseFacts(db, settings, contentId), takes: takesOf(db, contentId), ...captionsOf(db, contentId), pointOrderFixed: orderFixed(db, contentId, project?.package) });
}
