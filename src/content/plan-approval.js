// What an approval of the picture plan covers. The approval belongs to the plan he saw: each scene's id, words, place,
// full-screen choice and picture. A later change to any of them (or to the script's words) means the approval no longer
// counts. An approval saved before the hash existed has none and stays valid (nothing can tell what it covered).
import { AppError } from '../core/errors.js';
import { canonicalJson, sha256 } from '../core/util.js';

/** What an AI-voice video waits for while its plan is not approved (read after "waiting for" and "once ... is there"). */
export const PLAN_WAIT = 'your OK on the picture plan';

// Everything of a scene that is said or drawn: the words, the role (a hook opens with his face), the card's own words and
// numbers (visual), the pop-ups (beats), the sources shown (claimIds), where it plays (layout, shot) and its picture (broll).
/** What approving waits for while a clip run (preview or real) is still going (approval-step.js; the answers say "waiting for ..."). */
export const CLIPS_WAIT = 'the AI clips to come back';

const sceneOf = (s) => ({
  id: s.id, role: s.role ?? null, narration: s.narration ?? '', visual: s.visual ?? null, beats: s.beats ?? null,
  claimIds: s.claimIds ?? [], layout: s.layout ?? null, shot: s.shot ?? null, broll: s.broll ?? null,
});

export const planHash = (pkg) => sha256(canonicalJson((pkg.scenes ?? []).map(sceneOf)));

const sceneHash = (scene) => sha256(canonicalJson(sceneOf(scene)));

/** What an approval remembers of each scene, in order, so that a later change can be named. */
export const sceneMarks = (pkg) => (pkg.scenes ?? []).map((s) => ({ id: s.id, hash: sceneHash(s) }));

/** What is no longer as he approved it: { scenes: [numbers], removed: how many, moved }, or null (nothing changed, or not remembered). */
export function changedSince(pkg) {
  const marks = pkg?.storyboard?.approvedScenes;
  if (!marks || planApproved(pkg)) return null;
  const was = new Map(marks.map((m) => [m.id, m.hash]));
  const now = pkg.scenes ?? [];
  const ids = new Set(now.map((s) => s.id));
  const stayed = (list) => list.filter((x) => ids.has(x.id) && was.has(x.id)).map((x) => x.id).join();
  return {
    scenes: now.flatMap((s, i) => (was.get(s.id) === sceneHash(s) ? [] : [i + 1])),
    removed: marks.filter((m) => !ids.has(m.id)).length,
    moved: stayed(now) !== stayed(marks),
  };
}

/** True when he approved the plan and it is still the plan he approved. */
export function planApproved(pkg) {
  const sb = pkg?.storyboard;
  return Boolean(sb?.approvedAt) && !sb.over && (!sb.approvedHash || sb.approvedHash === planHash(pkg));
}

/**
 * `after` is the version about to be saved after `before`. An approval that no longer matches its plan is over for good
 * (`over`): a later edit back to the same plan does not bring it back, so only his press on Approve starts work again.
 * AI-voice videos only; an approval from before the hash existed covers the plan of the version that carried it.
 */
export function settleApproval(before, after) {
  const sb = after?.storyboard;
  if (!after?.fullAi || !sb?.approvedAt || sb.over) return after;
  const same = before?.storyboard?.approvedAt === sb.approvedAt;
  const covered = sb.approvedHash ?? (same ? planHash(before) : null);
  const over = (same && before.storyboard.over) || (covered !== null && covered !== planHash(after));
  return over ? { ...after, storyboard: { ...sb, over: true } } : after;
}

/** An AI-voice video (made from a voice the app makes) is not rendered until its plan is approved. */
export const planHeld = (pkg) => Boolean(pkg?.fullAi) && !planApproved(pkg);

/**
 * `after` is `before` with something its approval started (an AI clip that came back): the same approval covers it, so
 * the hash is taken again. Nothing changes when `before` was not approved by hash.
 */
export function restampApproval(before, after) {
  return planApproved(before) && (before.storyboard?.approvedHash || (before.fullAi && before.storyboard?.approvedAt))
    ? { ...after, storyboard: { ...after.storyboard, approvedHash: planHash(after), approvedScenes: sceneMarks(after) } }
    : after;
}

/** The words the Make screen uses when it shows an older version (looks/mix-service.js OUTDATED; a test keeps them equal). */
export const PLAN_OUTDATED = 'This page shows an older version of the script. Reload.';

/** A change or an approval made from a screen: `versionId` is the version it showed (the older screen sends none and is not asked). */
export function assertPlanSeen(version, versionId) {
  if (versionId === undefined || versionId === null) return;
  if (typeof versionId !== 'string' || versionId !== version.id) throw new AppError('plan_outdated', PLAN_OUTDATED, { status: 409, hint: 'Reload the page to see the latest version.' });
}
