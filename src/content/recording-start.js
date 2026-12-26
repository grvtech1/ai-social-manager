// A recording-first video (P1C): he records before any script. createRecording makes the video with a placeholder
// version (recording-package.js) for his upload to land in; after the transcription startRecordingEdit makes his own
// sentences the lines of a new version and says "Your edit is ready". Nothing is planned, joined or rendered here:
// that waits for his edit (Next: Check applies it). With the setting aiEdit.firstEdit = 'all' the lines are the first
// edit of every take (src/edit/first-edit.js), and the free AI is asked what each sentence means before them.
import { addVersion, createContentItem, currentVersion } from './store.js';
import { editablePackage } from './presenter-actions.js';
import { takesOf } from './takes-job.js';
import { hasDraftSteps, trimTakeWords } from './edit-drafts.js';
import { isRecordingOrigin, packageFromRecording, packageFromTakes, placeholderPackage } from './recording-package.js';
import { askMeaning } from '../edit/ask-meaning.js';
import { firstEdit } from '../edit/first-edit.js';
import { mergeRetakes, sentencesFromWords } from '../edit/transcript-sentences.js';
import { savedTranscript } from '../media/transcript.js';
import { getSettings } from '../core/settings.js';
import { conflict, invalid } from '../core/errors.js';
import { canonicalJson, nowIso, truncate } from '../core/util.js';

export const RECORDING_NOTE = 'Lines from your recording';
export const EDIT_READY = 'Your edit is ready';
export const EDIT_EXISTS = 'Your edit already exists, so your lines were not made again.';
const DEFAULT_SERIES = 'ai-in-30';
const NO_WORDS = 'Your recording has no words yet: transcribe it first';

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

/** The words, where each line was said and what was decided or asked: two packages with the same hold the same edit. */
const linesKey = (pkg) => canonicalJson({
  narration: pkg.scenes.map((s) => s.narration), choices: pkg.takePlan?.lineChoices ?? null,
  decisions: (pkg.takePlan?.lines ?? []).map((l) => l.decision ?? null), marks: pkg.takePlan?.marks ?? null,
});

const heardTakes = (db, contentId) => takesOf(db, contentId).filter((t) => savedTranscript(t));

/** Every take with heard words, oldest first, each word on the trim's clock: what the first edit reads. */
const allTakes = (db, contentId) => heardTakes(db, contentId).map((t) => ({ id: t.id, words: trimTakeWords(db, t) })).filter((t) => t.words.length);

/**
 * Whether the lines may be made (again): over the placeholder, or over the lines version itself. With the first edit of
 * every take a step in his editor draft counts as his work too.
 */
function mayMake(db, contentId, pkg, version, all) {
  if (!pkg.takePlan) return true;
  if (version.created_by !== 'system' || !String(version.change_note ?? '').startsWith(RECORDING_NOTE)) return false;
  return !(all && hasDraftSteps(db, contentId));
}

/** What to tell him when a take his lines do not use says some of them again; null when none does. */
function newTelling(pkg, takes) {
  const used = new Set((pkg.takePlan?.lineChoices ?? []).map((c) => c.takeId));
  if (!used.size) return null;
  const edit = firstEdit({ takes });
  const isNew = (i) => !used.has(edit.lines[i].takeId);
  const n = edit.groups.filter((g) => g.some(isNew) && !g.every(isNew)).length;
  return n ? `New take: ${n} line${n === 1 ? ' has' : 's have'} a new telling.` : null;
}

/** The lines from the newest take's words as they are. */
function fromNewestTake(db, contentId, pkg) {
  const newest = heardTakes(db, contentId).at(-1);
  if (!newest) throw invalid(NO_WORDS);
  const words = trimTakeWords(db, newest);
  const sentences = mergeRetakes(sentencesFromWords(words), words);
  if (!sentences.length) throw invalid(NO_WORDS);
  return packageFromRecording(pkg, { takeId: newest.id, words, sentences });
}

/** The first edit of every take; `answer`: what the free AI said (meaningForRecording), or null. */
function fromAllTakes(db, contentId, pkg, answer) {
  const takes = allTakes(db, contentId);
  if (!takes.length) throw invalid(NO_WORDS);
  return packageFromTakes(pkg, { takes, edit: firstEdit({ takes, answer }) });
}

/**
 * What the free AI says each sentence of his takes means, asked before startRecordingEdit; null when the edit would not
 * use it (the setting, a version of his own) or no answer came. Never throws: the edit is then made by rules alone.
 */
export async function meaningForRecording({ db, secrets, settings, contentId, jobId = null, log = () => {}, ask = askMeaning }) {
  try {
    if (settings.aiEdit?.firstEdit !== 'all' || !isRecordingItem(db, contentId)) return null;
    const pkg = editablePackage(db, contentId);
    if (!mayMake(db, contentId, pkg, currentVersion(db, contentId), true)) return null;
    const takes = allTakes(db, contentId);
    if (!takes.length) return null;
    const { lines, groups } = firstEdit({ takes });
    return await ask({ db, secrets, settings, contentId, jobId, lines, groups, log });
  } catch (err) {
    log(`the free AI was not asked: ${truncate(String(err?.message ?? err), 200)}`, null, 'warn');
    return null;
  }
}

/**
 * His recording's sentences as the lines of a new version (the newest take with heard words, or the first edit of every
 * take; the trim's clock, aligned when that setting is on). Only over the placeholder or the lines version itself: once
 * he has a version of his own (an applied edit; with every take, also a draft step) it is never replaced, and the video
 * says so. The same takes and words again change nothing.
 * Returns { editReady: true, versionId, versionNo, lines, unchanged? } or { editExists: true, versionId }. No join, no render.
 */
export function startRecordingEdit(db, contentId, log = () => {}, { answer = null } = {}) {
  const pkg = editablePackage(db, contentId);
  if (!isRecordingOrigin(pkg)) throw conflict('This video was not started from a recording');
  const current = currentVersion(db, contentId);
  const all = getSettings(db).aiEdit.firstEdit === 'all';
  if (!mayMake(db, contentId, pkg, current, all)) {
    db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', (all && newTelling(pkg, allTakes(db, contentId))) || EDIT_EXISTS, contentId);
    log('your own edit of this recording exists: its lines are not made again');
    return { editExists: true, versionId: current.id };
  }
  const next = all ? fromAllTakes(db, contentId, pkg, answer) : fromNewestTake(db, contentId, pkg);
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
