// QC override: which taste-based checks he can name his way past, and the helpers every gate uses.
//
// OVERRIDABLE is a closed allowlist, read from the one classification table (src/qc/check-classes.js). Every check NOT
// in it is blocking by default, including every check added in future. That default-deny rule means privacy.*,
// assets.rights, claims.*, sources.*, content.no_fake_experience, language.hype, disclosure.ai, demo.present (a claimed
// live test with no recording of it: honesty, not taste), content.placeholders, package.valid, metadata.limits,
// video.duration/present/format/faststart/size, audio.intelligible and human.only are never overridable without an
// explicit code change and review.
//
// Two ways past a taste fail, one validation path: a typed reason per check (overrides: [{ id, reason }], the older
// clients), or his one tick on the video page (accept: { renderId, checks: [{ id, finding }] }), which acceptAll()
// turns into the same override entries with a reason written for him, bound to the render and to each finding.
import crypto from 'node:crypto';
import { conflict, invalid } from '../core/errors.js';
import { CHECK_CLASSES, checkClass, classOf } from './check-classes.js';

/**
 * The checks he may accept (the one tick): the taste rows of CHECK_CLASSES, and the rows that are taste for one kind of
 * finding (sources.fresh "older than N days"); whether THIS failing check may be accepted is isTasteCheck(check).
 * Anything not in this set is a safety, honesty, platform, rights or file-integrity rule and must be fixed.
 */
export const OVERRIDABLE = Object.freeze(new Set(Object.entries(CHECK_CLASSES).filter(([, c]) => c.kind === 'taste' || c.kind === 'finding').map(([id]) => id)));

// The checks a TYPED reason may name: the ten the reason box covered before the one tick, less any that is hard now
// (critic.story). A newer taste check is accepted only with the tick, which says what it saw (render and finding).
const ORIGINAL_TYPED = ['hook.matches', 'content.takeaway', 'content.cta', 'series.length', 'captions.fit', 'slides.fit', 'audio.clipping', 'critic.loudness', 'critic.broll', 'critic.story'];
export const TYPED_OVERRIDABLE = Object.freeze(new Set(ORIGINAL_TYPED.filter((id) => OVERRIDABLE.has(id))));

/** True when this failing check may be accepted: its class in the one table, for what it found, is taste. */
export const isTasteCheck = (c) => classOf(c).kind === 'taste';
/** True when this failing check is cleared only by its own explicit confirmation (privacy.media: src/qc/privacy-confirm.js). */
export const isOwnerReviewCheck = (c) => classOf(c).kind === 'owner_review';

// A report marked failed with no failing check in it (an older, restored or edited row; a creator check rewritten to
// manual): there is nothing he could name his way past, so it always blocks.
export const UNEXPLAINED_FAIL = 'qc.unexplained_fail';
const unexplained = (qc) => qc.result === 'fail' && !qc.checks.some((c) => c.status === 'fail');

// What an override was given for: the check and the words of its finding. The same check failing another way (six
// missing lines where he accepted one) is a finding he has not seen, so the override does not cover it.
export const findingOf = (c) => crypto.createHash('sha256').update(`${c.id}\n${c.detail ?? ''}`).digest('hex').slice(0, 16);

// His tick was given for another render or for findings that changed: what he accepted is not what is there now.
export const STALE_ACCEPT = 'This version changed after you accepted the checks';
const WATCH_AGAIN = 'Watch this version again, then tick again if it is still fine.';
// A tick lists distinct failing taste checks, so it can never need more entries than there are taste checks.
const MAX_ACCEPTED = OVERRIDABLE.size;
const MAX_REASON = 300;

// A reason is his words: control and invisible format characters do not count, and it needs three letters or digits.
const cleanReason = (r) => r.replace(/[\p{Cc}\p{Cf}]/gu, '').trim();
const LETTERS_OR_DIGITS = /[\p{L}\p{N}]/gu;

/**
 * Validate override entries against the current QC report.
 * Returns a normalised, de-duplicated `[{ id, reason, finding, accepted? }]` (`accepted: true` marks an entry made from
 * his tick by acceptAll(); callers pass only { id, reason, finding? } for typed entries, so a body cannot claim to be a tick).
 * renderId: the render a typed body says it was written for (optional for the older clients; when given it must be this one).
 * Throws `invalid()` (422) when:
 *   – an entry's id or reason is not text, its finding is given and is not text, or renderId is given and is not text,
 *   – an id is not a currently failing check on this QC, or its class is not taste, or a typed entry names a check
 *     outside TYPED_OVERRIDABLE,
 *   – the reason has fewer than 3 letters or digits, or is over 300 characters (after cleaning).
 * Throws `conflict()` (409, STALE_ACCEPT) when renderId is another render, or an entry names the finding it was given
 * for and the check now says something else.
 */
export function validateOverrides(qc, overrides, { renderId } = {}) {
  if (!Array.isArray(overrides) || overrides.length === 0) return [];
  if (renderId !== undefined && renderId !== null) {
    if (typeof renderId !== 'string') throw invalid('renderId must be text');
    if (renderId !== qc.render_id) throw conflict(`${STALE_ACCEPT}: it was rendered again.`, WATCH_AGAIN);
  }
  const fails = new Map(qc.checks.filter((c) => c.status === 'fail').map((c) => [c.id, c]));
  const seen = new Set();
  const out = [];
  for (const o of overrides) {
    if (typeof o?.id !== 'string' || typeof o?.reason !== 'string') throw invalid('Each override needs a check id and a reason, both as text');
    if (o.finding !== undefined && typeof o.finding !== 'string') throw invalid('The finding an override was given for must be text');
    const id = o.id.trim();
    if (seen.has(id)) continue; // silently de-duplicate
    const check = fails.get(id);
    if (!check) throw invalid(`"${id}" is not a currently failing check on this QC report and cannot be overridden`);
    // A screen confirmation (confirmed: true, made only by confirmPrivacy) clears only an owner_review check; the tick and a
    // typed reason clear only a taste check. A hard check: nothing.
    const review = o.confirmed === true;
    const allowed = review ? isOwnerReviewCheck(check) : isTasteCheck(check) && (o.accepted === true || TYPED_OVERRIDABLE.has(id));
    if (!allowed) throw invalid(`"${id}" cannot be overridden this way — ${isTasteCheck(check) ? 'watch the video and use the one tick' : isOwnerReviewCheck(check) ? 'look at each flagged screen and confirm it' : 'it must be fixed (privacy, rights, honesty, platform rule or file integrity)'}`);
    const finding = findingOf(check);
    if (o.finding !== undefined && o.finding !== finding) throw conflict(`${STALE_ACCEPT}: "${check.label ?? id}" now says something else.`, WATCH_AGAIN);
    const reason = cleanReason(o.reason);
    if (reason.length > MAX_REASON || (reason.match(LETTERS_OR_DIGITS) ?? []).length < 3) {
      throw invalid(`The reason for "${id}" needs at least 3 letters or digits, and 300 characters at most`);
    }
    seen.add(id);
    out.push({ id, reason, finding, ...(review ? { confirmed: true } : o.accepted === true ? { accepted: true } : {}) });
  }
  return out;
}

const isFailingTaste = (c) => c.status === 'fail' && isTasteCheck(c);

/**
 * What the video page needs for the tick, from the current QC report: the render it is bound to, the failing taste
 * checks with their findings (the tick covers exactly these), and the failing hard checks with the plain reason no
 * tick is offered for them (UNEXPLAINED_FAIL for a report failed with no failing check). null without a report.
 */
export function acceptView(qc) {
  if (!qc) return null;
  const fails = qc.checks.filter((c) => c.status === 'fail');
  const hardFails = fails.filter((c) => !isTasteCheck(c)).map((c) => ({ id: c.id, why: classOf(c).why }));
  return {
    renderId: qc.render_id,
    acceptable: fails.filter(isFailingTaste).map((c) => ({ id: c.id, finding: findingOf(c) })),
    hard: unexplained(qc) ? [...hardFails, { id: UNEXPLAINED_FAIL, why: checkClass(UNEXPLAINED_FAIL).why }] : hardFails,
  };
}

// "9 Nov 2026, 18:40" in his time zone (UTC, said, if the zone is not one the clock knows).
export function whenText(at, timeZone) {
  const opts = { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  try {
    return new Intl.DateTimeFormat('en-GB', { ...opts, timeZone }).format(at);
  } catch {
    return `${new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: 'UTC' }).format(at)} UTC`;
  }
}

// "<head>A, B and 3 more (9 Nov 2026, 18:40)", never over MAX_REASON characters: the reason written for him.
export function writtenReason(head, labels, when, unit = 'checks') {
  const tail = ` (${when})`;
  for (let n = labels.length; n > 0; n -= 1) {
    const more = labels.length - n;
    const text = `${head}${labels.slice(0, n).join(', ')}${more ? ` and ${more} more` : ''}${tail}`;
    if (text.length <= MAX_REASON) return text;
  }
  return `${head}${labels.length} ${unit}${tail}`.slice(0, MAX_REASON);
}

/**
 * What the video page says about his last tick, from the approvals (newest first, overrides decoded) and what is
 * current: accepted { at, checks: [{ id, label }] } while the approval it made still holds for this version, render and
 * report; stale { at, count } when that approval no longer covers what is there (a new version, a re-render, a changed
 * finding); neither when his latest approval had no tick or he rejected or cancelled since.
 */
export function tickState(approvals, { versionId, renderId, qc }) {
  const last = (approvals ?? []).find((a) => a.decision === 'approved');
  const ticked = (last?.overrides ?? []).filter((o) => o?.accepted === true);
  if (!ticked.length) return { accepted: null, stale: null };
  const labelOf = new Map((qc?.checks ?? []).map((c) => [c.id, c.label ?? c.id]));
  const holds = approvalHolds(last, { versionId, renderId, qc });
  if (holds) return { accepted: { at: last.created_at, checks: ticked.map((o) => ({ id: o.id, label: labelOf.get(o.id) ?? o.id })) }, stale: null };
  if (last.revoked_at && !/^superseded/.test(last.revoked_reason ?? '')) return { accepted: null, stale: null };
  return { accepted: null, stale: { at: last.created_at, count: ticked.length } };
}

// His approval still holds for this version, render and report (the gates would let it through).
const approvalHolds = (a, { versionId, renderId, qc }) => !a.revoked_at && a.version_id === versionId && a.render_id === renderId && qc?.render_id === renderId && blockingFails(qc, a.overrides).length === 0;

/**
 * The same for his screen confirmation: checked { at } ("Screen checked by you on 9 Nov 18:40") while the approval that
 * carries it holds; stale { at } when a change made it stale; neither otherwise.
 */
export function privacyState(approvals, { versionId, renderId, qc }) {
  const last = (approvals ?? []).find((a) => a.decision === 'approved');
  if (!(last?.overrides ?? []).some((o) => o?.confirmed === true)) return { checked: null, stale: null };
  if (approvalHolds(last, { versionId, renderId, qc })) return { checked: { at: last.created_at }, stale: null };
  if (last.revoked_at && !/^superseded/.test(last.revoked_reason ?? '')) return { checked: null, stale: null };
  return { checked: null, stale: { at: last.created_at } };
}

/**
 * His one tick, "I watched this version and it is fine as it is": accept = { renderId, checks: [{ id, finding }] }, the
 * render and the failing taste checks exactly as the page showed them. Returns the override entries for
 * validateOverrides (which checks each id and finding again): { id, reason, finding, accepted: true }, the reason
 * written for him with the date and time. null/undefined/false: no tick, [].
 * 422 for a malformed tick; 409 (STALE_ACCEPT) when it was given for another render, a taste check fails now that he
 * did not see, or a check he accepted no longer fails. A hard check in it is refused by validateOverrides (422).
 */
export function acceptAll(qc, accept, { at = new Date(), timeZone = 'UTC' } = {}) {
  if (accept === undefined || accept === null || accept === false) return [];
  const shape = accept && typeof accept === 'object' && !Array.isArray(accept) && typeof accept.renderId === 'string' && Array.isArray(accept.checks);
  if (!shape || accept.checks.length === 0 || accept.checks.length > MAX_ACCEPTED) throw invalid('The tick needs the render it was given for and the failing checks it covers');
  if (accept.checks.some((c) => typeof c?.id !== 'string' || typeof c?.finding !== 'string')) throw invalid('Each accepted check needs its id and its finding, both as text');
  if (accept.renderId !== qc.render_id) throw conflict(`${STALE_ACCEPT}: it was rendered again.`, WATCH_AGAIN);
  const fails = qc.checks.filter((c) => c.status === 'fail');
  const given = new Map(accept.checks.map((c) => [c.id.trim(), c.finding]));
  const unseen = fails.filter((c) => isFailingTaste(c) && !given.has(c.id));
  if (unseen.length) throw conflict(`${STALE_ACCEPT}: ${unseen.map((c) => `"${c.label ?? c.id}"`).join(', ')} failed after you ticked.`, WATCH_AGAIN);
  const gone = [...given.keys()].filter((id) => !fails.some((c) => c.id === id));
  if (gone.length) throw conflict(`${STALE_ACCEPT}: ${gone.join(', ')} no longer failed.`, WATCH_AGAIN);
  const labelOf = new Map(fails.map((c) => [c.id, c.label ?? c.id]));
  const reason = writtenReason('Owner watched this version and accepted: ', [...given.keys()].map((id) => labelOf.get(id)), whenText(at, timeZone));
  return [...given].map(([id, finding]) => ({ id, reason, finding, accepted: true }));
}

/**
 * The ids of failing checks that no override covers, plus UNEXPLAINED_FAIL for a report failed with no failing check.
 * An override covers a fail only when it was given for this very finding (even one read back from a stored approval,
 * whatever wrote it) and its kind fits the check's class: a tick or a reason for a taste check, a screen confirmation for
 * the owner_review check. A hard check is never covered.
 */
export function blockingFails(qc, overrides) {
  const given = (overrides ?? []).filter((o) => typeof o?.id === 'string' && typeof o.finding === 'string');
  const byTaste = new Set(given.filter((o) => o.confirmed !== true).map((o) => `${o.id}:${o.finding}`));
  const byReview = new Set(given.filter((o) => o.confirmed === true).map((o) => `${o.id}:${o.finding}`));
  const covered = (c) => {
    const key = `${c.id}:${findingOf(c)}`;
    return isTasteCheck(c) ? byTaste.has(key) : isOwnerReviewCheck(c) ? byReview.has(key) : false;
  };
  const fails = qc.checks.filter((c) => c.status === 'fail' && !covered(c)).map((c) => c.id);
  return unexplained(qc) ? [...fails, UNEXPLAINED_FAIL] : fails;
}

/**
 * Full readiness check used by every gate (export, publisher, reviewRequired flag).
 * Returns `{ ok, blocking, unacknowledged }`.
 *   ok             — true when nothing blocks (all fails overridden, all warn/manual acknowledged)
 *   blocking       — ids of fail checks not covered by an override (and UNEXPLAINED_FAIL)
 *   unacknowledged — ids of warn/manual checks not in acknowledged
 */
export function qcCleared(qc, { acknowledged = [], overrides = [] } = {}) {
  if (!qc) return { ok: false, blocking: [], unacknowledged: [] };
  const ack = new Set(acknowledged);
  const blocking = blockingFails(qc, overrides);
  const unacknowledged = qc.checks
    .filter((c) => (c.status === 'warn' || c.status === 'manual') && !ack.has(c.id))
    .map((c) => c.id);
  return { ok: blocking.length === 0 && unacknowledged.length === 0, blocking, unacknowledged };
}
