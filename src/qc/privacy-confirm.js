// privacy.media, the owner_review check (src/qc/check-classes.js): screens in the video that nobody has checked for private
// details yet. It is never covered by the one tick. He clears it with its OWN explicit confirmation on the video page, one
// box per flagged screen: "I looked at the flagged moments and nothing private is shown". The page shows the evidence (where
// each screen plays in the video, what the app's scan found); the confirmation travels with his approval and is checked on
// the same validation path as the tick (src/qc/override.js validateOverrides), bound to the render and to the finding.
import { parseJson } from '../core/util.js';
import { conflict, invalid } from '../core/errors.js';
import { findingOf, whenText, writtenReason } from './override.js';
import { lookedAt } from './looked.js';

export const PRIVACY_CHECK = 'privacy.media';
export const STALE_PRIVACY = 'This version changed after you checked the screens';
const LOOK_AGAIN = 'Look at the flagged screens again, then confirm again.';
const SCREEN_KINDS = Object.freeze({ screenshot: 'screenshot', screen_recording: 'screen recording', page_still: 'captured web page' });
const MAX_SCREENS = 50;
const BY_EYE = 'Not scanned by the app: look for names, emails, tokens, tabs and notifications by eye.';
const round2 = (n) => Math.round(Number(n) * 100) / 100;

/** What the app's screen scan found on one recording, in plain words (timings.screen entry), or the by-eye sentence. */
function scanWords(scan) {
  if (!scan || ['not_scanned', 'failed', 'no_ocr'].includes(scan.status)) return BY_EYE;
  const blurred = Number(scan.blurred) || 0;
  const kept = Number(scan.kept) || 0;
  const kinds = Object.keys(scan.kinds ?? {}).filter((k) => /^[a-z_ ]{1,30}$/i.test(k)).join(', ');
  const found = blurred ? `${blurred} private detail${blurred === 1 ? ' was' : 's were'} found and blurred${kinds ? ` (${kinds})` : ''}` : 'No private detail was found';
  return `${found}; ${kept} ${kept === 1 ? 'was' : 'were'} kept as not private. Check the moments anyway: a scan misses things.`;
}

const sceneAsset = (s) => (s?.visual?.type === 'media' ? s.visual.assetId : s?.broll?.assetId) ?? null;

/**
 * The screens of this render that nobody has checked (the same list privacy.media names, read with today's ticks):
 * [{ key, assetId, name, kind, moments: [{ start, end }], scan, path }]. key = the asset id (the name for an old row).
 */
export function privacyGroups(db, render, pkg) {
  const assets = parseJson(render?.assets_json, []);
  const timings = parseJson(render?.timings_json, {}) ?? {};
  const scenes = Array.isArray(timings.scenes) ? timings.scenes : [];
  const scans = Array.isArray(timings.screen) ? timings.screen : [];
  const overWords = (Array.isArray(timings.overWords?.drawn) ? timings.overWords.drawn : []).map((d) => ({ assetId: d.assetId, start: d.at, end: d.at + d.seconds })); // his files over his words
  const out = [];
  const seen = new Set();
  for (const a of Array.isArray(assets) ? assets : []) {
    if (!Object.hasOwn(SCREEN_KINDS, a?.kind)) continue;
    const row = a.assetId ? db.get('SELECT privacy_checked, sha256, path FROM assets WHERE id = ?', a.assetId) : null;
    if (row ? lookedAt(db, row) : a.privacy_checked) continue;
    const key = String(a.assetId ?? a.name ?? '');
    if (seen.has(key)) continue;
    seen.add(key);
    // A flagged screen with no asset id and no name cannot be shown here, so it can never be confirmed (confirmPrivacy refuses).
    if (!key) { out.push({ key: '', assetId: null, name: '', kind: SCREEN_KINDS[a.kind], moments: [], scan: BY_EYE, path: null, unusable: true }); continue; }
    const sceneIds = new Set((pkg?.scenes ?? []).filter((s) => a.assetId && sceneAsset(s) === a.assetId).map((s) => s.id));
    const moments = [...scenes.filter((t) => sceneIds.has(t.sceneId)), ...overWords.filter((d) => d.assetId === a.assetId)].filter((t) => Number.isFinite(t.start) && Number.isFinite(t.end)).map((t) => ({ start: round2(t.start), end: round2(t.end) }));
    out.push({ key, assetId: a.assetId ?? null, name: String(a.name ?? key), kind: SCREEN_KINDS[a.kind], moments, scan: a.kind === 'screen_recording' ? scanWords(scans.find((s) => s?.assetId === a.assetId)) : BY_EYE, path: row?.path ?? null });
  }
  return out;
}

const KEYS = new Set(['renderId', 'finding', 'groups']);

/**
 * His screen confirmation: privacy = { renderId, finding, groups: [screen keys] }, exactly as the page showed them, every
 * flagged screen ticked. Returns the entries for validateOverrides: [{ id: 'privacy.media', reason, finding, confirmed: true }]
 * (null/undefined/false: none). groups = privacyGroups() of this render now.
 * 422 for a malformed body (any other key, such as another check's id, is refused) or a flagged screen left out;
 * 409 (STALE_PRIVACY) for another render, a privacy.media finding that changed, a screen that is not flagged now, or no
 * privacy.media fail at all; 409 (plain words) when a flagged screen has no usable key: it cannot be shown, so not confirmed.
 */
export function confirmPrivacy(qc, privacy, { groups = [], at = new Date(), timeZone = 'UTC' } = {}) {
  if (privacy === undefined || privacy === null || privacy === false) return [];
  const plain = privacy && typeof privacy === 'object' && !Array.isArray(privacy) && Object.keys(privacy).every((k) => KEYS.has(k));
  if (!plain || typeof privacy.renderId !== 'string' || typeof privacy.finding !== 'string' || !Array.isArray(privacy.groups)) {
    throw invalid('The screen confirmation needs the render, the finding and the screens it covers, and nothing else');
  }
  if (!privacy.groups.length || privacy.groups.length > MAX_SCREENS || privacy.groups.some((g) => typeof g !== 'string')) throw invalid('The screen confirmation lists each screen it covers, as text');
  if (new Set(privacy.groups).size !== privacy.groups.length) throw invalid('Each screen is confirmed once');
  if (privacy.renderId !== qc.render_id) throw conflict(`${STALE_PRIVACY}: it was rendered again.`, LOOK_AGAIN);
  const check = qc.checks.find((c) => c.id === PRIVACY_CHECK && c.status === 'fail');
  if (!check) throw conflict(`${STALE_PRIVACY}: no screen is waiting for your look now.`, LOOK_AGAIN);
  const finding = findingOf(check);
  if (privacy.finding !== finding) throw conflict(`${STALE_PRIVACY}: the list of screens changed.`, LOOK_AGAIN);
  if (groups.some((g) => g.unusable)) throw conflict('A flagged screen has no name or file here, so it cannot be shown and cannot be confirmed.', 'Open the video in Studio and check that screen there, or remove it.');
  const flagged = new Map(groups.map((g) => [g.key, g]));
  const unknown = privacy.groups.filter((k) => !flagged.has(k));
  if (unknown.length || !flagged.size) throw conflict(`${STALE_PRIVACY}: a screen you confirmed is not flagged now.`, LOOK_AGAIN);
  const left = [...flagged.keys()].filter((k) => !privacy.groups.includes(k));
  if (left.length) throw invalid(`Confirm every flagged screen first: ${left.map((k) => flagged.get(k).name).join(', ')}`);
  const reason = writtenReason('Owner looked at the flagged moments and nothing private is shown: ', [...flagged.values()].map((g) => g.name), whenText(at, timeZone), 'screens');
  return [{ id: PRIVACY_CHECK, reason, finding, confirmed: true }];
}
