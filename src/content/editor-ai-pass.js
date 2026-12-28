// The AI first pass on a recording-first video's editor draft, and "Undo AI edit" (P1C). Built on the draft's batch
// (commandsEditorDraft: one history entry, one undo) and its plain undo. The pass and its inverse are marked on their
// log entries by the server (`kind`), so no reason text can pose as them. Nothing is joined or rendered: the draft
// changes only, and Apply makes the version as for any other edit.
import { commandsEditorDraft, getEditorDraft, undoEditorDraft } from './edit-drafts.js';
import { currentVersion, getItem } from './store.js';
import { isRecordingItem } from './recording-start.js';
import { pauseScalesOf } from './story-plan.js';
import { pauseRulesOf } from './pause-rule.js';
import { insideLine } from './edit-words.js';
import { MAX_WORD_INDEX } from './edit-project.js';
import { AI_PASS_KIND, AI_UNDO_KIND, aiFirstPass, aiPassState, undoAiCommands } from './ai-edit-batch.js';
import { savedTranscript } from '../media/transcript.js';
import { scaledRules } from '../edit/cut.js';
import { proposeInstances } from '../moves/director/rules.js';
import { AppError, conflict, invalid, notFound } from '../core/errors.js';
import { parseJson } from '../core/util.js';
export { compareLineTakes, lockLineTake, suggestLineCuts, applyLineCut, undoLineCut } from './editor-line-actions.js';

export const AI_EDIT_GONE = 'This AI edit is too old to undo. Use Reset.';
export const AI_EDIT_TAKEN_BACK = 'You already took back the AI edit. Undo your steps or Reset to run it again.';
export const UNDO_AI_WHY = 'Undo AI edit';

const stale = () => conflict('This draft changed in another window', 'Reload the draft before editing again. Your saved work has not been overwritten.');
const gone = () => new AppError('conflict', AI_EDIT_GONE, { status: 409, details: { mode: 'gone' } });

/** The draft at `rev` of a recording-first video and its raw log (404 for no video, 409 for another kind or another rev). */
export function openDraft(db, id, rev) {
  getItem(db, id);
  if (!isRecordingItem(db, id)) throw conflict('This edit works only on a video started from your recording.');
  const draft = getEditorDraft(db, id);
  if (draft.rev !== rev) throw stale();
  const row = db.get('SELECT commands_json, cursor, base_json FROM edit_drafts WHERE content_id = ?', id);
  return { draft, entries: JSON.parse(row.commands_json), cursor: row.cursor, base: JSON.parse(row.base_json) };
}

/** The editor commands name word indices up to MAX_WORD_INDEX: a longer recording is refused in plain words. */
export function assertPassSize(words) {
  if (words.length > MAX_WORD_INDEX) throw invalid(`Your recording has more than ${MAX_WORD_INDEX} words: the AI first pass works on shorter recordings.`);
}

/** The take that holds most of the kept lines, with its saved words (the same words words.cut checks against). */
export function mainTake(db, id, lines) {
  const counts = new Map();
  for (const l of lines) counts.set(l.takeId, (counts.get(l.takeId) ?? 0) + 1);
  const takeId = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
  const row = takeId && db.get("SELECT * FROM assets WHERE id = ? AND content_id = ? AND kind = 'take_video'", takeId, id);
  if (!row) throw notFound('A take of this video');
  const words = savedTranscript({ ...row, meta: parseJson(row.meta_json, {}) })?.words ?? [];
  if (!words.length) throw conflict('Your recording has no words yet: transcribe it first.');
  assertPassSize(words);
  return { takeId, words };
}

/** The director's input: each kept line as a scene with its words, and every word with its index. */
function directorInput(words, lines) {
  const transcript = words.map((w, idx) => ({ text: w.text, start: w.start, end: w.end, idx }));
  return { scenes: lines.map((l) => ({ text: l.text, words: transcript.filter((w) => insideLine(w, l)) })), transcript };
}

/**
 * Runs the AI first pass on an unchanged draft: { draft, summary }. 409 when the pass already ran (and was not taken
 * back), the draft has changes, the saved version already has word cuts or inserts, or the video was not started from a
 * recording. When the AI finds nothing the draft is not changed.
 */
export function runAiPass(db, settings, id, rev) {
  const { draft, entries, cursor } = openDraft(db, id, rev);
  if (aiPassState(entries, cursor).state === 'applied') throw conflict('The AI first pass already ran on this edit. Use "Undo AI edit" to take it back.');
  if (draft.dirty) throw conflict('Apply or reset your changes before the AI first pass.');
  const version = currentVersion(db, id);
  const base = version.package;
  if (base.takePlan?.wordCuts?.length || base.editSettings?.inserts?.length) throw conflict('This video already has word cuts or inserts, so the AI first pass does not run on it.');
  const plan = draft.project.package.takePlan;
  const kept = (plan?.lines ?? []).filter((l) => l.status === 'kept' && l.takeId);
  if (!kept.length) throw conflict('Your recording has no lines yet: transcribe it first.');
  const { takeId, words } = mainTake(db, id, kept);
  const { scenes, transcript } = directorInput(words, kept.filter((l) => l.takeId === takeId));
  const { commands, summary, why } = aiFirstPass({
    takeId, words, lines: plan.lines, rules: scaledRules(pauseScalesOf(plan, settings).face, pauseRulesOf(db, draft.project.package, version)).face,
    proposals: settings.production.editorCards ? proposeInstances(scenes, transcript) : [], // no card that would not be in the video
  });
  if (!commands.length) return { draft, summary };
  return { draft: commandsEditorDraft(db, id, { commands, by: 'ai', why, expectedRev: rev }, { kind: AI_PASS_KIND }), summary };
}

/** The inverse batch; a command the editor refuses (a word with no length left cut alone) is a plain 409 to use Reset. */
function applyInverse(db, id, rev, commands) {
  try {
    return commandsEditorDraft(db, id, { commands, by: 'owner', why: UNDO_AI_WHY, expectedRev: rev }, { kind: AI_UNDO_KIND });
  } catch (error) {
    if (error instanceof AppError && error.status === 422) throw conflict('The AI edit cannot be taken back exactly on its own. Use Reset.', error.message);
    throw error;
  }
}

/**
 * "Undo AI edit": { draft, mode }. mode 'undo' (a plain undo: the pass was the newest step) or 'inverse' (one batch by
 * him, "Undo AI edit", that takes back only the AI's changes). 409 when the pass is too old to undo (details.mode
 * 'gone'), when it was already taken back, when there is no AI edit, or when nothing of it is left.
 */
export function undoAiPass(db, id, rev) {
  const { draft, entries, cursor, base } = openDraft(db, id, rev);
  const plan = undoAiCommands(entries, cursor, draft.project, base);
  if (plan.mode === 'undo') return { draft: undoEditorDraft(db, id, rev), mode: plan.mode };
  if (plan.mode === 'gone') throw gone();
  if (plan.mode === 'undone') throw conflict(AI_EDIT_TAKEN_BACK);
  if (plan.mode !== 'inverse') throw conflict('There is no AI edit to undo.');
  if (!plan.commands.length) throw conflict('Nothing of the AI edit is left to undo: you changed all of it.');
  return { draft: applyInverse(db, id, rev, plan.commands), mode: plan.mode };
}
