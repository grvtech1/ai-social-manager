// Which facts the files in the picture of a package bring. A clip played behind a line (scene.broll), his file shown as
// the line itself (scene.visual of type 'media') and his file over his words (an insert) count alike, by what the file IS
// in the assets table and by the label he chose for it, never by the flags a browser sent. The Pexels credit is read the
// same way (media/stock.js).
import { canonicalJson, parseJson, truncate } from '../core/util.js';
import { stockCredit } from '../media/stock.js';
import { overAssetIds } from './edit-inserts.js';
import { labelsByHand, withDisclosures } from './presenter.js';
import { withDelivery } from './delivery.js';
import { MAX_FILE_CREDIT, validatePackage } from './package-schema.js';

const AI_KINDS = new Set(['ai_video', 'generated_image']);
const AI_ORIGINS = new Set(['generated', 'google-cloud']);
const AI_LABEL = 'AI-generated illustration';
const AI_MARK = 'AI-generated';
const MAX_SITE = 34; // characters of a site's name on the picture

/** True for a file made by AI, as the assets table knows it. */
export const isAiFile = (file) => Boolean(file) && (AI_KINDS.has(file.kind) || AI_ORIGINS.has(file.origin));

const siteOf = (url) => (URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, '') : '');
/** Who a captured page is from: { name, site }, out of what was written down with it ("Publisher — address", page-capture.js); null when that is not there. */
function pageFrom(file) {
  const [, name, address] = /^(.*) — (https?:\/\/\S+)$/.exec(file?.attribution ?? '') ?? [];
  const site = address ? siteOf(address) : '';
  return site ? { name, site } : null;
}
/** The words that stand on the picture of a file over his words: that AI made it, or the site of a web page; else null. */
export const labelOf = (file) => (isAiFile(file) ? AI_MARK : file?.kind === 'page_still' ? truncate(pageFrom(file)?.site, MAX_SITE) || null : null);

/** { video, ai, namedAi } of each file. One that is not in the table has only its label. */
const lookedAt = (db, files) => files.map(({ id, label = null }) => {
  const file = db.get('SELECT kind, origin FROM assets WHERE id = ?', id);
  const namedAi = label === AI_LABEL;
  return {
    namedAi,
    video: Boolean(file) && (file.kind === 'screen_recording' || file.kind.endsWith('_video')),
    ai: namedAi || isAiFile(file),
  };
});
const onLines = (pkg) => pkg.scenes.filter((s) => s.visual?.type === 'media').map((s) => ({ id: s.visual.assetId, label: s.visual.label }));
const overWords = (pkg) => overAssetIds(pkg).map((id) => ({ id }));

const aiVideo = (files) => files.some((f) => f.ai && f.video);
const aiPicture = (files) => files.some((f) => f.namedAi || f.ai && !f.video);
const aiFacts = (video, picture) => ({ ...(video ? { syntheticVideo: true } : {}), ...(picture ? { aiGeneratedVisuals: true } : {}) });

/** True when any line plays an AI-made video, or one stands over his words (they are always disclosed). */
export const usesAiClips = (db, pkg) => pkg.scenes.some((s) => s.broll?.kind === 'ai' && s.broll.assetId)
  || aiVideo(lookedAt(db, [...onLines(pkg), ...overWords(pkg)]));

/** Without an address in < > and without those signs: a platform refuses a text that holds them. */
const plain = (text) => String(text ?? '').replace(/<[^<>]*>/g, ' ').replace(/[<>]/g, ' ').replace(/\s+/g, ' ').trim();
/** Page: its publisher and its site, unless the script already names that site as a source. */
function pageCredit(file, sources) {
  const from = pageFrom(file);
  if (!from || sources.some((s) => siteOf(s.url) === from.site)) return '';
  const name = plain(from.name);
  return name && name !== from.site ? `${name} (${from.site})` : from.site;
}
/** The credit of the files that ask for one and are not from Pexels: "A. Maker (CC BY 4.0); B. Maker", or null. */
function fileCredit(db, pkg) {
  const names = [...onLines(pkg), ...overWords(pkg)].flatMap(({ id }) => {
    const file = db.get("SELECT kind, origin, attribution, license, usage_rights FROM assets WHERE id = ? AND (kind = 'page_still' OR origin IN ('user_upload', 'wikimedia') AND usage_rights IN ('cc', 'licensed'))", id);
    if (file?.kind === 'page_still') return [pageCredit(file, pkg.sources ?? [])].filter(Boolean);
    const commons = file?.origin === 'wikimedia'; // its credit is a whole line that names the licence (imageposts/photos.js creditLine)
    const name = plain(file?.attribution).replace(commons ? /^Photo: / : '', '');
    const license = !commons && file?.usage_rights === 'cc' ? plain(file.license) : '';
    return name ? [license ? `${name} (${license})` : name] : [];
  });
  return names.length ? truncate([...new Set(names)].join('; '), MAX_FILE_CREDIT) : null;
}

/** The facts to switch ON for the files the lines show now; a fact nothing brings is left as it was. */
export function lineFacts(db, pkg) {
  const stock = stockCredit(db, pkg);
  const credit = fileCredit(db, pkg);
  return {
    ...aiFacts(usesAiClips(db, pkg), aiPicture(lookedAt(db, [...onLines(pkg), ...overWords(pkg)]))),
    ...(stock ? { stockFootage: stock } : {}),
    ...(credit ? { fileCredit: credit } : {}),
  };
}

const told = (pkg, facts) => (Object.keys(facts).length ? withDisclosures(pkg, facts) : pkg);

/** His saved package with those facts. A malformed one goes on as it is: addVersion refuses it with its own words. */
export function withLineFacts(db, pkg) {
  const whole = Array.isArray(pkg?.scenes) && pkg.scenes.every((s) => s && typeof s === 'object');
  return whole && validatePackage(withDelivery(pkg)).ok ? told(pkg, lineFacts(db, pkg)) : pkg;
}

const lineFiles = (pkg) => canonicalJson([pkg.scenes.map((s) => [s.broll?.assetId ?? null, s.visual?.type === 'media' ? s.visual.assetId : null]), overAssetIds(pkg).sort()]);

/** The AI facts the files over his words bring, by themselves. */
const overFacts = (db, pkg) => { const files = lookedAt(db, overWords(pkg)); return aiFacts(aiVideo(files), aiPicture(files)); };

/** The last saved version of this video whose files over his words did not bring any of these facts, or null. */
function versionBefore(db, contentId, facts) {
  for (const { package_json: json } of db.all('SELECT package_json FROM content_versions WHERE content_id = ? ORDER BY version_no DESC', contentId)) {
    const pkg = parseJson(json, null);
    const brought = pkg ? overFacts(db, pkg) : {};
    if (pkg && !facts.some((fact) => brought[fact])) return pkg;
  }
  return null;
}

/** The labels he had put on by hand in `was` are on again: a file that came and went leaves them as they were. */
function withLabelsOf(pkg, was) {
  const hand = labelsByHand(was);
  const { youtube, instagram } = pkg.platforms;
  return {
    ...pkg,
    platforms: {
      ...pkg.platforms,
      youtube: { ...youtube, containsSyntheticMedia: youtube.containsSyntheticMedia || hand.youtube },
      instagram: { ...instagram, isAiGenerated: instagram.isAiGenerated || hand.instagram },
    },
  };
}

/**
 * `after` an edit of `before`, a version of the video `contentId`. When other files are in the picture, the facts follow
 * them: a credit names who is there now, and goes when the files that brought it have left. An AI fact that a file over
 * his words brought goes with that file, back to what it was before it came; one from a line is left as it was.
 */
export function withChangedFiles(db, before, after, contentId) {
  if (lineFiles(before) === lineFiles(after)) return after;
  const now = lineFacts(db, after);
  const left = Object.keys(overFacts(db, before)).filter((fact) => !now[fact]);
  const was = left.length ? versionBefore(db, contentId, left) : null;
  const next = told(after, {
    ...now,
    ...(!now.stockFootage && stockCredit(db, before) ? { stockFootage: null } : {}),
    ...(!now.fileCredit && fileCredit(db, before) ? { fileCredit: null } : {}),
    ...Object.fromEntries(left.map((fact) => [fact, Boolean(was?.disclosures?.[fact])])),
  });
  return was ? withLabelsOf(next, was) : next;
}
