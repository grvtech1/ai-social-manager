// A draft of Edit that stands on an older version and cannot follow the new one by itself: he turned the music down here, and
// another screen saved the music at another loudness. (A draft without a change of his follows by itself: draft-follow.js.)
import { commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { addVersion, currentVersion } from '../src/content/store.js';

export function leaveDraftBehind(db, contentId) {
  commandEditorDraft(db, contentId, getEditorDraft(db, contentId).rev, { type: 'music.set', volumeDb: -12 });
  const saved = currentVersion(db, contentId).package;
  addVersion(db, contentId, { ...saved, editSettings: { ...saved.editSettings, music: { ...saved.editSettings?.music, volumeDb: -30 } } }, { createdBy: 'owner', note: 'Another version', actor: 'owner' });
}
