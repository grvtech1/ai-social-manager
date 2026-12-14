// App v5 W1.4 "Never lose typing" on Make: the words in "What the clip shows" are kept per line (field shot-<lineId>) until the shot is
// sent. That box has no saved version on the server (the words go out with Make this shot), so a draft is tied to the line's narration:
// it is typed over that narration (its hash is the baseline). If the script was written again and the same line id now has other words,
// the old draft belongs to another line: it is dropped, never offered.
const LINE_ID = /^[\w-]{1,60}$/;

export const shotField = (lineId) => (LINE_ID.test(String(lineId ?? '')) ? `shot-${lineId}` : null);

/** ctx helper over the drafts store and the debounced writer (core/drafts.js, core/draft-writer.js). */
export function createShotDrafts({ drafts, writer, id }) {
  /** The kept words of a line whose narration is still the one they were typed over; a draft over other words is removed. */
  function readOwn(line) {
    const field = shotField(line.lineId);
    if (!field) return null;
    const got = drafts.read(id, field, line.text ?? '');
    if (got?.serverChanged) { drafts.clear(id, field); return null; }
    return got;
  }
  /** { shotTexts, shotNotes } for the lines of a video just opened: his kept words, and a 'restored' mark for the notice. */
  function restore(lines) {
    const found = lines.map((l) => ({ lineId: l.lineId, got: readOwn(l) })).filter((f) => f.got);
    return {
      shotTexts: Object.fromEntries(found.map((f) => [f.lineId, f.got.text])),
      shotNotes: Object.fromEntries(found.map((f) => [f.lineId, 'restored'])),
    };
  }
  /** The shot was sent (or he chose the empty box): the kept words and any write still waiting go. */
  const forget = (lineId) => { const field = shotField(lineId); if (field) { writer.cancel(id, field); drafts.clear(id, field); } };
  /** `narration` = the line's words now. An empty box keeps nothing. */
  const typed = (lineId, text, narration) => {
    const field = shotField(lineId);
    if (!field) return;
    if (!String(text ?? '').trim()) { forget(lineId); return; }
    writer.write(id, field, String(text), String(narration ?? ''));
  };
  return Object.freeze({ restore, typed, forget });
}
