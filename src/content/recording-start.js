// A recording-first video (P1C): he records before any script. createRecording makes the video with a placeholder
// version (recording-package.js) for his upload to land in; after the transcription startRecordingEdit makes his own
// sentences the lines of a new version and says "Your edit is ready". Nothing is planned, joined or rendered here:
// that waits for his edit (Next: Check applies it).
import { addVersion, createContentItem, currentVersion } from './store.js';
import { editablePackage } from './presenter-actions.js';
import { takesOf } from './takes-job.js';
import { trimTakeWords } from './edit-drafts.js';
import { isRecordingOrigin, packageFromRecording, placeholderPackage } from './recording-package.js';
import { mergeRetakes, sentencesFromWords } from '../edit/transcript-sentences.js';
import { savedTranscript } from '../media/transcript.js';
import { conflict, invalid } from '../core/errors.js';
import { canonicalJson, nowIso } from '../core/util.js';

export const RECORDING_NOTE = 'Lines from your recording';
export const EDIT_READY = 'Your edit is ready';
export const EDIT_EXISTS = 'Your edit already exists, so your lines were not made again.';
const DEFAULT_SERIES = 'ai-in-30';

/** A new recording-first video: { contentId, versionId }. */
export function createRecording(db, settings, { title = null, language = 'hinglish' } = {}) {
  const name = String(title ?? '').trim() || `My recording, ${nowIso().slice(0, 10)}`;
  const pkg = placeholderPackage({ title: name, language, settings });
  return db.tx(() => {
    const item = createContentItem(db, { title: pkg.topic.title, series: settings.series?.[0]?.id ?? DEFAULT_SERIES, pillar: pkg.topic.pillar, language, platforms: settings.publishing?.platforms });
    const version = addVersion(db, item.id, pkg, { createdBy: 'owner', note: 'A new video from your recording', actor: 'owner' });
    db.audit('owner', 'recording.create', item.id, { versionId: version.id });
    return { contentId: item.id, versionId: version.id };
  });
}

/** Whether a video exists and its current version was made from his recording. */
export function isRecordingItem(db, contentId) {
  const row = db.get('SELECT current_version_id FROM content_items WHERE id = ?', contentId);
  if (!row?.current_version_id) return false;
  return isRecordingOrigin(currentVersion(db, contentId)?.package);
}

/** The words and where each line was said: two packages with the same say the same lines from the same take. */
const linesKey = (pkg) => canonicalJson({ narration: pkg.scenes.map((s) => s.narration), choices: pkg.takePlan?.lineChoices ?? null });

/**
 * His recording's sentences as the lines of a new version (the newest take with heard words; the trim's clock, aligned
 * when that setting is on). Only over the placeholder or the lines version itself: once he has a version of his own
 * (an applied edit) it is never replaced, and the video says so. The same take and words again change nothing.
 * Returns { editReady: true, versionId, versionNo, lines, unchanged? } or { editExists: true, versionId }. No join, no render.
 */
export function startRecordingEdit(db, contentId, log = () => {}) {
  const pkg = editablePackage(db, contentId);
  if (!isRecordingOrigin(pkg)) throw conflict('This video was not started from a recording');
  const current = currentVersion(db, contentId);
  const ours = !pkg.takePlan || (current.created_by === 'system' && String(current.change_note ?? '').startsWith(RECORDING_NOTE));
  if (!ours) {
    db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', EDIT_EXISTS, contentId);
    log('your own edit of this recording exists: its lines are not made again');
    return { editExists: true, versionId: current.id };
  }
  const take = takesOf(db, contentId).filter((t) => savedTranscript(t)).at(-1);
  if (!take) throw invalid('Your recording has no words yet: transcribe it first');
  const words = trimTakeWords(db, take);
  const sentences = mergeRetakes(sentencesFromWords(words), words);
  if (!sentences.length) throw invalid('Your recording has no words yet: transcribe it first');
  const next = packageFromRecording(pkg, { takeId: take.id, words, sentences });
  if (pkg.takePlan && linesKey(next) === linesKey(pkg)) {
    db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', EDIT_READY, contentId);
    return { editReady: true, unchanged: true, versionId: current.id, versionNo: current.version_no, lines: pkg.takePlan.lines.length };
  }
  return db.tx(() => {
    const version = addVersion(db, contentId, next, { createdBy: 'system', note: RECORDING_NOTE, actor: 'system' });
    db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', EDIT_READY, contentId);
    const lines = next.takePlan.lines.length;
    log(`your recording made ${lines} lines in ${next.scenes.length} points: your edit is ready`);
    return { editReady: true, versionId: version.id, versionNo: version.version_no, lines };
  });
}
