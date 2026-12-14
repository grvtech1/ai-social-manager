import { STRINGS } from '../../strings/en.js';
import { whenText } from './qc-accept.model.js';
import { offerForPost, offerView } from './catch-up.model.js';

const T = STRINGS.videos;
const REMOTE_STATES = Object.freeze({
  published: 'published', uploaded_private: 'private', uploaded_unlisted: 'unlisted',
  scheduled_remote: 'scheduled', processing_remote: 'processing', needs_reconciliation: 'reconcile', uploading: 'publishing',
});
const ATTEMPT_STATES = Object.freeze({ pending: 'pending', scheduled: 'scheduled', failed: 'action', missed: 'action', cancelled: 'cancelled' });

export function currentApproval(d) {
  const versionId = d.version?.id ?? d.item.current_version_id;
  return d.approvals?.find((a) => a.version_id === versionId && a.render_id === d.render?.id && a.decision === 'approved' && !a.revoked_at);
}

export function publishContext(d, video, destinations) {
  if (!d?.item) return {};
  const approvalId = currentApproval(d)?.id;
  const lockedPlatforms = Object.fromEntries((destinations ?? destinationsFor(d, video)).filter((p) => p.locked).map((p) => [p.platform, p.locked]));
  return { approvalId, lockedPlatforms };
}

export function destinationsFor(d, video, stage, { tz, enabledPlatforms = [] } = {}) {
  const posts = d.posts ?? [];
  const targets = video?.targets ?? [];
  const versionId = d.version?.id ?? d.item.current_version_id;
  const approval = currentApproval(d);
  const facebook = targets.includes('instagram') && enabledPlatforms.includes('facebook') ? ['facebook'] : [];
  const selected = new Set([...targets, ...facebook]);
  const platforms = new Set([...selected, ...posts.map((p) => p.platform)]);
  const review = stage === 'review' || d.reviewRequired;

  return [...platforms].filter((platform) => Object.hasOwn(T.platforms, platform)).map((platform) => {
    const rows = posts.filter((p) => p.platform === platform);
    const remote = rows.find((p) => p.state === 'published') ?? rows.find((p) => Object.hasOwn(REMOTE_STATES, p.state));
    const queued = rows.find((p) => p.version_id === versionId && (p.state === 'pending' || p.state === 'scheduled'));
    const current = rows.find((p) => p.version_id === versionId && (!approval || p.approval_id === approval.id));
    const attempt = remote ?? queued ?? (review ? null : current);
    // A post waiting for his own check is not just "being checked": it says so and shows the saved words.
    const waits = Boolean(remote?.needsManualCheck);
    const active = waits ? 'check' : remote ? REMOTE_STATES[remote.state] : ATTEMPT_STATES[attempt?.state];
    const key = active ?? (review ? 'review' : stage === 'ready' ? 'ready' : 'notSent');
    const at = key === 'published' ? attempt?.published_at : key === 'scheduled' ? attempt?.scheduled_at : attempt?.updated_at;
    return {
      platform, label: T.platforms[platform], status: T.destinations[key], key, enabled: selected.has(platform) && enabledPlatforms.includes(platform),
      when: whenText(at, tz), earlier: Boolean(remote?.version_id && versionId && remote.version_id !== versionId),
      previous: !attempt && rows[0]?.state === 'cancelled' ? T.destinations.previousCancelled : '',
      locked: remote || queued ? T.destinations[key] : '', note: waits ? remote.recovery_hint ?? '' : '',
      offer: offerView(offerForPost(d.catchUp, attempt?.id), tz), // a missed slot he may still post (W0.4)
    };
  });
}
