// What an approval of the picture plan covers. The approval belongs to the plan he saw: each scene's id, words, place,
// full-screen choice and picture. A later change to any of them (or to the script's words) means the approval no longer
// counts. An approval saved before the hash existed has none and stays valid (nothing can tell what it covered).
import { conflict } from '../core/errors.js';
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

/** True when he approved the plan and it is still the plan he approved. */
export function planApproved(pkg) {
  const sb = pkg?.storyboard;
  return Boolean(sb?.approvedAt) && (!sb.approvedHash || sb.approvedHash === planHash(pkg));
}

/** An AI-voice video (made from a voice the app makes) is not rendered until its plan is approved. */
export const planHeld = (pkg) => Boolean(pkg?.fullAi) && !planApproved(pkg);

/**
 * `after` is `before` with something its approval started (an AI clip that came back): the same approval covers it, so
 * the hash is taken again. Nothing changes when `before` was not approved by hash.
 */
export function restampApproval(before, after) {
  return planApproved(before) && before.storyboard.approvedHash
    ? { ...after, storyboard: { ...after.storyboard, approvedHash: planHash(after) } }
    : after;
}

/** The words the Make screen uses when it shows an older version (looks/mix-service.js OUTDATED; a test keeps them equal). */
export const PLAN_OUTDATED = 'This page shows an older version of the script. Reload.';

/** A change or an approval made from a screen: `versionId` is the version it showed (the older screen sends none and is not asked). */
export function assertPlanSeen(version, versionId) {
  if (versionId === undefined || versionId === null) return;
  if (typeof versionId !== 'string' || versionId !== version.id) throw conflict(PLAN_OUTDATED, 'Reload the page to see the latest version.');
}
