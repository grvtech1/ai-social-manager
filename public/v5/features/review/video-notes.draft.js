// What he typed in a note and has not saved: kept in the browser (core/drafts.js) and, for this visit, in memory too, so a
// switched-off or full storage still loses nothing on a redraw.
import { createDrafts } from '../../core/drafts.js';

const NEW = 'note-new';
const isNew = (d) => typeof d?.key === 'string' && typeof d.versionId === 'string' && typeof d.renderId === 'string' && Number.isFinite(d.second) && typeof d.text === 'string';
const parse = (text) => {
  try { return JSON.parse(text); } catch { return null; }
};

export function noteDrafts(contentId, storage) {
  const drafts = createDrafts({ storage });
  const memory = new Map();
  const write = (field, value, text, saved) => {
    memory.set(field, value);
    drafts.save(contentId, field, text, saved);
  };
  const clear = (field) => {
    memory.delete(field);
    drafts.clear(contentId, field);
  };
  return Object.freeze({
    /** { key, versionId, renderId, second, text, sent? } of the note he has started, or null. sent = the words of the saves that failed. */
    readNew() {
      const kept = memory.get(NEW) ?? parse(drafts.read(contentId, NEW, '')?.text);
      return isNew(kept) ? kept : null;
    },
    writeNew: (draft) => write(NEW, draft, JSON.stringify(draft), ''),
    clearNew: () => clear(NEW),
    /** His unsaved words for a saved note, or null when there is nothing unsaved. */
    readEdit(noteId, saved) {
      const text = memory.get(`note-${noteId}`) ?? drafts.read(contentId, `note-${noteId}`, saved)?.text ?? null;
      return text === saved ? null : text;
    },
    writeEdit: (noteId, text, saved) => write(`note-${noteId}`, text, text, saved),
    clearEdit: (noteId) => clear(`note-${noteId}`),
  });
}
