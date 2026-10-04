// Explicit content workflow. Every state change goes through transition() and is recorded.
import { conflict, notFound } from '../core/errors.js';
import { nowIso } from '../core/util.js';

export const TRANSITIONS = Object.freeze({
  idea: ['researched', 'scripted', 'rejected', 'cancelled'],
  researched: ['scripted', 'expired', 'rejected', 'cancelled'],
  scripted: ['scripted', 'rendered', 'failed', 'rejected', 'cancelled', 'expired'],
  rendered: ['review_required', 'scripted', 'failed', 'cancelled'],
  review_required: ['approved', 'rejected', 'scripted', 'rendered', 'review_required', 'expired', 'cancelled'],
  // approved → published: a manual upload of the approved version, reported by the owner.
  approved: ['scheduled', 'uploading', 'published', 'scripted', 'review_required', 'expired', 'cancelled'],
  scheduled: ['uploading', 'published', 'approved', 'scripted', 'review_required', 'expired', 'failed', 'cancelled'],
  uploading: ['published', 'failed', 'scheduled', 'approved', 'review_required'],
  published: ['uploading', 'scheduled'],
  failed: ['scripted', 'rendered', 'review_required', 'approved', 'uploading', 'scheduled', 'published', 'cancelled'],
  rejected: ['scripted', 'cancelled'],
  expired: ['researched', 'scripted', 'review_required', 'cancelled'],
  cancelled: ['idea'],
});

export const STATES = Object.keys(TRANSITIONS);

export function canTransition(from, to) {
  return Boolean(TRANSITIONS[from]?.includes(to));
}

export function transition(db, contentId, to, { reason = null, actor = 'system' } = {}) {
  return db.tx(() => {
    const item = db.get('SELECT id, state FROM content_items WHERE id = ?', contentId);
    if (!item) throw notFound('Content item');
    if (item.state === to && to !== 'scripted' && to !== 'review_required') return item.state;
    if (!canTransition(item.state, to)) {
      throw conflict(`Cannot move content from "${item.state}" to "${to}"`, 'Refresh the page; another action may have changed this item.');
    }
    const at = nowIso();
    db.run('UPDATE content_items SET state = ?, state_reason = ?, updated_at = ? WHERE id = ?', to, reason, at, contentId);
    db.run('INSERT INTO state_transitions (content_id, from_state, to_state, reason, actor, at) VALUES (?, ?, ?, ?, ?, ?)', contentId, item.state, to, reason, actor, at);
    return to;
  });
}
