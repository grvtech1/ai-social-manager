// Undo of a hook pick: switch back to the hook the writer chose, through the same code as a hook choice (a new version, the
// approval revoked, a render queued). Only while the video still says the hook the AI picked: if he chose another since, his
// choice stands.
import { AppError, conflict, invalid } from '../core/errors.js';
import { opensWithChosenHook } from '../content/hook-choice.js';
import { chooseHookVersion } from '../content/hook-apply.js';
import { currentVersion, getItem } from '../content/store.js';

const NOTE = 'Undid the AI hook pick';
const index = (side) => (side && typeof side === 'object' && Number.isInteger(side.index) && side.index >= 0 ? side.index : null);

/** null when the hook can be switched back now, else the plain reason it cannot. */
function problem(db, pick) {
  const [from, to] = [index(pick.before), index(pick.after)];
  if (from === null || to === null) return { why: 'This pick cannot be undone.', status: 422 };
  let version;
  try {
    version = currentVersion(db, pick.contentId);
  } catch (err) {
    if (err instanceof AppError) return { why: err.message, status: err.status };
    throw err;
  }
  if (!version) return { why: 'This video has no script.', status: 409 };
  if ((version.package.recommendedHook ?? 0) !== to) return { why: 'You picked another hook since.', status: 409 };
  // The same index can hold other words after a regenerate: both hooks must still be the ones the AI swapped.
  const hooks = Array.isArray(version.package.hooks) ? version.package.hooks : [];
  if (from >= hooks.length || to >= hooks.length || hooks[to]?.text !== pick.after.text || hooks[from]?.text !== pick.before.text) return { why: 'The hooks changed since.', status: 409 };
  if (!opensWithChosenHook(version.package)) return { why: 'The opening line was changed, so the hook cannot be switched here.', status: 409 };
  return null;
}

export const hookUndo = Object.freeze({
  /** Dry check, writes nothing. A switch starts a new version, so an approved video loses its approval (revokesApproval). */
  check(ctx, pick) {
    const stop = problem(ctx.db, pick);
    if (stop) return { undoable: false, why: stop.why, revokesApproval: false };
    return { undoable: true, why: '', revokesApproval: Boolean(getItem(ctx.db, pick.contentId).approved_version_id) };
  },
  /** Inside the Undo's transaction. -> { kind, version, approvalRevoked, captionChanged, waitingFor, message } */
  undo(ctx, pick) {
    const stop = problem(ctx.db, pick);
    if (stop) throw stop.status === 422 ? invalid(stop.why) : conflict(stop.why);
    // The script version his page showed, when it says so (the words of both hooks are compared above).
    const seen = { versionId: ctx.versionId ?? currentVersion(ctx.db, pick.contentId).id, text: pick.before.text };
    const out = chooseHookVersion(ctx, pick.contentId, index(pick.before), { note: NOTE, actor: ctx.by ?? 'owner', seen });
    return { kind: 'hook', ...out, message: 'Put back the hook the writer chose.' };
  },
});
