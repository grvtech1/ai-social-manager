// The one map of Undo handlers, by pick kind. An Undo is one transaction: the pick is marked undone first (compare-and-set: a
// second Undo is a 409) and the handler restores; if the restore refuses, the mark is rolled back with it.
import { invalid, notFound } from '../core/errors.js';
import { getPick, markUndone } from './store.js';
import { coverUndo } from './undo-cover.js';
import { hookUndo } from './undo-hook.js';
import { lookUndo } from './undo-look.js';

const HANDLERS = Object.freeze({ look: lookUndo, hook: hookUndo, cover: coverUndo });
export const UNDO_KINDS = Object.freeze(Object.keys(HANDLERS));

const handlerOf = (kind) => (Object.hasOwn(HANDLERS, kind) ? HANDLERS[kind] : null);

/** ctx = { db, settings, log }. Returns the handler's answer plus the pick id. 404 unknown pick, 409 already undone or changed since, 422 unknown kind. */
export function undoPick(ctx, id, { by = 'owner' } = {}) {
  const pick = getPick(ctx.db, id);
  if (!pick) throw notFound('AI pick');
  const handler = handlerOf(pick.kind);
  if (!handler) throw invalid('This kind of AI pick cannot be undone.');
  return ctx.db.tx(() => {
    markUndone(ctx.db, id, by);
    return Object.freeze({ pickId: id, ...handler.undo(ctx, pick) });
  });
}

/** Dry check of a pick (writes nothing): { undoable, why, revokesApproval }. */
export function checkUndo(ctx, pick) {
  const handler = handlerOf(pick.kind);
  if (!handler) return Object.freeze({ undoable: false, why: 'This kind of AI pick cannot be undone here.', revokesApproval: false });
  return Object.freeze(handler.check(ctx, pick));
}
