// The AI first pass on a recording-first video's editor draft, and "Undo AI edit" (P1C). Built on the draft's batch
// (commandsEditorDraft: one history entry, one undo) and its plain undo. Nothing is joined or rendered: the draft
// changes only, and Apply makes the version as for any other edit.
import { commandsEditorDraft, getEditorDraft, undoEditorDraft } from './edit-drafts.js';
import { currentVersion, getItem } from './store.js';
import { isRecordingItem } from './recording-start.js';
import { pauseScalesOf } from './story-plan.js';
import { insideLine } from './edit-words.js';
import { AI_PASS_WHY, aiFirstPass, undoAiCommands } from './ai-edit-batch.js';
import { savedTranscript } from '../media/transcript.js';
import { scaledRules } from '../edit/cut.js';
import { proposeInstances } from '../moves/director/rules.js';
import { AppError, conflict, notFound } from '../core/errors.js';
import { parseJson } from '../core/util.js';

export const AI_EDIT_GONE = 'This AI edit is too old to undo. Use Reset.';
export const UNDO_AI_WHY = 'Undo AI edit';

const stale = () => conflict('This draft changed in another window', 'Reload the draft before editing again. Your saved work has not been overwritten.');

/** The draft at `rev` of a recording-first video (404 for no video, 409 for another kind or another rev). */
function openDraft(db, id, rev) {
  getItem(db, id);
  if (!isRecordingItem(db, id)) throw conflict('The AI first pass works only on a video started from your recording.');
  const draft = getEditorDraft(db, id);
  if (draft.rev !== rev) throw stale();
  return draft;
}

/** The take that holds most of the kept lines, with its saved words (the same words words.cut checks against). */
function mainTake(db, id, lines) {
  const counts = lines.reduce((m, l) => m.set(l.takeId, (m.get(l.takeId) ?? 0) + 1), new Map());
  const takeId = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
  const row = takeId && db.get("SELECT * FROM assets WHERE id = ? AND content_id = ? AND kind = 'take_video'", takeId, id);
  if (!row) throw notFound('A take of this video');
  const words = savedTranscript({ ...row, meta: parseJson(row.meta_json, {}) })?.words ?? [];
  if (!words.length) throw conflict('Your recording has no words yet: transcribe it first.');
  return { takeId, words };
}

/** The director's input: each kept line as a scene with its words, and every word with its index. */
function directorInput(words, lines) {
  const transcript = words.map((w, idx) => ({ text: w.text, start: w.start, end: w.end, idx }));
  return { scenes: lines.map((l) => ({ text: l.text, words: transcript.filter((w) => insideLine(w, l)) })), transcript };
}

/**
 * Runs the AI first pass on an unchanged draft: { draft, summary }. 409 when the draft has changes, the pass already ran
 * (and is not undone), the saved version already has word cuts or inserts, or the video was not started from a recording.
 * When the AI finds nothing the draft is not changed.
 */
export function runAiPass(db, settings, id, rev) {
  const draft = openDraft(db, id, rev);
  if (draft.history.some((h) => h.applied && h.by === 'ai' && h.why?.startsWith(AI_PASS_WHY))) throw conflict('The AI first pass already ran on this edit. Use "Undo AI edit" to take it back.');
  if (draft.dirty) throw conflict('Apply or reset your changes before the AI first pass.');
  const base = currentVersion(db, id).package;
  if (base.takePlan?.wordCuts?.length || base.editSettings?.inserts?.length) throw conflict('This video already has word cuts or inserts, so the AI first pass does not run on it.');
  const plan = draft.project.package.takePlan;
  const kept = (plan?.lines ?? []).filter((l) => l.status === 'kept' && l.takeId);
  if (!kept.length) throw conflict('Your recording has no lines yet: transcribe it first.');
  const { takeId, words } = mainTake(db, id, kept);
  const ofTake = kept.filter((l) => l.takeId === takeId);
  const { scenes, transcript } = directorInput(words, ofTake);
  const { commands, summary, why } = aiFirstPass({
    takeId, words, lines: plan.lines, proposals: proposeInstances(scenes, transcript), rules: scaledRules(pauseScalesOf(plan, settings).face).face,
  });
  if (!commands.length) return { draft, summary };
  return { draft: commandsEditorDraft(db, id, { commands, by: 'ai', why, expectedRev: rev }), summary };
}

/**
 * "Undo AI edit": { draft, mode }. mode 'undo' (a plain undo: the pass was the newest step) or 'inverse' (one batch by
 * him, "Undo AI edit", that takes back only the AI's changes). 409 when the pass is too old to undo (details.mode
 * 'gone'), when there is no AI edit, or when nothing of it is left.
 */
export function undoAiPass(db, id, rev) {
  const draft = openDraft(db, id, rev);
  const row = db.get('SELECT commands_json, cursor, base_json FROM edit_drafts WHERE content_id = ?', id);
  const plan = undoAiCommands(JSON.parse(row.commands_json), row.cursor, draft.project, JSON.parse(row.base_json));
  if (plan.mode === 'undo') return { draft: undoEditorDraft(db, id, rev), mode: plan.mode };
  if (plan.mode === 'gone') throw new AppError('conflict', AI_EDIT_GONE, { status: 409, details: { mode: 'gone' } });
  if (plan.mode !== 'inverse') throw conflict('There is no AI edit to undo.');
  if (!plan.commands.length) throw conflict('Nothing of the AI edit is left to undo: you changed all of it.');
  return { draft: commandsEditorDraft(db, id, { commands: plan.commands, by: 'owner', why: UNDO_AI_WHY, expectedRev: rev }), mode: plan.mode };
}
