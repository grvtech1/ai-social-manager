// The one map of Undo handlers, by pick kind. An Undo is one transaction: the pick is marked undone first (compare-and-set: a
// second Undo is a 409) and the handler restores; if the restore refuses, the mark is rolled back with it.
import { invalid, notFound } from '../core/errors.js';
import { UNDO_ACTORS, getPick, markUndone } from './store.js';
import { coverUndo } from './undo-cover.js';
import { hookUndo } from './undo-hook.js';
import { lookUndo } from './undo-look.js';

const HANDLERS = Object.freeze({ look: lookUndo, hook: hookUndo, cover: coverUndo });
export const UNDO_KINDS = Object.freeze(Object.keys(HANDLERS));

const handlerOf = (kind) => (Object.hasOwn(HANDLERS, kind) ? HANDLERS[kind] : null);

/**
 * ctx = { db, settings, log }; `by` is 'owner' or 'phone' (the session decides, never a request body) and is the actor of the
 * restore too. Returns the handler's answer plus the pick id. 404 unknown pick, 409 already undone or changed since, 422 unknown
 * kind or actor. It must be the OUTER transaction (there are no savepoints): called inside another one, a refused restore would
 * leave that caller's earlier writes in place.
 */
export function undoPick(ctx, id, { by = 'owner' } = {}) {
  if (!UNDO_ACTORS.includes(by)) throw invalid('Only you can undo an AI pick.');
  const pick = getPick(ctx.db, id);
  if (!pick) throw notFound('AI pick');
  const handler = handlerOf(pick.kind);
  if (!handler) throw invalid('This kind of AI pick cannot be undone.');
  return ctx.db.tx(() => {
    markUndone(ctx.db, id, by);
    return Object.freeze({ pickId: id, ...handler.undo({ ...ctx, by }, pick) });
  });
}

/** Dry check of a pick (writes nothing): { undoable, why, revokesApproval }. */
export function checkUndo(ctx, pick) {
  const handler = handlerOf(pick.kind);
  if (!handler) return Object.freeze({ undoable: false, why: 'This kind of AI pick cannot be undone here.', revokesApproval: false });
  return Object.freeze(handler.check(ctx, pick));
}
