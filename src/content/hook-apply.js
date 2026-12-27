// Choose a hook for a video: a new version that says it, rendered now or when his recording arrives (as after an edit in
// Script). The body of POST /api/content/:id/hooks/choose, shared with the AI-pick Undo (src/ai-picks/undo-hook.js), so a
// hook change always has the same effects: a new version (an approval is revoked), and a render queued.
import { notFound } from '../core/errors.js';
import { chooseHook } from './hook-choice.js';
import { assertNotFinished } from './finished-reel.js';
import { holdIfWaiting } from './presenter-actions.js';
import { addVersion, currentVersion, getItem } from './store.js';
import { withJoinedClip } from './editor-source.js';
import { enqueue } from '../jobs/queue.js';

/**
 * ctx = { db, settings, log }. Returns { version, unchanged, approvalRevoked, captionChanged, waitingFor }.
 * @throws 404 with no script, 422 for an index that is not one of the hooks, 409 when the opening line no longer starts with the hook.
 */
export function chooseHookVersion({ db, settings, log }, contentId, index, { note = `Hook changed to option ${index + 1}`, actor = 'owner' } = {}) {
  const version = currentVersion(db, contentId);
  if (!version) throw notFound('Content version');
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
