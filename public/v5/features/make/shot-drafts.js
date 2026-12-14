// App v5 W1.4 "Never lose typing" on Make: the words in "What the clip shows" are kept per line (field shot-<lineId>) until the shot is
// sent. That box has no saved version on the server (the words go out with Make this shot), so its baseline is the empty text.
const LINE_ID = /^[\w-]{1,60}$/;

export const shotField = (lineId) => (LINE_ID.test(String(lineId ?? '')) ? `shot-${lineId}` : null);

/** ctx helper over the drafts store and the debounced writer (core/drafts.js, core/draft-writer.js). */
export function createShotDrafts({ drafts, writer, id }) {
  /** { shotTexts, shotNotes } for the lines of a video just opened: his kept words, and a 'restored' mark for the notice. */
  function restore(lines) {
    const found = lines
      .map((l) => ({ lineId: l.lineId, got: shotField(l.lineId) ? drafts.read(id, shotField(l.lineId), '') : null }))
      .filter((f) => f.got);
    return {
      shotTexts: Object.fromEntries(found.map((f) => [f.lineId, f.got.text])),
      shotNotes: Object.fromEntries(found.map((f) => [f.lineId, 'restored'])),
    };
  }
  const typed = (lineId, text) => { const field = shotField(lineId); if (field) writer.write(id, field, String(text ?? ''), ''); };
  /** The shot was sent (or he chose the empty box): the kept words and any write still waiting go. */
  const forget = (lineId) => { const field = shotField(lineId); if (field) { writer.cancel(id, field); drafts.clear(id, field); } };
  return Object.freeze({ restore, typed, forget });
}
