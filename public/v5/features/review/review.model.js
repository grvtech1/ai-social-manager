// App v5 W3.2 S4: the Review screen's model. Pure and immutable: no DOM, no network.
// Input: GET /api/content/:id. Every check uses the app's own words (strings/checks.js); the server's labels and details are never shown.
import { choices } from './remake.model.js';
import { qcView } from '../../../v2/features/videos/approve.model.js';
import { reviewCounts } from '../../../v2/features/videos/review-counts.js';
import { missingText } from '../../core/missing.model.js';
import { ownFile } from '../../core/own-path.js';
import { STRINGS } from '../../strings/en.js';
import { MISSING } from '../../strings/en.missing.js';
import { CHECK_NAMES, faultText } from '../../strings/checks.js';
import { playsOf } from './jump.model.js';
import { sourcesOf } from './sources.model.js';
import { claimCount } from './claims.model.js';
import { barOf, makingPage } from './making.model.js';
import { postStates } from '../post/states.model.js';

const R = STRINGS.review;

/** The approval that covers this version and this video file (the old app's rule, publishing.model.js currentApproval). */
export function currentApprovalId(d) {
  const versionId = d?.version?.id ?? d?.item?.current_version_id;
  return d?.approvals?.find((a) => a.version_id === versionId && a.render_id === d.render?.id && a.decision === 'approved' && !a.revoked_at)?.id ?? null;
}

const FILES = Object.freeze(['video', 'fb', 'srt', 'vtt', 'cover']); // the older screen's download links, in its order
const PRIVACY_CHECK = 'privacy.media';
const STOPPED = new Set(['rejected', 'cancelled', 'expired']);
const RECORDING = 'recording'; // src/content/recording-origin.js RECORDING_PROVIDER, which the browser cannot import
const FAILED_MAKING = new Set(['failed', 'cancelled']);

/** The check's name in the app's own words, or one fixed sentence for a check this app has no name for. */
export const nameOf = (check) => {
  const id = String(check?.id ?? '');
  return Object.hasOwn(CHECK_NAMES, id) ? CHECK_NAMES[id] : R.unknownCheck;
};

/** making: this version has no finished video yet (making.model.js); an old post of an earlier one does not hide that. */
function kindOf(state, posts, making) {
  if (state === 'review_required') return 'review';
  if (state === 'approved') return 'approved';
  if (making) return 'notReady';
  if (posts.some((p) => p.state !== 'cancelled')) return 'posts';
  return STOPPED.has(state) ? 'stopped' : 'notReady';
}

function problemOf(d) {
  if (!d.render) return 'noVideo';
  if (d.render.status && d.render.status !== 'succeeded') return FAILED_MAKING.has(d.render.status) ? 'makeFailed' : 'notMade';
  return d.qc && d.qc.render_id === d.render.id ? '' : 'noChecks';
}

/** The flagged screens the page can show: privacy.media then waits for his own look, not for a fix. */
const screensOf = (d) => (Array.isArray(d?.qcAccept?.privacy?.groups) ? d.qcAccept.privacy.groups.length : 0);

/** What is worth a look and no check of the video file says: a file of his that is not in it. */
function besides(d) {
  const name = missingText(d.noWords, 'video', { named: true });
  return name ? [Object.freeze({ id: 'files.no_words', name, to: Object.freeze({ href: `#/edit/${encodeURIComponent(d.item.id)}`, label: MISSING.open }) })] : [];
}

/** The checks in the order of what holds Approve: to fix, needs his OK, for him to check, then warnings and passed (nothing to look at there). */
function groupsOf(d, q, screens) {
  const isScreens = (c) => screens > 0 && c.id === PRIVACY_CHECK;
  const groups = [['fix', q.mustFix.filter((c) => !isScreens(c))], ['okNeeded', q.overridable], ['yours', [...q.mustFix.filter(isScreens), ...q.manual]], ['warn', q.warns], ['passed', q.passed]];
  const FAULTS = ['fix', 'okNeeded', 'warn']; // these say what is wrong; his own checks and the passed ones say what holds
  const more = { warn: besides(d) };
  return Object.freeze(groups.filter(([key, list]) => list.length || more[key]?.length).map(([key, list]) => Object.freeze({
    key, checks: Object.freeze([...(more[key] ?? []), ...list.map((c) => Object.freeze({ id: String(c.id), name: (FAULTS.includes(key) && faultText(c)) || nameOf(c), ...(key === 'passed' ? {} : { plays: playsOf(d, c) }) }))]),
  })));
}

export function reviewModel(d, { now = Date.now(), tz } = {}) {
  const item = d?.item ?? {};
  const posts = Array.isArray(d?.posts) ? d.posts : [];
  const versionId = d?.version?.id ?? item.current_version_id ?? null;
  const made = d?.version?.package?.generation;
  const problem = problemOf(d ?? {});
  const q = problem ? null : qcView(d);
  const screens = q && q.mustFix.some((c) => c.id === PRIVACY_CHECK) ? screensOf(d) : 0;
  const groups = q ? groupsOf(d, q, screens) : Object.freeze([]);
  const workshop = made?.method === 'manual' && made.provider === RECORDING ? 'edit' : 'make';
  const page = makingPage(d, { workshop });
  const kind = kindOf(item.state, posts, page);
  const states = postStates({ posts, approvals: d?.approvals ?? [], versionId, currentApprovalId: currentApprovalId(d), itemState: item.state ?? '', tz, now });
  return Object.freeze({
    id: item.id ?? null,
    title: String(item.title ?? ''),
    lang: item.language === 'hinglish' ? 'hi-Latn' : '',
    kind,
    making: kind === 'notReady' && page ? barOf(page, item.id) : null, // the card of making.panel.js stands here, and what the step bar shows
    failed: item.state === 'failed',
    workshop, // where its cuts or shots are changed
    versionNo: Number.isInteger(d?.version?.version_no) ? d.version.version_no : null,
    videoUrl: d?.render && ownFile(d?.urls?.video) ? d.urls.video : null,
    posterUrl: ownFile(d?.urls?.cover) ? d.urls.cover : null,
    files: Object.freeze(problem && problem !== 'noChecks' ? [] : FILES.filter((key) => ownFile(d?.urls?.[key])).map((key) => Object.freeze({ name: R.files[key], url: d.urls[key] }))),
    fbCut: Boolean(d?.urls?.fbNeedsReview),
    problem,
    editWaits: Boolean(d?.editWaits) && ['review', 'approved'].includes(kind) && (!problem || problem === 'noChecks'), // a change of his in Edit is not in this video
    remake: problem === 'makeFailed' ? choices(d) : null, // can it be made again from this page?
    counts: q ? Object.freeze(reviewCounts(q)) : null,
    screens: screens > 0 ? 1 : 0,
    groups,
    firstOpen: groups.find((g) => g.key !== 'warn' && g.key !== 'passed')?.checks[0]?.id ?? null,
    states,
    sources: sourcesOf(d),
    claims: claimCount(d),
  });
}
