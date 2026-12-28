// App v5 W3.2 S7: Approve inside the new app, the pure part. Pure and immutable: no DOM, no network.
// Input: GET /api/content/:id and his ticks. The body is the old app's (approvePayload, with the one "I watched this
// version" tick and the screen boxes of qc-accept.model.js), with one change: a check only he can judge (check-ids.js) is
// never acknowledged without his own tick, even when it arrives as a warning. Ticks live in memory only (approve.slot.js).
import { approvePayload, manualKey, qcView } from '../../../v2/features/videos/approve.model.js';
import { acceptModel, acceptPayload, privacyPayload, screensKey, tickKey, PRIVACY_CHECK } from '../../../v2/features/videos/qc-accept.model.js';
import { ownPath } from '../../core/own-path.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { CREATOR_CHECK_IDS } from '../review/check-ids.js';
import { playsOf } from '../review/jump.model.js';
import { nameOf } from '../review/review.model.js';
import { reasonText } from '../../strings/check-reasons.js';

const A = STRINGS.approve;
const freeze = Object.freeze;
const count = (n, forms) => fmt(n === 1 ? forms.one : forms.many, { n });
const isCreator = (id) => CREATOR_CHECK_IDS.includes(id);

/** His ticks: key = what they were given for (manualKey), seen = the latest approval then, boxes, the one tick, the screens. */
export const EMPTY_TICKS = freeze({ key: '', seen: '', boxes: freeze([]), accept: '', screens: freeze({ key: '', groups: freeze([]) }) });

/** The newest approval row (approved or not, revoked or not) as one stamp: a hold or a new approval changes it. */
function latestApproval(d) {
  const rows = Array.isArray(d?.approvals) ? d.approvals : [];
  const newest = rows.reduce((best, a) => (!best || String(a.created_at ?? '') > String(best.created_at ?? '') ? a : best), null);
  return newest ? `${newest.id}|${newest.revoked_at ?? ''}` : '';
}

/** The ticks still valid for this detail, else empty ones stamped for it. Not in review, or a change of file, checks or approval: empty. */
export function freshTicks(d, ticks = EMPTY_TICKS) {
  const key = manualKey(d);
  const seen = latestApproval(d);
  const valid = d?.item?.state === 'review_required' && key !== '' && ticks?.key === key && ticks?.seen === seen;
  return valid ? ticks : freeze({ ...EMPTY_TICKS, key, seen });
}

/** The checks that get a box: those for him to check, and a check only he can judge that arrives as a warning. */
function boxChecks(q) {
  return q ? [...q.manual, ...q.warns.filter((c) => isCreator(c.id))] : [];
}

const without = (list, x) => list.filter((y) => y !== x);

/** Ticks with one box on or off; a box the page does not show cannot be ticked. */
export function tickBox(d, ticks, id, on) {
  const t = freshTicks(d, ticks);
  if (!boxChecks(qcView(d)).some((c) => c.id === id)) return t;
  return freeze({ ...t, boxes: freeze(on ? [...without(t.boxes, id), id] : without(t.boxes, id)) });
}

/** Ticks with the one "I watched this version" tick on or off, kept as what it was given for (tickKey). */
export function tickAccept(d, ticks, on) {
  const t = freshTicks(d, ticks);
  return freeze({ ...t, accept: on ? tickKey(d) : '' });
}

/** Ticks with one flagged screen's box on or off, kept for what the screens were (screensKey). */
export function tickScreen(d, ticks, screen, on) {
  const t = freshTicks(d, ticks);
  const now = screensKey(d);
  const kept = t.screens.key === now ? without(t.screens.groups, screen) : [];
  return freeze({ ...t, screens: freeze({ key: now, groups: freeze(on ? [...kept, screen] : kept) }) });
}

/** Why Approve is grey, in the order he can act on it, or '' when it is ready. */
function reasonOf({ q, blocked, fix, screens, broken, needTaste, left }) {
  if (!q) return A.reasons.noChecks;
  if (blocked) return A.reasons.unexplained;
  if (fix > 0) return count(fix, A.reasons.fix);
  if (broken) return A.reasons.screenBroken;
  if (screens > 0) return count(screens, A.reasons.screens);
  if (needTaste) return A.reasons.taste;
  if (left > 0) return count(left, A.reasons.boxes);
  return '';
}

/**
 * The body for POST /api/content/:id/approve: the old app's, with a creator check acknowledged only when he ticked it.
 * approveModel gives it only once Approve is on; tests read it directly to prove what an early body would hold.
 */
export function bodyOf(d, t) {
  const base = approvePayload(d, t.accept, t.screens, new Set(t.boxes));
  return freeze({ ...base, acknowledged: freeze(base.acknowledged.filter((id) => !isCreator(id) || t.boxes.includes(id))) });
}

/**
 * The optional "Minutes this video took you": { ok, minutes }. Empty is fine and sends nothing. The app keeps whole minutes up
 * to 600 and would quietly cut a bigger number, so only 1 to 600 is taken.
 */
export function minutesOf(text) {
  const t = String(text ?? '').trim();
  if (t === '') return freeze({ ok: true, minutes: null });
  const n = /^\d+$/.test(t) ? Number(t) : 0;
  return n >= 1 && n <= 600 ? freeze({ ok: true, minutes: n }) : freeze({ ok: false, minutes: null });
}

/** One flagged screen: its moments to play from ({ t, label }), and its picture only for a still under /files/ (else ''). */
const screenOf = (g) => freeze({
  key: g.key, name: g.name, times: g.chips.map((c) => c.label).join(', '), checked: g.checked,
  moments: freeze(g.chips.map((c) => freeze({ t: c.t, label: c.label }))),
  picture: ownPath(g.url, ['/files/']) ?? '',
});

/**
 * The Approve box, or null when the video is not in review.
 * { boxes: [{ id, name, why, checked, plays }], screens: [{ key, name, times, checked, moments, picture }], taste: { count, ticked } | null,
 *   versionNo, waits, reason, enabled, clean, body }. body is null until every condition is met. clean = the checks ran and none warns or stops.
 */
export function approveModel(d, ticks) {
  if (d?.item?.state !== 'review_required') return null;
  const t = freshTicks(d, ticks);
  const q = d.qc && d.render && d.qc.render_id === d.render.id ? qcView(d) : null;
  const a = q ? acceptModel(d, { tickedKey: t.accept, screens: t.screens }) : null;
  const groups = a?.privacy?.groups ?? [];
  const usable = groups.filter((g) => g.key !== '' && !g.unusable);
  // privacy.media with its evidence waits for his screen boxes (shown until approve, ticked or not), not for a fix.
  const hasScreens = Boolean(q) && q.mustFix.some((c) => c.id === PRIVACY_CHECK) && groups.length > 0;
  const screensDone = hasScreens && Boolean(privacyPayload(d, t.screens));
  const fix = q ? q.mustFix.filter((c) => !(c.id === PRIVACY_CHECK && hasScreens)).length : 0;
  const boxes = boxChecks(q).map((c) => freeze({ id: c.id, name: nameOf(c), why: reasonText(c), checked: t.boxes.includes(c.id), plays: playsOf(d, c) }));
  // The server also refuses a report that failed without naming a check (src/qc/override.js UNEXPLAINED_FAIL), and any
  // hard check it lists that is not a failing check here: no tick can clear those.
  const named = new Set(q ? q.mustFix.map((c) => c.id) : []);
  const blocked = Boolean(q) && ((q.result === 'fail' && q.fails.length === 0) || (d.qcAccept?.hard ?? []).some((h) => !named.has(h.id)));
  const reason = reasonOf({
    q, blocked, fix, broken: hasScreens && usable.length < groups.length,
    screens: hasScreens && !screensDone ? usable.filter((g) => !g.checked).length : 0,
    needTaste: q ? q.overridable.length > 0 && !acceptPayload(d, t.accept, t.screens) : false,
    left: boxes.filter((b) => !b.checked).length,
  });
  return freeze({
    boxes: freeze(boxes),
    screens: freeze(hasScreens ? usable.map(screenOf) : []),
    // Offered while the screens still wait too: the tick only counts (acceptPayload) once nothing else blocks.
    taste: a?.taste.length ? freeze({ count: a.taste.length, ticked: t.accept !== '' && t.accept === tickKey(d) }) : null,
    versionNo: Number.isInteger(d.version?.version_no) ? d.version.version_no : null,
    waits: Boolean(d.editWaits), // a change of his in Edit is not in this video: he is asked before the OK is sent
    soundWaits: Boolean(d.editWaits?.sound), // it was made on "Captions and sound", not in Edit
    reason,
    enabled: reason === '',
    clean: Boolean(q) && !blocked && q.fails.length === 0 && q.warns.length === 0,
    body: reason === '' ? bodyOf(d, t) : null,
  });
}
