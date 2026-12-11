// Undo of a look pick: put back the rows the AI replaced, line by line, only where nothing wrote to the line since (its rev is
// still the one the AI wrote). A line he changed after the AI is kept, and the answer says how many.
import { conflict } from '../core/errors.js';
import { listRows, restoreRow } from '../looks/line-looks.js';

const rowsOf = (value) => (Array.isArray(value) ? value.filter((r) => r && typeof r === 'object' && typeof r.line_id === 'string' && Number.isSafeInteger(r.rev)) : []);
const plural = (n) => `${n} ${n === 1 ? 'line' : 'lines'}`;

const untouched = (db, pick) => {
  const now = new Map(listRows(db, pick.contentId).map((r) => [r.line_id, r]));
  return rowsOf(pick.after).filter((a) => now.get(a.line_id)?.rev === a.rev);
};

export const lookUndo = Object.freeze({
  /** Dry check, writes nothing. */
  check(ctx, pick) {
    const total = rowsOf(pick.after).length;
    const left = untouched(ctx.db, pick).length;
    if (left > 0) return { undoable: true, why: '', revokesApproval: false };
    return { undoable: false, why: total ? 'You changed every line since.' : 'There is nothing to put back.', revokesApproval: false };
  },
  /** Inside the Undo's transaction. -> { kind, restored, kept: [line ids], message } */
  undo(ctx, pick) {
    const before = new Map(rowsOf(pick.before).map((r) => [r.line_id, r]));
    const restoredLines = [];
    const kept = [];
    for (const a of rowsOf(pick.after)) {
      (restoreRow(ctx.db, pick.contentId, a.line_id, a.rev, before.get(a.line_id) ?? null) ? restoredLines : kept).push(a.line_id);
    }
    // Nothing put back is not an Undo: the 409 rolls back the mark, so the pick stays open (and its dry check says why).
    if (!restoredLines.length) throw conflict(kept.length ? 'You changed every line since.' : 'There is nothing to put back.');
    const message =`Put back ${plural(restoredLines.length)}.${kept.length ? ` Kept ${plural(kept.length)} you changed.` : ''}`;
    return { kind: 'look', restored: restoredLines.length, kept, message };
  },
});
