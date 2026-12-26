// UI3 step 9 (S4): the text he typed and the undo history, kept in the browser (core/drafts.js and draft-writer.js) until the app holds the text, so a
// reload or a closed tab loses nothing. Storage, clock and timers are handed in. A store that throws is ignored: typing never breaks because of storage.
import { draftName, fieldNamesOf, isSlideName, restoreDoc, sameDoc } from './picture.doc.model.js';
import { fromJson, toJson } from './picture.history.model.js';

/** drafts = createDrafts(...), writer = createDraftWriter(...), id = the post. */
export function createPictureDrafts({ id, drafts, writer }) {
  return Object.freeze({
    /** One field's text, written after a short quiet (500 ms), or dropped when it is the saved text again. */
    keep: (name, text, saved) => writer.write(id, name, text, saved),
    /** Everything he typed is in the app now: nothing is kept for these fields. */
    settle: (doc) => { for (const name of fieldNamesOf(doc)) { writer.cancel(id, name); drafts.clear(id, name); } },
    /** Another order of the slides: words kept by slide number would come back on another slide, so none are kept. */
    dropSlides: (...docs) => { for (const name of new Set(docs.flatMap(fieldNamesOf))) if (isSlideName(name)) { writer.cancel(id, name); drafts.clear(id, name); } },
    saveHistory: (h) => writer.write(id, 'history', toJson(h), ''),
    /** The kept history when it still ends at the document the app holds; otherwise null (it is not trusted and not used). */
    loadHistory(doc) {
      const kept = drafts.read(id, 'history', '');
      const h = kept ? fromJson(kept.text) : null;
      return h && sameDoc(h.present, doc) ? h : null;
    },
    /** The saved document with the text kept before a reload put back over it. -> { doc, fields, serverChanged }. */
    restore: (doc) => restoreDoc(doc, (name, saved) => drafts.read(id, name, saved)),
    flush: () => writer.flush(),
  });
}

export { draftName };
