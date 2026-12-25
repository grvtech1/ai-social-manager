// The version he looked at: Approve, Post and Send to Facebook again may carry the specHash of the detail on his screen. A post that changed
// since (another tab, another tool, a redraw of new words) answers 409 and nothing is approved or queued. No field means the older screens: no check.
import { conflict } from '../core/errors.js';

export const SEEN_SAYS = 'This post changed since you looked at it';

/** Throws the 409 when `expectedHash` is given and is not the post's current specHash. */
export function assertSeenVersion(post, expectedHash) {
  if (expectedHash === undefined || expectedHash === null) return;
  if (post.specHash !== expectedHash) throw conflict(SEEN_SAYS, 'Look at the new version, then decide again.');
}
