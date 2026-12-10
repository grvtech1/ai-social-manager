// Undo of a cover pick: put back the cover the render had before the AI (or the automatic cover when there was none), through
// the same chooseCover / clearCover he uses, so every rule holds (not while uploading; a change after approval holds the post
// until he approves again). Only while the render's cover is still the one the AI chose.
import { conflict, notFound } from '../core/errors.js';
import { parseJson } from '../core/util.js';
import { getItem } from '../content/store.js';
import { chooseCover, clearCover, coverChoiceProblem } from '../media/cover-choice.js';

// The app passes a logger as a function (jobs) or as an object with warn (routes).
const warn = (log, message) => (typeof log === 'function' ? log(message, null, 'warn') : log?.warn?.(message));

const NO_RENDER =Object.freeze({ message: 'This video is no longer there.', code: 'not_found' });

const ref = (c) => (c && typeof c === 'object' && typeof c.run === 'string' && typeof c.id === 'string' ? { run: c.run, id: c.id, look: typeof c.look === 'string' ? c.look : null } : null);
const same = (a, b) => (a === null && b === null) || Boolean(a && b && a.run === b.run && a.id === b.id);
const currentOf = (db, renderId) => {
  const row = db.get('SELECT cover_choice_json FROM renders WHERE id = ?', renderId);
  return row ? { choice: ref(parseJson(row.cover_choice_json, null)) } : null;
};

/** null when the cover can be put back now, else { message, code } in plain words. */
function problem(db, pick) {
  const now = currentOf(db, pick.target);
  if (!now) return NO_RENDER;
  if (!same(now.choice, ref(pick.after))) return { message: 'You picked another cover since.', code: 'cover_changed' };
  return coverChoiceProblem(db, pick.target, ref(pick.before));
}

export const coverUndo = Object.freeze({
  /**
   * Dry check, writes nothing; never throws (one damaged pick must not break the list: it is logged and reported as not undoable).
   * An approved video's post is held until he approves again after any cover change (the cover is part of the approval, see
   * src/publishing/publisher.js), so revokesApproval is true for it.
   */
  check(ctx, pick) {
    try {
      const stop = problem(ctx.db, pick);
      if (stop) return { undoable: false, why: stop.message, revokesApproval: false };
      return { undoable: true, why: '', revokesApproval: Boolean(getItem(ctx.db, pick.contentId).approved_version_id) };
    } catch (err) {
      warn(ctx.log, `cover pick ${pick.id} could not be checked: ${err.message}`);
      return { undoable: false, why: 'This cover cannot be checked now.', revokesApproval: false };
    }
  },
  /** Inside the Undo's transaction. -> { kind, renderId, chosen: { run, id, look } | null, message } */
  undo(ctx, pick) {
    const stop = problem(ctx.db, pick);
    if (stop) throw stop.code === 'not_found' ? notFound('Render') : conflict(stop.message, stop.code === 'cover_gone' ? 'You can go back to the automatic cover instead.' : null);
    const before = ref(pick.before);
    if (!before) {
      clearCover(ctx.db, pick.target, ctx.by ?? 'owner');
      return { kind: 'cover', renderId: pick.target, chosen: null, message: 'Back to the automatic cover.' };
    }
    chooseCover(ctx.db, pick.target, { run: before.run, id: before.id }, ctx.by ?? 'owner');
    return { kind: 'cover', renderId: pick.target, chosen: before, message: 'Put back your earlier cover.' };
  },
});
