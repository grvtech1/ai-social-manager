// Where the anchored captions meet the app: the joined clip of a version (its cut geometry and lines, kept in the clip's meta
// by the join), the saved words of its takes, and the three places that need a cue's real time: the editor's caption list,
// the render, and the save of a hand-made list. The rules themselves are pure (src/edit/caption-anchors.js, caption-follow.js).
import { canonicalJson, parseJson } from '../core/util.js';
import { savedTranscript } from '../media/transcript.js';
import { canPlace, projectCues } from '../edit/caption-anchors.js';
import { editorSource } from './editor-source.js';
import { anchorSaved, cuesOf, hasUnanchoredCues } from './caption-follow.js';

const LINES_ENGINE = 'lines';
const MIN_SECONDS = 0.05;

/** The clip a join left in an asset's meta ({ segments, speed, shifts, lines }), or null for a clip made before it kept them. */
export function captionClipOf(asset) {
  const joined = parseJson(asset?.meta_json, {})?.joinedFrom;
  if (joined?.engine !== LINES_ENGINE || !joined.shifts || typeof joined.shifts !== 'object') return null;
  const clip = { segments: joined.segments, speed: joined.speed ?? 1, shifts: joined.shifts, lines: joined.lines };
  return canPlace(clip) ? clip : null;
}

/** The clip a version plays: its own editor join, else the joined clip its presenter names. */
export function versionClipAsset(db, version) {
  const own = editorSource(db, version.content_id, version.id);
  if (own) return own;
  const id = version.package.presenter?.assetId;
  return id ? db.get('SELECT * FROM assets WHERE id = ?', id) ?? null : null;
}

/** The pieces of a package that decide where its lines land (the same test the editor uses to know a re-join is due). */
export const structureOf = (pkg) => canonicalJson([pkg.takePlan ?? null, pkg.scenes.map((s) => ({ id: s.id, narration: s.narration, layout: s.layout, shot: s.shot }))]);

/**
 * { clip, wordsByTake } for tying a hand-made caption to its words: the version's clip and the saved words of its takes.
 * null when the draft's structure is no longer the clip's (its times would be read off a picture that is not the draft's),
 * or the clip, or a take's words, are not there: the cue is then saved as sent, with no anchor.
 */
export function captionAnchoringFor(db, version, draftPackage) {
  if (structureOf(draftPackage) !== structureOf(version.package)) return null;
  const clip = captionClipOf(versionClipAsset(db, version));
  if (!clip) return null;
  const wordsByTake = {};
  for (const takeId of new Set(clip.segments.map((s) => s.takeId))) {
    const row = db.get("SELECT * FROM assets WHERE id = ? AND content_id = ? AND kind = 'take_video'", takeId, version.content_id);
    const words = row ? savedTranscript(row)?.words : null;
    if (!words) return null;
    wordsByTake[takeId] = words;
  }
  return { clip, wordsByTake };
}

/** A draft package whose old (anchor-less) captions are tied to their words where that can be told exactly; else the package itself. */
export function withAnchoredLegacyCues(db, version, draftPackage) {
  if (!hasUnanchoredCues(draftPackage)) return draftPackage;
  const anchoring = captionAnchoringFor(db, version, draftPackage);
  if (!anchoring) return draftPackage;
  const cues = anchorSaved(cuesOf(draftPackage), cuesOf(draftPackage), anchoring);
  return { ...draftPackage, editSettings: { ...draftPackage.editSettings, captions: { ...draftPackage.editSettings.captions, cues } } };
}

/** The result of the editor's caption list: projected cues, and the captions to check (empty lists are left out). */
export function projectedCaptionList(db, version, cues) {
  if (!cues.some((c) => c.anchor)) return { cues };
  const clip = captionClipOf(versionClipAsset(db, version));
  const { cues: placed, hidden, notPlaced } = projectCues(cues, clip);
  const needsReview = cues.filter((c) => c.anchor?.review).map((c) => ({ id: c.id, text: c.text, sceneId: c.anchor.sceneId }));
  return { cues: placed, ...(needsReview.length ? { needsReview } : {}), ...(hidden.length ? { hidden } : {}), ...(notPlaced.length ? { notPlaced } : {}) };
}

/**
 * The package a render draws captions from: the anchored custom captions put on the clip actually rendered (`asset`), held to
 * the video's length `total`. A package with no anchored caption is returned as it is. What cannot be placed is said in `log`.
 */
export function projectedCaptionPackage(pkg, asset, total, log = () => {}) {
  const cues = cuesOf(pkg);
  if (!cues.some((c) => c.anchor)) return pkg;
  const clip = captionClipOf(asset);
  const { cues: placed, hidden, notPlaced } = projectCues(cues, clip);
  for (const h of hidden) log(`caption left out: its words are not in the video any more ("${String(h.text).slice(0, 40)}")`, null, 'warn');
  if (notPlaced.length) log(`captions kept at their saved times: this clip has no cut geometry (${notPlaced.length})`, null, 'warn');
  for (const c of cues.filter((x) => x.anchor?.review)) log(`caption needs a check: "${String(c.text).slice(0, 40)}"`, null, 'warn');
  const fitted = placed.map((c) => (c.end > total ? { ...c, end: Math.round(total * 1000) / 1000 } : c)).filter((c) => c.end - c.start >= MIN_SECONDS);
  return { ...pkg, editSettings: { ...pkg.editSettings, captions: { ...pkg.editSettings.captions, cues: fitted } } };
}
