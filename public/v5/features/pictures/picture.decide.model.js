// UI3 step 9 (S2): what he can do with a picture post now, and its ONE main button. Pure: the detail of GET /api/image-posts/:id and its page model in,
// the choices out. Approve first, then Post. Nothing here sends anything; a press does, and only after the question that names the places.
import { safeLink } from '../../../v2/features/posts/posts.api.js';
import { NAME } from '../../../v2/features/posts/publish-words.js';
import { PIC } from '../../strings/en.pictures.js';
import { fmt } from '../../strings/en.js';
import { MAKE } from '../../strings/en.pictures-make.js';
import { isPosted, rowsOf } from './picture.rows.model.js';
import { canWriteAgain, isSetAside } from './again.model.js';
import { smallOnPhone } from './small.model.js';
import { MORE } from '../../strings/en.pictures-more.js';

const A = PIC.act;
const N = PIC.next;
const LIST = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });
const PLACES = Object.freeze(['instagram', 'facebook']);
const WITH_ROWS = new Set(['approved', 'publishingStopped', 'publishing', 'partly', 'posted']);
const HAND = Object.freeze(['instagram', 'facebook', 'youtube']);
const names = (keys) => LIST.format(keys.map((k) => NAME[k]));
const known = (list) => (Array.isArray(list) ? list : []).filter((k) => NAME[k]);

/** Which call posts these places: both together, or one alone. null for none. */
export function callFor(platforms) {
  const [ig, fb] = [platforms.includes('instagram'), platforms.includes('facebook')];
  return ig && fb ? 'postBoth' : ig ? 'postInstagram' : fb ? 'postFacebook' : null;
}

/** Which of the steps this post is in (one word; the sentence and the button follow from it). */
function stepOf(d, m) {
  if (m.key === 'other') return 'other';
  if (m.key === 'failed' || m.key === 'rejected') return m.key;
  if (m.key === 'making') return d.job ? 'making' : 'drawingStopped';
  if (m.key === 'review') return d.job ? 'making' : 'review';
  if (d.job) return 'publishing';
  if (m.key === 'approved') return 'approved';
  if (m.key === 'publishing') return 'publishingStopped';
  return known(d.publishMissing).filter((k) => PLACES.includes(k) && !isPosted(d, k)).length ? 'partly' : 'posted';
}

/** The one reason every place that cannot post has in common (said once, in the bar), or null: a place can post, or the reasons differ. */
function sharedReason(rows) {
  const open = rows.filter((r) => !r.posted);
  const first = open[0]?.reason;
  return first && open.every((r) => !r.canPost && r.reason === first) ? first : null;
}

function sentenceOf(step, d, rows, shared) {
  if (step === 'partly') return fmt(N.partly, { live: names(known(d.publishLive)), left: names(known(d.publishMissing).filter((k) => !isPosted(d, k))) });
  if (step === 'approved' && d.spec?.format === 'single') return typeof d.undoSteps === 'number' ? MORE.single.ready : MORE.single.approved; // tools off: the bar says why, nothing tells him to save
  if (step === 'approved') return rows.some((r) => r.canPost) ? N.approved : shared ? N.approvedNothing : N.approvedNothingEach;
  if (step === 'other') return fmt(N.other, { state: d.state });
  if (step === 'rejected' && isSetAside(d)) return MAKE.again.setAside;
  if (step === 'making' && d.spec === null && d.job?.status !== 'paused') return MAKE.writing.line;
  if (d.spec && step === 'failed') return MAKE.draw.failed;
  if (d.spec && step === 'drawingStopped') return MAKE.draw.stopped;
  if (d.job?.status === 'paused' && (step === 'making' || step === 'publishing')) return N.paused;
  return N[step] ?? '';
}

/** The way out of a post that failed or stopped: when his words are there they are only drawn again (no AI); without words the AI writes it again. */
function wayOut(d, { held, busy }) {
  const off = { disabled: Boolean(busy) || Boolean(held), reason: held || null, platforms: [] };
  if (d.spec && !d.importStatus) return { key: 'redraw', label: busy === 'redraw' ? MAKE.draw.starting : MAKE.draw.again, ...off };
  return canWriteAgain(d) ? { key: 'rewrite', label: busy === 'rewrite' ? MAKE.draw.starting : MAKE.again.open, ...off } : null;
}

/** One approved picture that cannot be saved now: the server saves it only with the design tools on. */
const cannotSave = (step, d) => step === 'approved' && d.spec?.format === 'single' && typeof d.undoSteps !== 'number';

/** The one main button, or null when no button belongs to the step. */
function mainOf(step, d, m, rows, { held, busy, blocked }) {
  if (step === 'making' && d.spec) return { key: 'approve', label: A.approve, disabled: true, reason: PIC.edit.approveDrawing, platforms: [] };
  if (step === 'review') {
    const unchecked = d.importStatus === 'saved_unchecked' ? (d.importChecks === 'failed' ? MORE.imported.blockedFailed : MORE.imported.blocked) : null; // the server refuses it until its checks are done
    const nameless = d.spec?.format === 'single' && !String(d.spec.altText ?? '').trim() ? MORE.single.altEmpty : null;
    const reason = blocked || unchecked || nameless || (!d.spec ? PIC.rows.noSpec : m.noSlides ? PIC.slide.none : null);
    const small = reason || held || busy ? '' : smallOnPhone(d); // a short guide with small letters: Approve says so, and he may all the same
    return { key: 'approve', label: busy === 'approve' ? A.approving : A.approve, disabled: Boolean(reason || small) || Boolean(busy) || Boolean(held), reason: held || reason || small || null, platforms: [], ...(small ? { anyway: true } : {}) };
  }
  if (step === 'failed' || step === 'drawingStopped') return wayOut(d, { held, busy });
  if (step === 'approved' && d.spec?.format === 'single') { // never posted by the app: saved, for him to post
    if (cannotSave(step, d)) return null; // nothing that could be pressed: the bar says why in its place
    return { key: 'export', label: busy === 'export' ? MORE.single.exporting : MORE.single.export, disabled: Boolean(busy || held), reason: held || null, platforms: [] };
  }
  if (!['approved', 'publishingStopped', 'partly'].includes(step)) return null;
  const left = step === 'partly' ? known(d.publishMissing) : null;
  const inScope = rows.filter((r) => !left || left.includes(r.key));
  const targets = inScope.filter((r) => r.canPost && r.on).map((r) => r.key);
  const stuck = inScope.find((r) => !r.posted && r.reason);
  const reason = held || (targets.length ? null : inScope.some((r) => r.canPost) ? PIC.rows.pickOne : (stuck?.reason ?? PIC.rows.notReady));
  const label = busy ? A.posting : targets.length ? fmt(A.postTo, { names: names(targets) }) : A.post;
  return { key: 'post', label, disabled: Boolean(reason) || Boolean(busy), reason, platforms: targets };
}

/** Where "Write it again" stands when it is not the main button: under the caption of a post he can still change, in the bar of one that failed or was rejected. */
function rewritePlace(step, d, main) {
  if (!canWriteAgain(d) || main?.key === 'rewrite') return null;
  if (step === 'review' || step === 'approved') return 'slides';
  return ['failed', 'drawingStopped', 'rejected'].includes(step) ? 'bar' : null;
}

/**
 * @param {object} d the detail  @param {object} m pictureModel(d)
 * @param {{ off?: string[], held?: string, busy?: string }} [state] off = places he switched off; held = a lost reply (nothing more is sent until the page is
 * opened again); busy = the press on its way ('approve', 'post', ...); blocked = why Approve must wait (text not saved yet, a conflict open)
 * @returns {{ step, sentence, main, reject, rewrite, again, markable, rows }}
 */
export function decide(d, m, { off = [], held = '', busy = '', blocked = '' } = {}) {
  const step = stepOf(d, m);
  const rows = WITH_ROWS.has(step) ? rowsOf(d, { off }) : null;
  const main = mainOf(step, d, m, rows ?? [], { held, busy, blocked });
  const shared = rows && ['approved', 'publishingStopped', 'partly'].includes(step) ? sharedReason(rows) : null;
  const live = !held && !busy;
  const markable = live && rows && step !== 'publishing' ? HAND.filter((k) => !isPosted(d, k)) : [];
  const fb = d.facebookSendAgain && typeof d.facebookSendAgain === 'object' ? d.facebookSendAgain : null;
  return Object.freeze({
    step, sentence: sentenceOf(step, d, rows ?? [], shared), shared, main: main && Object.freeze(main), rows,
    reject: live && (step === 'review' || step === 'approved'),
    rewrite: live ? rewritePlace(step, d, main) : null,
    again: live && fb && ['approved', 'publishingStopped', 'partly'].includes(step) ? Object.freeze({ sentAt: fb.sentAt ?? null }) : null,
    markable: Object.freeze(markable),
    toolsOff: cannotSave(step, d),
  });
}

/** The marking form: a place from the offered ones, and a link that is https or nothing. -> { ok, platform, url } | { ok: false, error }. */
export function markChoice({ platform, url }, allowed) {
  if (!platform) return { ok: false, error: PIC.mark.pick };
  if (!allowed.includes(platform)) return { ok: false, error: PIC.mark.pick };
  const link = String(url ?? '').trim();
  if (link && !safeLink(link)) return { ok: false, error: PIC.mark.linkBad };
  return { ok: true, platform, url: link };
}
