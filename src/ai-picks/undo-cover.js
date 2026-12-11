// Undo of a cover pick: put back the cover the render had before the AI (or the automatic cover when there was none), through
// the same chooseCover / clearCover he uses, so every rule holds (not while uploading; a change after approval holds the post
// until he approves again). Only while the render's cover is still the one the AI chose.
import fs from 'node:fs';
import { conflict, notFound } from '../core/errors.js';
import { parseJson, sha256 } from '../core/util.js';
import { activeApproval } from '../content/store.js';
import { chooseCover, chosenCover, clearCover, coverChoiceProblem, coverRuns } from '../media/cover-choice.js';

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

/**
 * Would putting the cover back make the post be held? The cover is part of the approval (approvals.cover_sha256): publishing and
 * export hold the post when the cover that would go out is not the approved one (src/publishing/publisher.js, export.js). So: only
 * when the video has an active approval of this render and the restored cover (or the automatic one: no sha) has another hash.
 */
function holdsPost(db, pick) {
  const approval = activeApproval(db, pick.contentId);
  if (!approval || approval.render_id !== pick.target) return false;
  const restored = ref(pick.before);
  const render = db.get('SELECT * FROM renders WHERE id = ?', pick.target);
  // The look comes from the run's candidate list, as chooseCover takes it: a saved ref may not hold one.
  const look = restored ? coverRuns(db, pick.target).runs.find((r) => r.run === restored.run)?.candidates.find((c) => c.id === restored.id)?.look ?? restored.look : null;
  const cover = restored ? chosenCover({ ...render, cover_choice_json: JSON.stringify({ ...restored, look }) }) : null;
  return (cover ? sha256(fs.readFileSync(cover.file)) : null) !== (approval.cover_sha256 ?? null);
}

export const coverUndo = Object.freeze({
  /**
   * Dry check, writes nothing; never throws (one damaged pick must not break the list: it is logged and reported as not undoable).
   * revokesApproval is true only when the restored cover differs from the one he approved (holdsPost): then the post is held
   * until he approves again.
   */
  check(ctx, pick) {
    try {
      const stop = problem(ctx.db, pick);
      if (stop) return { undoable: false, why: stop.message, revokesApproval: false };
      return { undoable: true, why: '', revokesApproval: holdsPost(ctx.db, pick) };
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
