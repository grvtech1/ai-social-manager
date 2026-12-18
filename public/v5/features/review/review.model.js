// App v5 W3.2 S4: the Review screen's model. Pure and immutable: no DOM, no network.
// Input: GET /api/content/:id. The checks only he can judge use the app's own words; the server's details are never shown.
import { qcView } from '../../../v2/features/videos/approve.model.js';
import { reviewCounts } from '../../../v2/features/videos/review-counts.js';
import { ownFile } from '../../core/own-path.js';
import { STRINGS } from '../../strings/en.js';
import { postStates } from '../post/states.model.js';
import { CREATOR_CHECK_IDS } from './check-ids.js';

const R = STRINGS.review;

/** The approval that covers this version and this video file (the old app's rule, publishing.model.js currentApproval). */
export function currentApprovalId(d) {
  const versionId = d?.version?.id ?? d?.item?.current_version_id;
  return d?.approvals?.find((a) => a.version_id === versionId && a.render_id === d.render?.id && a.decision === 'approved' && !a.revoked_at)?.id ?? null;
}

const ownCheck = (id) => CREATOR_CHECK_IDS.includes(id) || id.startsWith('creator.');

/** The check's name: the app's words for his own checks (never the server's), else the server's short name. */
function nameOf(check) {
  const id = String(check?.id ?? '');
  if (Object.hasOwn(R.checks, id)) return R.checks[id];
  if (ownCheck(id)) return R.unknownCheck;
  return typeof check?.label === 'string' && check.label.trim() ? check.label : R.unknownCheck;
}

const kindOf = (state, posts) => (state === 'review_required' ? 'review' : state === 'approved' ? 'approved' : posts.length ? 'posts' : 'notReady');

function problemOf(d) {
  if (!d.render) return 'noVideo';
  return d.qc && d.qc.render_id === d.render.id ? '' : 'noChecks';
}

/** The checks in the order of what holds Approve: to fix, needs his OK, for him to check, then warnings and passed. */
function groupsOf(q) {
  const groups = [['fix', q.mustFix], ['okNeeded', q.overridable], ['yours', q.manual], ['warn', q.warns], ['passed', q.passed]];
  return Object.freeze(groups.filter(([, list]) => list.length).map(([key, list]) => Object.freeze({
    key, checks: Object.freeze(list.map((c) => Object.freeze({ id: String(c.id), name: nameOf(c) }))),
  })));
}

export function reviewModel(d, { now = Date.now(), tz } = {}) {
  const item = d?.item ?? {};
  const posts = Array.isArray(d?.posts) ? d.posts : [];
  const versionId = d?.version?.id ?? item.current_version_id ?? null;
  const problem = problemOf(d ?? {});
  const q = problem ? null : qcView(d);
  const states = postStates({ posts, approvals: d?.approvals ?? [], versionId, currentApprovalId: currentApprovalId(d), itemState: item.state ?? '', tz, now });
  return Object.freeze({
    id: item.id ?? null,
    title: String(item.title ?? ''),
    lang: item.language === 'hinglish' ? 'hi-Latn' : '',
    kind: kindOf(item.state, posts),
    versionNo: Number.isInteger(d?.version?.version_no) ? d.version.version_no : null,
    videoUrl: d?.render && ownFile(d?.urls?.video) ? d.urls.video : null,
    posterUrl: ownFile(d?.urls?.cover) ? d.urls.cover : null,
    fbCut: Boolean(d?.urls?.fbNeedsReview),
    problem,
    counts: q ? Object.freeze(reviewCounts(q)) : null,
    groups: q ? groupsOf(q) : Object.freeze([]),
    firstOpen: q ? ((q.mustFix[0] ?? q.overridable[0] ?? q.manual[0])?.id ?? null) : null,
    states,
  });
}
