// App v5 W3.2 S4: the Review screen's model. Pure and immutable: no DOM, no network.
// Input: GET /api/content/:id. Every check uses the app's own words: its title (strings/checks.js) and, when it is not passed, one sentence with the
// number and the place (strings/check-reasons.js). The server's labels are never shown.
import { choices } from './remake.model.js';
import { qcView } from '../../../v2/features/videos/approve.model.js';
import { reviewCounts } from '../../../v2/features/videos/review-counts.js';
import { missingText } from '../../core/missing.model.js';
import { ownFile } from '../../core/own-path.js';
import { isRecordingOrigin } from '../../core/recording-origin.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { MISSING } from '../../strings/en.missing.js';
import { CHECK_NAMES, faultText, passedText } from '../../strings/checks.js';
import { reasonText } from '../../strings/check-reasons.js';
import { VERDICT } from '../../strings/en.verdict.js';
import { playsOf } from './jump.model.js';
import { isFixed, wayTo } from './ways.model.js';
import { newsText } from './news.model.js';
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
const FAILED_MAKING = new Set(['failed', 'cancelled']);

/** The check's name in the app's own words, or one fixed sentence for a check this app has no name for. */
export const nameOf = (check) => (Object.hasOwn(CHECK_NAMES, String(check?.id ?? '')) ? passedText(check) : R.unknownCheck);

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
  return name ? [Object.freeze({ id: 'files.no_words', name, ...(isFixed(d) ? {} : { to: Object.freeze({ href: `#/edit/${encodeURIComponent(d.item.id)}`, label: MISSING.open }) }) })] : [];
}

const FAULTS = ['fix', 'okNeeded', 'care', 'warn', 'small']; // these say what is wrong; his own checks and the passed ones say what holds
const NOT_MEASURED = 'recording.quality'; // nothing is wrong and nothing waits: one quiet line

/** One line of a group: { id, name, why, plays, to }; a passed one is only its name. */
function lineOf(d, key, c, workshop) {
  const line = { id: String(c.id), name: (FAULTS.includes(key) && faultText(c)) || nameOf(c) };
  if (key === 'passed') return Object.freeze(line);
  const why = reasonText(c);
  const to = key === 'yours' ? null : wayTo(d, { id: line.id, detail: c.detail }, workshop);
  return Object.freeze({ ...line, ...(why ? { why } : {}), plays: playsOf(d, c), ...(to ? { to } : {}) });
}

/**
 * The checks in the order of what holds Approve: to fix, needs his OK, the warnings to look at before a post, for him to
 * check, then what is new in this video, the warnings his last approved videos had too (folded), and passed.
 * d.qcFold names the first and the folded ones (src/qc/usual.js).
 */
function groupsOf(d, q, screens, workshop) {
  const isScreens = (c) => screens > 0 && c.id === PRIVACY_CHECK;
  const [care, small] = [new Set(d.qcFold?.care), new Set(d.qcFold?.small)];
  const fresh = q.warns.filter((c) => !care.has(c.id) && !small.has(c.id));
  const groups = [['fix', q.mustFix.filter((c) => !isScreens(c))], ['okNeeded', q.overridable], ['care', q.warns.filter((c) => care.has(c.id))],
    ['yours', [...q.mustFix.filter(isScreens), ...q.manual]], ['warn', fresh], ['small', q.warns.filter((c) => small.has(c.id))], ['passed', q.passed]];
  const more = { warn: besides(d) };
  return Object.freeze(groups.filter(([key, list]) => list.length || more[key]?.length).map(([key, list]) => Object.freeze({
    key, checks: Object.freeze([...(more[key] ?? []), ...list.map((c) => lineOf(d, key, c, workshop))]),
  })));
}

/** Check's answer in one line: { say, ready }. Nothing wrong found is "Ready to post": his own look and his approval still come. */
function verdictOf(groups, { failed, waits }) {
  const count = (key) => groups.find((g) => g.key === key)?.checks.length ?? 0;
  const said = (n, forms) => fmt(n === 1 ? forms.one : forms.many, { n });
  const [stops, look] = [count('fix'), count('okNeeded') + count('care') + count('warn')];
  if (stops) return Object.freeze({ say: look ? fmt(VERDICT.both, { stops: said(stops, VERDICT.stops), n: look }) : said(stops, VERDICT.stops), ready: false });
  if (failed && !look) return Object.freeze({ say: VERDICT.notYet, ready: false }); // private words on a screen, or a report that names no check
  if (look) return Object.freeze({ say: said(look, VERDICT.look), ready: false });
  return Object.freeze({ say: waits ? VERDICT.readyWithout : VERDICT.ready, ready: true, ...(count('small') ? { same: true } : {}) });
}

/** What could not be measured, one sentence, or ''. */
const quietOf = (d) => (d?.qc?.checks ?? []).filter((c) => c.id === NOT_MEASURED && c.status === 'skipped').map(reasonText).join('');

export function reviewModel(d, { now = Date.now(), tz } = {}) {
  const item = d?.item ?? {};
  const posts = Array.isArray(d?.posts) ? d.posts : [];
  const versionId = d?.version?.id ?? item.current_version_id ?? null;
  const problem = problemOf(d ?? {});
  const q = problem ? null : qcView(d);
  const screens = q && q.mustFix.some((c) => c.id === PRIVACY_CHECK) ? screensOf(d) : 0;
  const workshop = isRecordingOrigin(d?.version?.package) ? 'edit' : 'make';
  const groups = q ? groupsOf(d, q, screens, workshop) : Object.freeze([]);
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
    news: newsText(d?.news),
    videoUrl: d?.render && ownFile(d?.urls?.video) ? d.urls.video : null,
    posterUrl: ownFile(d?.urls?.cover) ? d.urls.cover : null,
    gone: d?.filmDeleted?.at ? d.filmDeleted : null, // he deleted the file: the cover and a line stand where the player stood
    tz,
    files: Object.freeze(problem && problem !== 'noChecks' ? [] : FILES.filter((key) => ownFile(d?.urls?.[key])).map((key) => Object.freeze({ name: R.files[key], url: d.urls[key] }))),
    fbCut: Boolean(d?.urls?.fbNeedsReview),
    problem,
    editWaits: Boolean(d?.editWaits) && ['review', 'approved'].includes(kind) && (!problem || problem === 'noChecks'), // a change of his in Edit is not in this video
    remake: problem === 'makeFailed' ? choices(d) : null, // can it be made again from this page?
    counts: q ? Object.freeze(reviewCounts(q)) : null,
    screens: screens > 0 ? 1 : 0,
    groups,
    verdict: q ? verdictOf(groups, { failed: q.result === 'fail', waits: Boolean(d?.editWaits) }) : null,
    quiet: q ? quietOf(d) : '',
    firstOpen: groups.find((g) => !['warn', 'small', 'passed'].includes(g.key))?.checks[0]?.id ?? null,
    states,
    sources: sourcesOf(d),
    claims: claimCount(d),
  });
}
