// Choose a hook for a video: a new version that says it, rendered now or when his recording arrives (as after an edit in
// Script). The body of POST /api/content/:id/hooks/choose, shared with the AI-pick Undo (src/ai-picks/undo-hook.js), so a
// hook change always has the same effects: a new version (an approval is revoked), and a render queued.
import { conflict, notFound } from '../core/errors.js';
import { chooseHook } from './hook-choice.js';
import { assertNotFinished } from './finished-reel.js';
import { holdIfWaiting } from './presenter-actions.js';
import { addVersion, currentVersion, getItem } from './store.js';
import { withJoinedClip } from './editor-source.js';
import { enqueue } from '../jobs/queue.js';

/** 409 unless option `index` still is what he saw. The hook in use with the words he saw is fine from any version: nothing changes. */
function assertSeen(version, index, seen) {
  const { hooks, recommendedHook } = version.package;
  const option = hooks?.[index];
  const inUse = index === (recommendedHook ?? 0);
  if ((option && option.text !== seen.text) || (version.id !== seen.versionId && !inUse)) throw conflict('The script changed. Look at the openings again.');
}

/**
 * ctx = { db, settings, log }. Returns { version, unchanged, approvalRevoked, captionChanged, waitingFor }.
 * `seen` = { versionId, text }: the script version and the words his screen showed for this option, compared in the same
 * transaction that makes the new version.
 * @throws 404 with no script, 422 for an index that is not one of the hooks, 409 when the script is not the one he saw or the
 * opening line no longer starts with the hook.
 */
export function chooseHookVersion(ctx, contentId, index, options = {}) {
  return ctx.db.tx(() => saveChoice(ctx, contentId, index, options));
}

function saveChoice({ db, settings, log }, contentId, index, { note = `Hook changed to option ${index + 1}`, actor = 'owner', seen = null }) {
  const version = currentVersion(db, contentId);
  if (!version) throw notFound('Content version');
  if (seen) assertSeen(version, index, seen);
  if (index !== version.package.recommendedHook) assertNotFinished(db, contentId);
  const chosen = chooseHook(version.package, index, { chosenBy: 'owner', contentRevision: version.version_no });
  if (!chosen) {
    // The hook already in use: no new version, so the approval stays.
    return { version: version.version_no, unchanged: true, approvalRevoked: false, captionChanged: false, waitingFor: null };
  }
  const hadApproval = Boolean(getItem(db, contentId).approved_version_id);
  const newVersion = addVersion(db, contentId, withJoinedClip(db, version, chosen.pkg), { createdBy: actor, note, actor });
  const wait = holdIfWaiting(db, settings, contentId);
  if (!wait) enqueue(db, { type: 'content.render', payload: { contentId, chain: true }, idempotencyKey: `render:${newVersion.id}`, maxAttempts: 2 });
  log?.info?.(`hooks: ${contentId} hook changed to index ${index} (v${newVersion.version_no})`);
  return { version: newVersion.version_no, unchanged: false, approvalRevoked: hadApproval, captionChanged: chosen.captionChanged, waitingFor: wait };
}
