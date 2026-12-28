// Where the anchored captions meet the app: the joined clip of a version (its cut geometry and lines, kept in the clip's meta
// by the join), the saved words of its takes, and the places that need a cue's real time: the list a screen is given, the
// save of a hand-made list, Apply, and the render. The rules themselves are pure (src/edit/caption-anchors.js, caption-follow.js).
//
// ONE truth about a caption's time: the PROJECTED list (the times the video plays, in that order, each cue with its id).
// The times stored in an anchored cue are only a cache and never go to a screen; a save is read against the projected list.
import { canonicalJson, parseJson } from '../core/util.js';
import { invalid } from '../core/errors.js';
import { getSettings } from '../core/settings.js';
import { savedTranscript } from '../media/transcript.js';
import { canPlace, projectCues } from '../edit/caption-anchors.js';
import { editorSource, withHisTakes } from './editor-source.js';
import { currentVersion } from './store.js';
import { anchorSaved, cuesOf, hasUnanchoredCues, reviewSentence } from './caption-follow.js';
import { WHERE_VOICE_TIMING } from './caption-reset-hint.js';
import { placing } from '../media/his-place.js';
import { chooseLayout } from '../media/render.js';
import { captionFace } from './caption-face.js';
import { faceState } from './his-face.js';
import { captionLinesOf } from './caption-words.js';
import { heardWordsOf } from './heard-checks.js';
import { withoutEmptyPoints } from './empty-points.js';

const LINES_ENGINE = 'lines';
const MIN_SECONDS = 0.05;
/** Said instead of a time while the video is being made again, and when it has no clip the times can be read on. */
export const WAITING = 'The video is being rebuilt after your last edit, so the caption times are not known yet.';
export const REBUILD_FAILED = 'The last rebuild of the video did not finish, so the caption times are not known.';
export const NO_CLIP = 'This video\'s clip has no cut geometry, so the caption times cannot be worked out.';

/** The clip a join left in an asset's meta ({ segments, speed, shifts, lines }), or null for a clip made before it kept them. */
export function captionClipOf(asset) {
  const joined = parseJson(asset?.meta_json, {})?.joinedFrom;
  if (joined?.engine !== LINES_ENGINE || !joined.shifts || typeof joined.shifts !== 'object') return null;
  const clip = { segments: joined.segments, speed: joined.speed ?? 1, shifts: joined.shifts, lines: joined.lines };
  return canPlace(clip) ? clip : null;
}

/**
 * The clip a version plays: { asset } = its own editor join, else the joined clip its presenter names (null: none).
 * { waiting } = a rebuild of the video for this version is due or failed, and the older clip is NOT its picture.
 */
export function versionClip(db, version) {
  const own = editorSource(db, version.content_id, version.id);
  if (own) return { asset: own };
  const job = db.get("SELECT status FROM jobs WHERE type = 'takes.join' AND json_extract(payload_json, '$.editorVersionId') = ? ORDER BY rowid DESC LIMIT 1", version.id);
  if (job) return { waiting: ['queued', 'running', 'paused'].includes(job.status) ? WAITING : REBUILD_FAILED };
  const id = version.package.presenter?.assetId;
  return { asset: id ? db.get('SELECT * FROM assets WHERE id = ?', id) ?? null : null };
}

/** The pieces of a package that decide where its lines land (the same test the editor uses to know a re-join is due). */
export const structureOf = (pkg) => canonicalJson([pkg.takePlan ?? null, pkg.scenes.map((s) => ({ id: s.id, narration: s.narration, layout: s.layout, shot: s.shot }))]);

/**
 * { clip, wordsByTake } for tying a hand-made caption to its words: the version's clip and the saved words of its takes.
 * null when the draft's structure is no longer the clip's (its times would be read off a picture that is not the draft's),
 * a rebuild is still due, or the clip, or a take's words, are not there.
 */
export function captionAnchoringFor(db, version, draftPackage) {
  if (structureOf(draftPackage) !== structureOf(version.package)) return null;
  const { asset, waiting } = versionClip(db, version);
  const clip = waiting ? null : captionClipOf(asset);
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

/**
 * What a captions.set reads its list against: with no anchored caption in the draft, the anchoring above (or none). With some:
 * the projected list (`shown`: what the screen was given), and { clip, wordsByTake } when a caption he moved can be tied now;
 * `changed` when the draft's structure is not the clip's yet (a caption can only keep its words then, not move), `waiting`
 * (a sentence) when no time is known at all.
 */
export function captionSaveContext(db, version, draftPackage) {
  const ready = captionAnchoringFor(db, version, draftPackage);
  const previous = cuesOf(draftPackage);
  if (!previous.some((c) => c.anchor)) return ready;
  const { asset, waiting } = versionClip(db, version);
  if (waiting) return { waiting };
  const clip = captionClipOf(asset);
  if (!clip) return { waiting: NO_CLIP };
  const shown = projectCues(previous, clip).cues;
  return ready ? { ...ready, shown } : { clip, shown, changed: true };
}

/** A draft package whose old (anchor-less) captions are tied to their words where that can be told exactly; else the package itself. */
export function withAnchoredLegacyCues(db, version, draftPackage) {
  if (!hasUnanchoredCues(draftPackage)) return draftPackage;
  const anchoring = captionAnchoringFor(db, version, draftPackage);
  if (!anchoring) return draftPackage;
  const cues = anchorSaved(cuesOf(draftPackage), cuesOf(draftPackage), anchoring);
  return { ...draftPackage, editSettings: { ...draftPackage.editSettings, captions: { ...draftPackage.editSettings.captions, cues } } };
}

/**
 * The caption list of a version or a draft as a screen gets it: `cues` = the cues as the clip plays them (ids, times, text, no
 * anchor), and what needs saying (empty lists are left out): `needsReview` [{ id, text, sceneId, why }], `hidden` [{ id, text }]
 * (their words are not in the video), `notPlaced` [{ id, text }] (no time can be told), `waiting` = a sentence when none can.
 */
export function projectedCaptionList(db, version, cues) {
  if (!cues.some((c) => c.anchor)) return { cues };
  const { asset, waiting } = versionClip(db, version);
  const clip = waiting ? null : captionClipOf(asset);
  const { cues: placed, hidden, notPlaced } = projectCues(cues, clip);
  const needsReview = cues.filter((c) => c.anchor?.review).map((c) => ({ id: c.id, text: c.text, sceneId: c.anchor.sceneId, why: c.anchor.why ?? reviewSentence(c) }));
  const reason = waiting ?? (clip ? null : NO_CLIP);
  return { cues: placed, ...(needsReview.length ? { needsReview } : {}), ...(hidden.length ? { hidden } : {}), ...(notPlaced.length ? { notPlaced } : {}), ...(reason ? { waiting: reason } : {}) };
}

/** The draft as a screen is given it: the cues of its package are the shown list, and `captionView` holds the rest. Others are returned as they are. */
export function withShownCaptions(db, contentId, draft) {
  const pkg = draft.project.package;
  if (!cuesOf(pkg).some((c) => c.anchor)) return draft;
  const version = currentVersion(db, contentId);
  if (!version) return draft;
  const { cues, ...view } = projectedCaptionList(db, version, cuesOf(pkg));
  const captions = { ...pkg.editSettings.captions, cues };
  return { ...draft, project: { ...draft.project, package: { ...pkg, editSettings: { ...pkg.editSettings, captions } } }, captionView: view };
}

const short = (text) => String(text).replace(/\s+/g, ' ').trim().slice(0, 40);

/**
 * The package a render draws captions from: the anchored custom captions put on the clip actually rendered (`asset`), held to
 * the video's length `total`. Returns { pkg, issues }: a package with no anchored caption comes back as it is. What needs a
 * look is in `issues` ({ text, reason, severity, kind }, for the render's caption issues). A caption that cannot be placed is
 * never drawn at its saved time: an export stops and says which caption, a preview leaves it out and says so.
 */
export function projectedCaptionPackage(pkg, asset, total, { log = () => {}, preview = false } = {}) {
  const cues = cuesOf(pkg);
  if (!cues.some((c) => c.anchor)) return { pkg, issues: [] };
  const clip = captionClipOf(asset);
  const { cues: placed, hidden, notPlaced } = projectCues(cues, clip);
  if (notPlaced.length && !preview) {
    throw invalid(`The caption "${short(notPlaced[0].text)}" cannot be placed on this video${notPlaced.length > 1 ? ` (and ${notPlaced.length - 1} more)` : ''}.`, 'Apply your latest edit and wait until the video has been rebuilt, then export again. ' + WHERE_VOICE_TIMING);
  }
  const issues = [
    ...cues.filter((c) => c.anchor?.review).map((c) => ({ text: c.text, reason: c.anchor.why ?? reviewSentence(c), severity: 'warn', kind: 'review' })),
    ...hidden.map((h) => ({ text: h.text, reason: `The caption "${short(h.text)}" is not shown: its words are not in the video any more.`, severity: 'warn', kind: 'hidden' })),
    ...notPlaced.map((h) => ({ text: h.text, reason: `The caption "${short(h.text)}" is not shown: it could not be placed on this preview.`, severity: 'warn', kind: 'not_placed' })),
  ];
  for (const i of issues) log(`caption: ${i.reason}`, null, 'warn');
  const fitted = placed.map((c) => (c.end > total ? { ...c, end: Math.round(total * 1000) / 1000 } : c)).filter((c) => c.end - c.start >= MIN_SECONDS);
  return { pkg: { ...pkg, editSettings: { ...pkg.editSettings, captions: { ...pkg.editSettings.captions, cues: fitted } } }, issues };
}

/**
 * The draft with what each of its sentences shows on screen (`captionLines`), for a video joined sentence by sentence, where his face stands for them (`captionFace`),
 * and where the finished video has him, for the player (`hisPlace`: place.rule.js hisPlace, `stamped`, the same once a stamp is put over his words, and `face`, his-face.js faceState; null for a video that is not built round his face).
 */
function withCaptionLines(db, contentId, draft) {
  const [pkg, settings] = [draft.project.package, getSettings(db)];
  const captionLines = captionLinesOf(db, pkg);
  const heardWords = heardWordsOf(db, contentId, pkg, captionLines);
  const video = withoutEmptyPoints(pkg);
  const his = ['face', 'mixed'].includes(chooseLayout(db, settings, withHisTakes(video))) ? placing({ db, settings, version: currentVersion(db, contentId), pkg: video }) : null;
  return { ...draft, ...(captionLines ? { captionLines } : {}), ...(heardWords ? { heardWords } : {}), captionFace: captionFace(db, settings, contentId, pkg, his), hisPlace: his && { ...his.at(), stamped: his.at(undefined, { stamp: true }), face: faceState(db, contentId, video) } };
}

/** An editor route's answer for a screen: a draft, or an answer that holds one (`{ draft, ... }`), with the shown caption list and lines. Anything else as it is. */
export function forScreen(db, contentId, answer) {
  if (answer?.project?.package) return withCaptionLines(db, contentId, withShownCaptions(db, contentId, answer));
  if (answer?.draft?.project?.package) return { ...answer, draft: withCaptionLines(db, contentId, withShownCaptions(db, contentId, answer.draft)) };
  return answer;
}
