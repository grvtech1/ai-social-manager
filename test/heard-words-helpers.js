// A made-up recording of a few sentences with its first edit, for the tests of the heard words.
import { freshDb, settingsFor } from './helpers.js';
import { currentVersion } from '../src/content/store.js';
import { createRecording, startRecordingEdit } from '../src/content/recording-start.js';
import { applyEditorDraft, commandEditorDraft, commandsEditorDraft, getEditorDraft, undoEditorDraft } from '../src/content/edit-drafts.js';
import { forScreen } from '../src/content/caption-anchor-context.js';
import { finished } from '../src/content/heard-words.js';
import { parseJson } from '../src/core/util.js';
import { addTake } from './first-edit-db-helpers.js';

/** A made-up recording with its first edit: send(), undo() and save() work on its draft; screen(): what each sentence shows; list(): the two lists over his words. `finish`: its words are saved as the app saves heard words. */
export function recordingVideo(sentences, { title = 'Dukaan in one minute', finish = false } = {}) {
  const db = freshDb();
  const settings = settingsFor(db, { aiEdit: { firstEdit: 'all' } });
  const { contentId } = createRecording(db, settings, { title, language: 'hinglish' });
  const takeId = addTake(db, contentId, sentences);
  if (finish) {
    const meta = parseJson(db.get('SELECT meta_json FROM assets WHERE id = ?', takeId).meta_json, {});
    const { transcript } = finished(db, { content_id: contentId }, meta.transcript, null);
    db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({ ...meta, transcript }), takeId);
  }
  startRecordingEdit(db, contentId, () => {}, {});
  let draft = getEditorDraft(db, contentId);
  const pkg = () => draft.project.package;
  const v = {
    db, settings, contentId, takeId, pkg,
    line: (part) => pkg().takePlan.lines.find((l) => l.text.includes(part)),
    send: (command) => { draft = commandEditorDraft(db, contentId, draft.rev, command); return draft; },
    all: (commands) => { draft = commandsEditorDraft(db, contentId, { commands, by: 'owner', expectedRev: draft.rev }, { kind: 'roll' }); return draft; },
    say: (part, text, more = {}) => v.send({ type: 'caption.line', lineId: v.line(part).id, text, ...more }),
    list: () => forScreen(db, contentId, draft).heardWords,
    undo: () => { draft = undoEditorDraft(db, contentId, draft.rev); return draft; },
    screen: () => forScreen(db, contentId, draft).captionLines.lines,
    save: () => { draft = applyEditorDraft(db, settings, contentId, draft.rev).draft; return currentVersion(db, contentId).package; },
  };
  return v;
}
