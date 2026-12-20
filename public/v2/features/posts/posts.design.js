// P09 step 4: what the design tools add to the post page, as data (no DOM). designOf() reads one post answer (GET /api/image-posts/:id) and says
// what is new on the page: a single picture, a short guide, the Undo and Make one picture buttons, the checks of a guide, the shared status
// lines. It is null for an ordinary post while the switch is off, so that page stays today's, byte for byte. The server sends specHash and
// undoSteps only while the design tools are on; that is how this file knows the switch is on.
import { STRINGS } from '../../strings/en.js';

const T = STRINGS.posts;
const D = T.design;

/** The slide types that can become a single picture (src/imageposts/spec.js SINGLE_TYPES; test/posts-status-view.test.js pins them). */
export const SINGLE_SLIDE_TYPES = Object.freeze(['cover', 'point', 'stat', 'compare', 'list']);
const POSTED = new Set(['published', 'publishing']);
const yes = Object.freeze({ ok: true, reason: null });
const no = (reason) => Object.freeze({ ok: false, reason });

/** The sentence that stops Approve, and whether he may approve anyway (only for text that is too small on a phone). */
function approveOf(d, { single, guide, phone }) {
  if (single && !String(d.spec?.altText ?? '').trim()) return Object.freeze({ reason: D.single.altNeeded, anyway: false });
  if (!guide) return null;
  const hard = (d.value?.items ?? []).find((i) => String(i.id ?? '').startsWith('guide-') && !i.ok && i.fix);
  if (hard) return Object.freeze({ reason: String(hard.fix), anyway: false });
  const small = phone.find((i) => i.kind === 'size');
  return small ? Object.freeze({ reason: small.sentence, anyway: true }) : null;
}

/** The lines the status box adds: the shared "changed after approval" line, the kept warning, a hook that lost its answer, the switch-off line. */
function notesOf(d, { on, single, guide }) {
  const approval = d.generation?.approval ?? null;
  const notes = [];
  if (on && d.state === 'review' && approval) notes.push(D.status.changed);
  if (on && d.state === 'approved' && approval?.warning === 'small-text') notes.push(D.status.smallText);
  if (on && d.spec?.hookChoice?.flag === 'payoff_deleted') notes.push(D.status.hookGone);
  if (!on && (guide || (single && d.state !== 'approved'))) notes.push(D.off); // an approved single says it on Export picture itself
  return notes;
}

export function designOf(d, { ownFile = () => true } = {}) {
  const on = typeof d.undoSteps === 'number';
  const single = d.spec?.format === 'single';
  const guide = d.spec?.guide === true;
  if (!on && !single && !guide) return null;
  const phone = on && guide && Array.isArray(d.phoneCheck?.issues)
    ? d.phoneCheck.issues.filter((i) => typeof i?.sentence === 'string').map((i) => Object.freeze({ slide: i.slide, kind: i.kind, sentence: i.sentence })) : [];
  const spec = { single, guide, phone };
  const sourcesFile = on && guide && Array.isArray(d.slideFiles) ? d.slideFiles[d.spec?.slides?.length ?? -1] : null;
  const sourcesPage = [sourcesFile?.jpg, sourcesFile?.png].find(ownFile) ?? null;
  return Object.freeze({
    on, single, guide, phone, altText: String(d.spec?.altText ?? ''), undoSteps: on ? d.undoSteps : 0, specHash: d.specHash ?? null,
    parentId: single && typeof d.generation?.madeFrom?.postId === 'string' ? d.generation.madeFrom.postId : null,
    approve: on ? approveOf(d, spec) : null, notes: Object.freeze(notesOf(d, { on, single, guide })), sourcesPage,
    checksOpen: on && guide && (phone.length > 0 || (d.value?.items ?? []).some((i) => !i.ok)),
  });
}

/** The status box of the post, with the single picture's words, Approve's reason and the extra lines. `status` is the usual one. */
export function designStatus(status, d, design) {
  if (!design) return status;
  let next = status;
  if (design.single && d.state === 'approved') {
    next = { ...status, key: 'approvedSingle', line: D.single.ready, sub: '', primary: { label: D.single.export, action: 'export-single', busy: Boolean(d.job), reason: design.on ? null : D.off } };
  } else if (design.approve && status.primary?.action === 'approve') {
    next = { ...status, primary: { ...status.primary, reason: design.approve.reason } };
  }
  return design.notes.length ? Object.freeze({ ...next, notes: design.notes }) : Object.freeze(next);
}

/** The two new slide buttons for slide `s` of the model `m`: { single, undo, note } where each button is { ok, reason }. */
export function slideDesign(m, s) {
  const busy = no(T.actions.busy);
  const gone = POSTED.has(m.state) ? D.reasons.postedSingle : D.reasons.notReady; // only used while the post cannot be changed (not review or approved)
  let single = yes;
  if (m.busy) single = busy;
  else if (!m.editable) single = no(gone);
  else if (m.template !== 'classic') single = no(D.reasons.notClassic);
  else if (!SINGLE_SLIDE_TYPES.includes(s.type)) single = no(D.reasons.notSingle);
  let undo = yes;
  if (m.busy) undo = busy;
  else if (POSTED.has(m.state)) undo = no(D.reasons.posted);
  else if (!m.editable) undo = no(D.reasons.notReady);
  else if (!m.design.undoSteps) undo = no(D.reasons.nothing);
  return Object.freeze({ single, undo, note: undo.ok && m.state === 'approved' ? D.reasons.needsApproval : null });
}
