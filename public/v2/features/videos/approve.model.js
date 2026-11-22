// The approve gate of a video page: the checks split by what he can do about them, why Approve is grey, and the body of
// POST /api/content/:id/approve with his one tick and his screen boxes (qc-accept.model.js). Pure at import (no document, no
// network). videos.api.js re-exports what other files read from it, so the package's public names do not move.
import { STRINGS } from '../../strings/en.js';
import { acceptPayload, privacyPayload, PRIVACY_CHECK } from './qc-accept.model.js';

const T = STRINGS.videos;
const fmt = (template, vars = {}) => String(template).replace(/\{(\w+)\}/g, (whole, key) => (key in vars ? String(vars[key]) : whole));
const plural = (n, forms, vars = {}) => fmt(forms[n === 1 ? 'one' : 'other'], { n, ...vars });

export function manualKey(d) {
  if (!d?.item?.id || !d.version?.id || !d.render?.id || !d.qc?.id || d.qc.render_id !== d.render.id) return '';
  return JSON.stringify([d.item.id, d.version.id, d.render.id, d.qc.id]);
}

export function qcView(d) {
  const qc = d?.qc;
  if (!qc) return null;
  const checks = qc.checks ?? [];
  const by = (status) => checks.filter((c) => c.status === status);
  const allowed = new Set(d.qcOverridable ?? []);
  const fails = by('fail');
  return Object.freeze({ id: qc.id, result: qc.result, passed: by('pass'), warns: by('warn'), manual: by('manual'), fails, mustFix: fails.filter((c) => !allowed.has(c.id)), overridable: fails.filter((c) => allowed.has(c.id)) });
}

/** Why Approve is grey, in the order he can act on it: a check to fix, the one "I watched this version" box, then the ticks. */
export function approveGate({ manual = 0, ticked = 0, mustFix = 0, needTick = 0 } = {}) {
  const left = Math.max(0, manual - ticked);
  let reason = '';
  if (mustFix > 0) reason = plural(mustFix, T.gate.mustFix);
  else if (needTick > 0) reason = plural(needTick, T.gate.needTick);
  else if (left > 0) reason = plural(left, ticked > 0 ? T.gate.tickMore : T.gate.tick);
  return Object.freeze({ enabled: reason === '', reason, left });
}

/** The v1 rule (studio.js approveAllowed): in review, checks ran on the latest render, nothing fails that he may not override. */
export function canApprove(d) {
  const qc = d?.qc;
  if (d?.item?.state !== 'review_required' || !qc || qc.render_id !== d.render?.id) return false;
  const fails = (qc.checks ?? []).filter((c) => c.status === 'fail');
  const allowed = new Set(d.qcOverridable ?? []);
  return qc.result !== 'fail' || (fails.length > 0 && fails.every((c) => allowed.has(c.id)));
}

// privacy.media waits for his screen boxes, not for a fix, when the page has its evidence: it leaves the must-fix count once
// every screen is confirmed (qc-accept.model.js privacyPayload).
const mustFixOf = (d, q, screens) => q.mustFix.filter((c) => !(c.id === PRIVACY_CHECK && privacyPayload(d, screens))).length;

/** The gate for this page now: the manual ticks, the checks to fix, the one tick for the taste checks (for exactly what is shown). */
export function gateFor(d, ticked, tickedKey, screens) {
  const q = qcView(d);
  if (!q) return approveGate();
  const ids = new Set(q.manual.map((c) => c.id));
  const needTick = q.overridable.length > 0 && !acceptPayload(d, tickedKey, screens) ? 1 : 0;
  return approveGate({ manual: ids.size, ticked: [...ticked].filter((id) => ids.has(id)).length, mustFix: mustFixOf(d, q, screens), needTick });
}

/**
 * The body of POST /api/content/:id/approve. Approving acknowledges every warning (the Checks tab says so) and ONLY the manual
 * checks he ticked (ticked: the ids of his boxes; one he did not tick is never sent, so the server refuses); his one tick goes
 * as `accept` and his screen boxes as `privacy` (the server checks both again against this render and each finding).
 */
export function approvePayload(d, tickedKey = '', screens = undefined, ticked = new Set()) {
  const q = qcView(d);
  const accept = acceptPayload(d, tickedKey, screens);
  const privacy = privacyPayload(d, screens);
  const acknowledged = [...q.warns, ...q.manual.filter((c) => ticked.has(c.id))].map((c) => c.id);
  return { versionId: d.version.id, renderId: d.render?.id, qcId: q.id, acknowledged, ...(accept ? { accept } : {}), ...(privacy ? { privacy } : {}) };
}
