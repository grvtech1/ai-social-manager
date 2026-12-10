// The public shape of an AI pick: fixed fields only, no file path, no folder, no database row. Each kind shows just enough to
// read the note ("what changed"); the rest of before/after stays in the table for Undo.
import { listPicks } from './store.js';
import { checkUndo } from './undo.js';

const one = (v) => (typeof v === 'string' ? v : null);

const SIDE = Object.freeze({
  // look: the rows' line ids and looks (never their words or hashes)
  look: (rows) => ({ lines: (Array.isArray(rows) ? rows : []).map((r) => one(r?.line_id)).filter(Boolean), looks: (Array.isArray(rows) ? rows : []).map((r) => one(r?.look)).filter(Boolean) }),
  hook: (h) => (h && typeof h === 'object' ? { index: Number.isInteger(h.index) ? h.index : null, text: one(h.text) ?? '' } : null),
  // cover: which candidate (run, id, look), never the file or folder it lives in
  cover: (c) => (c && typeof c === 'object' ? { run: one(c.run), id: one(c.id), look: one(c.look) } : null),
});

/**
 * `check` = { undoable, why, revokesApproval } from the dry check of undo.js (not part of the stored pick). An undone pick is
 * never undoable again.
 */
export function pickView(pick, check = {}) {
  const side = SIDE[pick.kind] ?? (() => null);
  const undone = Boolean(pick.undoneAt);
  return Object.freeze({
    id: pick.id,
    kind: pick.kind,
    reason: pick.reason,
    actor: pick.actor,
    createdAt: pick.createdAt,
    before: side(pick.before),
    after: side(pick.after),
    undone,
    undoable: !undone && Boolean(check.undoable),
    why: undone ? 'Already undone.' : String(check.why ?? ''),
    revokesApproval: !undone && Boolean(check.revokesApproval),
  });
}

/** The public views of a video's picks (newest first, at most 50), each with the dry check of Undo. ctx = { db, settings, log }. */
export function listViews(ctx, contentId, options = {}) {
  return Object.freeze(listPicks(ctx.db, contentId, options).map((pick) => pickView(pick, checkUndo(ctx, pick))));
}
