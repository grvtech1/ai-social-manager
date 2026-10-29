// Job 'content.fb_version': after a render longer than a Facebook Reel (90 s), the Facebook version
// is made from it (src/media/fb-version.js) when Facebook is one of his platforms; it runs before
// the quality checks, which then say whether Facebook has a version that fits.
import fs from 'node:fs';
import { getVersion, activeApproval } from './store.js';
import { parseCaptionFile, ownedMediaFile } from './editor-preview.js';
import { makeFbVersion } from '../media/fb-version.js';
import { alignScript } from '../media/align.js';
import { REEL_MAX_SECONDS } from '../publishing/facebook.js';
import { parseJson } from '../core/util.js';
import { enqueue } from '../jobs/queue.js';

/** Whether a render needs a Facebook version made: longer than a Reel, with Facebook among the platforms. */
export const needsFbVersion = (settings, durationS) => settings.publishing.platforms.includes('facebook') && Number(durationS) > REEL_MAX_SECONDS;

/**
 * Expand SRT/VTT cues into individual word entries for alignScript.
 * Each cue's text is split into words and its time span is distributed evenly across them.
 */
function cuesIntoWords(cues) {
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

export async function fbVersionJob({ db, settings, renderId, manual = false, log = () => {}, _makeFbVersion = makeFbVersion }) {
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

  // 29 Oct 2026: imported renders (import.js, finish-import.mjs) file with timings.scenes = [].
  // Without scene timings fbParts returns null and the 143 s video was silently skipped with the
  // misleading message "it fits a Facebook Reel". Derive scene timings from the caption file instead.
  let effectiveTimings = timings;
  let derivedTimings = false;
  if (!(timings.scenes ?? []).length) {
    const captionPath = render.srt_path || render.vtt_path;
    // Require the caption file to live inside the owned media tree (paths.media or paths.uploads)
    // so an attacker who can write render rows cannot point srt_path at an arbitrary file.
    if (!ownedMediaFile(captionPath)) {
      return { skipped: 'no scene timings and no caption file to derive them from' };
    }
    const cues = parseCaptionFile(fs.readFileSync(captionPath, 'utf8'));
    if (!cues.length) {
      return { skipped: 'no scene timings and caption file has no usable cues' };
    }
    const pkgScenes = version.package.scenes ?? [];
    if (!pkgScenes.length) {
      return { skipped: 'no scene timings and no scenes in the package to align against' };
    }
    // alignScript always emits pkgScenes.length entries (interpolating unmatched tokens), so
    // !aligned.length is unreachable. Guard on coverage instead: < 0.1 means fewer than 10% of
    // script words were heard in the captions — almost certainly a different language or a
    // completely silent/mis-timed track.
    const aligned = alignScript(pkgScenes, cuesIntoWords(cues), render.duration_s);
    if (aligned.coverage < 0.1) {
      return { skipped: 'no scene timings and captions do not match the script (coverage too low — may be a different language)' };
    }
    effectiveTimings = {
      ...timings,
      scenes: aligned.scenes.map((s, i) => ({ sceneId: pkgScenes[i].id, start: s.start, end: s.end })),
    };
    derivedTimings = true;
  }

  // The Facebook cut is a published master too: the same care as the video's own (production.finalQuality).
  const preset = settings.production.finalQuality === 'fast' ? settings.hardware.x264Preset : 'medium';
  const made = await _makeFbVersion({ pkg: version.package, render, timings: effectiveTimings, preset });
  if (!made) return { skipped: 'the Facebook version could not be produced (render output missing)' };

  // Caption-derived scene boundaries are approximated (spoken words, not recorded scene edges) so
  // cuts may fall mid-shot; flag this version so he can check the joins before approving.
  // manual=true: always mark for review and record that it was made on top of an approved render, so
  // the publisher refuses until he explicitly confirms the cut looks good (/fb-version/ok).
  const fbVersion = (derivedTimings || manual)
    ? { ...made, needsReview: true, ...(manual ? { manual: true, reviewedAt: null } : {}) }
    : made;

  db.run('UPDATE renders SET timings_json = ? WHERE id = ?', JSON.stringify({ ...timings, fbVersion }), renderId);
  log(`Facebook version: ${fbVersion.seconds} s${fbVersion.dropped.length ? ` (left out: ${fbVersion.dropped.length} point(s))` : ''}${derivedTimings ? ' [timings from captions — needs review]' : ''}`);
  // QC must see the FB cut: enqueue it now so QC reports on dropped points and fb.seconds.
  // Key includes renderId so every re-make of the cut re-queues QC exactly once.
  enqueue(db, {
    type: 'content.qc',
    payload: { contentId: render.content_id },
    idempotencyKey: `qc:fb:${renderId}`,
    maxAttempts: 2,
  });
  log(`QC re-queued after FB cut for render ${renderId}`);
  return fbVersion;
}
