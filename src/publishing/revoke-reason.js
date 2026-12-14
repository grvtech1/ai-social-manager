// W0.4 F6: the text of a post stopped by a revoked approval. One platform's check (sources changed, cover changed, quality checks)
// revokes the approval that all of the video's posts share and holds its own post. The other platforms then said only
// "revoked or replaced"; now they say why and where it was held.
import { PLATFORM_NAMES } from './post-check.js';

export const APPROVAL_INVALID_TEXT = 'The approval for this post was revoked or replaced';

/** The error text for `post` when its `approval` can no longer be used: the revoke reason when there is one. */
export function approvalInvalidMessage(db, post, approval) {
  if (!approval?.revoked_at || !approval.revoked_reason) return APPROVAL_INVALID_TEXT;
  const held = db.get("SELECT platform FROM posts WHERE approval_id = ? AND id != ? AND state = 'held_for_review' ORDER BY updated_at ASC LIMIT 1", approval.id, post.id);
  const where = held ? ` (held on ${PLATFORM_NAMES[held.platform] ?? held.platform})` : '';
  return `${APPROVAL_INVALID_TEXT}: ${approval.revoked_reason}${where}`;
}
