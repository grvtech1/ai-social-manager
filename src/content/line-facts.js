// Which facts the files on the lines of a package bring. A clip played behind a line (scene.broll) and his file shown as
// the line itself (scene.visual of type 'media') count alike, by what the file IS in the assets table and by the label he
// chose for it, never by the flags a browser sent. The Pexels credit is read the same way (media/stock.js).
import { canonicalJson } from '../core/util.js';
import { stockCredit } from '../media/stock.js';
import { withDisclosures } from './presenter.js';
import { withDelivery } from './delivery.js';
import { validatePackage } from './package-schema.js';

const AI_KINDS = new Set(['ai_video', 'generated_image']);
const AI_ORIGINS = new Set(['generated', 'google-cloud']);
const AI_LABEL = 'AI-generated illustration';

/** His files shown as lines: { video, ai, namedAi }. A file that is not in the table has only its label. */
const shownFiles = (db, pkg) => pkg.scenes.filter((s) => s.visual?.type === 'media').map((s) => {
  const file = db.get('SELECT kind, origin FROM assets WHERE id = ?', s.visual.assetId);
  const namedAi = s.visual.label === AI_LABEL;
  return {
    namedAi,
    video: Boolean(file) && (file.kind === 'screen_recording' || file.kind.endsWith('_video')),
    ai: namedAi || Boolean(file) && (AI_KINDS.has(file.kind) || AI_ORIGINS.has(file.origin)),
  };
});

/** True when any line plays an AI-made video (they are always disclosed). */
export const usesAiClips = (db, pkg) => pkg.scenes.some((s) => s.broll?.kind === 'ai' && s.broll.assetId)
  || shownFiles(db, pkg).some((f) => f.ai && f.video);

/** The facts to switch ON for the files the lines show now; a fact nothing brings is left as it was. */
export function lineFacts(db, pkg) {
  const credit = stockCredit(db, pkg);
  return {
    ...(usesAiClips(db, pkg) ? { syntheticVideo: true } : {}),
    ...(shownFiles(db, pkg).some((f) => f.namedAi || f.ai && !f.video) ? { aiGeneratedVisuals: true } : {}),
    ...(credit ? { stockFootage: credit } : {}),
  };
}

const told = (pkg, facts) => (Object.keys(facts).length ? withDisclosures(pkg, facts) : pkg);

/** His saved package with those facts. A malformed one goes on as it is: addVersion refuses it with its own words. */
export function withLineFacts(db, pkg) {
  const whole = Array.isArray(pkg?.scenes) && pkg.scenes.every((s) => s && typeof s === 'object');
  return whole && validatePackage(withDelivery(pkg)).ok ? told(pkg, lineFacts(db, pkg)) : pkg;
}

const lineFiles = (pkg) => canonicalJson(pkg.scenes.map((s) => [s.broll?.assetId ?? null, s.visual?.type === 'media' ? s.visual.assetId : null]));

/**
 * `after` an edit of `before`. When other files are on the lines, the facts follow them: the credit names who is on the
 * lines now, and goes when the files that brought it have left.
 */
export function withChangedFiles(db, before, after) {
  if (lineFiles(before) === lineFiles(after)) return after;
  const gone = stockCredit(db, before) && !stockCredit(db, after);
  return told(after, { ...lineFacts(db, after), ...(gone ? { stockFootage: null } : {}) });
}
