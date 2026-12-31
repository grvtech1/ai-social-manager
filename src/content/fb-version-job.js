// Job 'content.fb_version': after a render longer than a Facebook Reel (90 s), the Facebook version
// is made from it (src/media/fb-version.js) when Facebook is one of his platforms; it runs before
// the quality checks, which then say whether Facebook has a version that fits.
import fs from 'node:fs';
import { getVersion, activeApproval } from './store.js';
import { parseCaptionFile, ownedMediaFile } from './editor-preview.js';
import { makeFbVersion } from '../media/fb-version.js';
import { alignScript } from '../media/align.js';
import { estimateSceneTimings, speechRateCheck } from './fb-estimate.js';
import { REEL_MAX_SECONDS } from '../publishing/facebook.js';
import { nowIso, parseJson } from '../core/util.js';
import { enqueue } from '../jobs/queue.js';

/** Whether a render needs a Facebook version made: longer than a Reel, with Facebook among the platforms. */
export const needsFbVersion = (settings, durationS) => settings.publishing.platforms.includes('facebook') && Number(durationS) > REEL_MAX_SECONDS;

/**
 * Expand SRT/VTT cues into individual word entries for alignScript.
 * Each cue's text is split into words and its time span is distributed evenly across them.
 */
export function cuesIntoWords(cues) {
  return cues.flatMap(({ start, end, text }) => {
    const ws = text.trim().split(/\s+/).filter(Boolean);
    if (!ws.length) return [];
    const dur = end - start;
    return ws.map((w, i) => ({
      text: w,
      start: start + (dur * i) / ws.length,
      end: start + (dur * (i + 1)) / ws.length,
    }));
  });
}

/**
 * Point times for a render filed without scene timings (an imported or finished video):
 * { timings, source: 'captions' | 'estimated' } or { skipped: reason }.
 * 29 Oct 2026: such a 143 s video was silently skipped with the misleading "it fits a Facebook Reel"; the times are
 * now derived from its caption file. 3 Nov 2026: a finished video edited outside the app has no caption file either
 * (the captions are burned in): it was skipped as "no caption file", the job counted as succeeded, and the video
 * never reached Facebook. Its point times are now estimated from the words of the script
 * (src/content/fb-estimate.js). Both kinds of cut are marked "needs review" by the caller.
 */
// The end of a point's last word (clamped into the point), so the cut can end in the pause after it.
function speechEndOf(scene) {
  const last = scene.words?.at(-1)?.end;
  return Number.isFinite(last) ? { speechEnd: Math.min(scene.end, Math.max(scene.start, last)) } : {};
}

/**
 * An imported finished video (riso / Stage import) stores its own scene times in timings.scenes, from its import
 * timeline, without the last-word time; the picture there changes a few frames before the next scene's first word
 * (Ep.12, 3 Dec: 3 frames of a dropped scene at the join). Its caption lines (importTimeline.captions, each
 * { start, end }) give each scene's speechEnd: the end of the last line that starts inside it, clamped into the
 * scene. Returns new scene objects; returns `scenes` itself when there is nothing to add.
 */
export function withImportSpeechEnds(scenes, importTimeline) {
  const lines = Array.isArray(importTimeline?.captions)
    ? importTimeline.captions.filter((c) => Number.isFinite(c?.start) && Number.isFinite(c?.end))
    : [];
  if (!lines.length || scenes.some((s) => Number.isFinite(s.speechEnd))) return scenes;
  return scenes.map((s) => {
    const own = lines.filter((c) => c.start >= s.start - 1e-6 && c.start < s.end - 1e-6);
    if (!own.length) return s;
    const last = Math.max(...own.map((c) => c.end));
    return { ...s, speechEnd: Math.min(s.end, Math.max(s.start, last)) };
  });
}

function timingsWithoutScenes({ render, timings, version }) {
  const captionPath = render.srt_path || render.vtt_path;
  const pkgScenes = version.package.scenes ?? [];
  // Require the caption file to live inside the owned media tree (paths.media or paths.uploads)
  // so an attacker who can write render rows cannot point srt_path at an arbitrary file.
  const ownedCaptions = Boolean(captionPath) && ownedMediaFile(captionPath);
  if (captionPath && !ownedCaptions) return { skipped: 'no scene timings and no caption file to derive them from' };
  const cues = ownedCaptions ? parseCaptionFile(fs.readFileSync(captionPath, 'utf8')) : [];
  if (!pkgScenes.length) return { skipped: 'no scene timings and no scenes in the package to align against' };
  if (cues.length) {
    // alignScript always emits pkgScenes.length entries (interpolating unmatched tokens), so
    // !aligned.length is unreachable. Guard on coverage instead: < 0.1 means fewer than 10% of
    // script words were heard in the captions — almost certainly a different language or a
    // completely silent/mis-timed track.
    const aligned = alignScript(pkgScenes, cuesIntoWords(cues), render.duration_s);
    if (aligned.coverage < 0.1) return { skipped: 'no scene timings and captions do not match the script (coverage too low — may be a different language)' };
    return { source: 'captions', timings: { ...timings, scenes: aligned.scenes.map((s, i) => ({ sceneId: pkgScenes[i].id, start: s.start, end: s.end, ...speechEndOf(s) })) } };
  }
  // No usable captions: estimate from the script. It needs the video itself (nothing is cut from a missing file).
  if (!render.video_path || !fs.existsSync(render.video_path)) {
    return { skipped: 'no scene timings, and the video file itself is missing, so nothing can be cut or estimated' };
  }
  // The shares only mean something when the script could be spoken in this video's length (fb-estimate.js).
  const rate = speechRateCheck(pkgScenes, render.duration_s);
  if (!rate.ok) return { skipped: `no scene timings and no captions, and the point times cannot be estimated: ${rate.reason}` };
  return { source: 'estimated', timings: { ...timings, scenes: estimateSceneTimings(pkgScenes, render.duration_s) } };
}

export async function fbVersionJob({ db, settings, renderId, manual = false, sceneIds = null, log = () => {}, _makeFbVersion = makeFbVersion }) {
  const render = db.get('SELECT * FROM renders WHERE id = ?', renderId);
  if (!render || render.status !== 'succeeded') return { skipped: 'no finished render' };
  if (!needsFbVersion(settings, render.duration_s)) return { skipped: 'it fits a Facebook Reel, or Facebook is not used' };
  // Do not re-make the Facebook cut for a render that is already approved — the approval covers the
  // current version of the video and re-making any part of it would silently change approved content.
  // Exception: manual=true (triggered from the video page for imported renders) may proceed; the main
  // video file, its sha and the approval row stay untouched, and the resulting cut gets needsReview so
  // the publisher waits for his explicit OK before it goes to Facebook.
  const approval = activeApproval(db, render.content_id);
  if (approval && approval.render_id === renderId && !manual) return { skipped: 'render already approved' };
  const timings = parseJson(render.timings_json, {});
  const version = getVersion(db, render.version_id);

  let effectiveTimings = timings;
  let source = null; // where the point times came from when the render has none: 'captions' or 'estimated'
  if ((timings.scenes ?? []).length) {
    // Only for the cut: the stored scene times are not rewritten (the UPDATE below writes `timings`, not this copy).
    effectiveTimings = { ...timings, scenes: withImportSpeechEnds(timings.scenes, timings.importTimeline) };
  } else {
    const derived = timingsWithoutScenes({ render, timings, version });
    if (derived.skipped) return { skipped: derived.skipped };
    ({ timings: effectiveTimings, source } = derived);
  }
  const derivedTimings = source !== null;
  const estimated = source === 'estimated';

  // The Facebook cut is a published master too: the same care as the video's own (production.finalQuality).
  const preset = settings.production.finalQuality === 'fast' ? settings.hardware.x264Preset : 'medium';
  const made = await _makeFbVersion({ pkg: version.package, render, timings: effectiveTimings, preset, outsideSource: derivedTimings, keep: sceneIds ?? null });
  if (!made) return { skipped: 'the Facebook version could not be produced (render output missing)' };
  if (made.rejected) return { skipped: `the chosen scenes are no longer valid (${made.rejected})` };

  // Caption-derived scene boundaries are approximated (spoken words, not recorded scene edges) so
  // cuts may fall mid-shot; flag this version so he can check the joins before approving.
  // manual=true: always mark for review and record that it was made on top of an approved render, so
  // the publisher refuses until he explicitly confirms the cut looks good (/fb-version/ok).
  // sceneIds: creator chose the scenes — always mark chosen:true so the UI can show the selection.
  // madeAt: which cut this is, so his OK (/fb-version/ok) is for the one he watched.
  const stamped = { ...made, madeAt: nowIso() };
  const fbVersion = (derivedTimings || manual)
    ? { ...stamped, needsReview: true, ...(estimated ? { timingSource: 'estimated' } : {}), ...(manual ? { manual: true, reviewedAt: null } : {}), ...(sceneIds ? { chosen: true, sceneIds } : {}) }
    : stamped;

  db.run('UPDATE renders SET timings_json = ? WHERE id = ?', JSON.stringify({ ...timings, fbVersion }), renderId);
  log(`Facebook version: ${fbVersion.seconds} s${fbVersion.dropped.length ? ` (left out: ${fbVersion.dropped.length} point(s))` : ''}${derivedTimings ? (estimated ? ' [point times estimated from the script — needs review]' : ' [timings from captions — needs review]') : ''}`);
  // QC must see the FB cut: enqueue it now so QC reports on dropped points and fb.seconds.
  // allowRepeat: true — a re-cut must trigger a fresh QC run even if the previous one succeeded;
  // without it the same key returns the old finished job and QC never re-runs.
  enqueue(db, {
    type: 'content.qc',
    payload: { contentId: render.content_id },
    idempotencyKey: `qc:fb:${renderId}`,
    maxAttempts: 2,
    allowRepeat: true,
  });
  log(`QC re-queued after FB cut for render ${renderId}`);
  return fbVersion;
}
