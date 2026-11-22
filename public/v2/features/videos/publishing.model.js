import { STRINGS } from '../../strings/en.js';
import { whenText } from './qc-accept.model.js';

const T = STRINGS.videos;
const REMOTE_STATES = Object.freeze({
  published: 'published', uploaded_private: 'private', uploaded_unlisted: 'unlisted',
  scheduled_remote: 'scheduled', processing_remote: 'processing', needs_reconciliation: 'reconcile', uploading: 'publishing',
});
const ATTEMPT_STATES = Object.freeze({ pending: 'pending', scheduled: 'scheduled', failed: 'action', missed: 'action', cancelled: 'cancelled' });

export function destinationsFor(d, video, stage, { tz, enabledPlatforms = [] } = {}) {
  const posts = d.posts ?? [];
  const targets = video.targets ?? [];
  const versionId = d.version?.id ?? d.item.current_version_id;
  const approval = d.approvals?.find((a) => a.version_id === versionId && a.render_id === d.render?.id && a.decision === 'approved' && !a.revoked_at);
  const facebook = targets.includes('instagram') && enabledPlatforms.includes('facebook') ? ['facebook'] : [];
  const platforms = new Set([...targets, ...facebook, ...posts.map((p) => p.platform)]);
  const review = stage === 'review' || d.reviewRequired;

  return [...platforms].filter((platform) => Object.hasOwn(T.platforms, platform)).map((platform) => {
    const rows = posts.filter((p) => p.platform === platform);
    const remote = rows.find((p) => p.state === 'published') ?? rows.find((p) => Object.hasOwn(REMOTE_STATES, p.state));
    const current = rows.find((p) => p.version_id === versionId && (!approval || p.approval_id === approval.id));
    const attempt = remote ?? (review ? null : current);
    const active = remote ? REMOTE_STATES[remote.state] : ATTEMPT_STATES[attempt?.state];
    const key = active ?? (review ? 'review' : stage === 'ready' ? 'ready' : 'notSent');
    const at = key === 'published' ? attempt?.published_at : key === 'scheduled' ? attempt?.scheduled_at : attempt?.updated_at;
    return {
      platform, label: T.platforms[platform], status: T.destinations[key], key,
      when: whenText(at, tz), earlier: Boolean(remote?.version_id && versionId && remote.version_id !== versionId),
      previous: !attempt && rows[0]?.state === 'cancelled' ? T.destinations.previousCancelled : '',
      locked: remote ? T.destinations[key] : '',
    };
  });
}
