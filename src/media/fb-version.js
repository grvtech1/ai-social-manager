// The Facebook version of a long video (Facebook Reels take 90 s at most, src/publishing/facebook.js).
// The points of the Facebook cut (src/scripting/fb-cut.js, planned with the render's real point
// lengths) are cut out of the finished video at their edges — where the screen changes anyway — and
// joined, the sound faded over 12 ms at each join; the captions and pop-ups burned into the video go
// with them. It sits beside the video (final_fb.mp4) and is what goes to Facebook.
import fs from 'node:fs';
import path from 'node:path';
import { joinTakes } from './assemble.js';
import { planFbCut } from '../scripting/fb-cut.js';
import { REEL_MAX_SECONDS } from '../publishing/facebook.js';

export const FB_FILE = 'final_fb.mp4';
const SAFETY = 2; // seconds under the limit: the joins and the platform's rounding

const LIMIT = REEL_MAX_SECONDS - SAFETY;
// A boundary taken from captions sits at the next point's first word, and a riso render changes the
// picture a few frames before that word (Ep.12, 3 Dec: 2 frames of the dropped point showed at the
// join). A part that ends before a left-out point therefore ends this much earlier, in the pause after
// its last word (speechEnd), never inside that word. Only when speechEnd is known.
export const JOIN_LEAD_SECONDS = 0.2;
const WORD_TAIL = 0.05; // kept after the last word's end

function endBeforeDropped(end, speechEnd) {
  if (!Number.isFinite(speechEnd)) return end;
  return Math.min(end, Math.max(speechEnd + WORD_TAIL, end - JOIN_LEAD_SECONDS));
}

/**
 * Validate a creator-chosen keep list against the package scenes, their timings, and the time limit.
 * Returns { rejected: 'reason' } on failure, null on success.
 * outsideSeconds: time outside the in-points that is charged against the limit.
 */
function validateKeep(keepIds, pkg, sceneTimings, outsideSeconds) {
  const known = new Set(pkg.scenes.map((s) => s.id));
  const unknown = keepIds.filter((id) => !known.has(id));
  if (unknown.length) return { rejected: `These scene IDs are not in this video: ${unknown.join(', ')}.` };
  const first = sceneTimings[0].sceneId;
  if (!keepIds.includes(first)) return { rejected: `The Facebook cut must keep the first scene (${first}).` };
  const lastScene = pkg.scenes.at(-1);
  if (lastScene.role === 'cta' && !keepIds.includes(lastScene.id)) return { rejected: `The Facebook cut must keep the last scene (${lastScene.id}) because it is the closing ask (cta).` };
  const durMap = Object.fromEntries(sceneTimings.map((t) => [t.sceneId, t.end - t.start]));
  const keptSeconds = Math.round((keepIds.reduce((s, id) => s + (durMap[id] ?? 0), 0) + outsideSeconds) * 10) / 10;
  if (keptSeconds > LIMIT) return { rejected: `These scenes are ${keptSeconds} s; a Facebook Reel takes ${LIMIT} s at most.` };
  return null;
}

/**
 * The parts of the finished video the Facebook version keeps: { parts: [{ start, end, sceneIds }],
 * seconds, sceneIds, dropped } (neighbouring points joined into one part), or null when the video fits.
 * sceneTimings: the render's [{ sceneId, start, end }]; total: the video's length. Time outside the
 * points (an end screen after the last one) stays with the point next to it.
 * keep: optional creator-chosen list of sceneIds. When provided, replaces planFbCut's choice (validated
 * first; on failure returns { rejected: 'reason' } instead of a plan).
 */
export function fbParts(pkg, sceneTimings, total, keep = null) {
  if (!(total > REEL_MAX_SECONDS) || !sceneTimings.length) return null;
  const durations = Object.fromEntries(sceneTimings.map((t) => [t.sceneId, t.end - t.start]));
  const inPoints = sceneTimings.reduce((s, t) => s + (t.end - t.start), 0);
  const outsideSeconds = Math.max(0, total - inPoints);
  let chosenIds;
  if (keep != null) {
    const err = validateKeep(keep, pkg, sceneTimings, outsideSeconds);
    if (err) return err; // { rejected: reason }
    // Sort into video order
    const order = new Map(sceneTimings.map((t, i) => [t.sceneId, i]));
    chosenIds = [...keep].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
  } else {
    const cut = planFbCut(pkg, { durations, limit: REEL_MAX_SECONDS - SAFETY - outsideSeconds });
    chosenIds = cut.sceneIds;
  }
  const keepSet = new Set(chosenIds);
  const first = sceneTimings[0].sceneId;
  const last = sceneTimings.at(-1).sceneId;
  const joined = sceneTimings.filter((t) => keepSet.has(t.sceneId)).reduce((acc, t) => {
    const start = t.sceneId === first ? 0 : t.start;
    const end = t.sceneId === last ? total : t.end;
    const prev = acc.at(-1);
    return prev && Math.abs(prev.end - start) < 0.05
      ? [...acc.slice(0, -1), { ...prev, end, sceneIds: [...prev.sceneIds, t.sceneId], speechEnd: t.speechEnd ?? prev.speechEnd }]
      : [...acc, { start, end, sceneIds: [t.sceneId], speechEnd: t.speechEnd }];
  }, []);
  // Every part but the one running to the video's end is followed by a left-out point.
  const parts = joined.map(({ speechEnd, ...p }) => (p.end === total ? p : { ...p, end: endBeforeDropped(p.end, speechEnd) }));
  const seconds = Math.round(parts.reduce((s, p) => s + (p.end - p.start), 0) * 10) / 10;
  const allIds = sceneTimings.map((t) => t.sceneId);
  const dropped = allIds.filter((id) => !keepSet.has(id));
  return { parts, seconds, sceneIds: chosenIds, dropped };
}

/**
 * The points a Facebook cut leaves out, said so he can OK them (a story line is never dropped without
 * asking): [{ sceneId, point (1-based, null if unknown), seconds (null if unknown), words (its first eight) }].
 */
export function droppedPoints(pkg, dropped, timings) {
  const at = new Map((timings?.scenes ?? []).map((t) => [t.sceneId, t]));
  return dropped.map((id) => {
    const i = pkg.scenes.findIndex((s) => s.id === id);
    const t = at.get(id);
    const words = String(pkg.scenes[i]?.narration ?? '').split(/\s+/).filter(Boolean);
    return {
      sceneId: id,
      point: i >= 0 ? i + 1 : null,
      seconds: t ? Math.round((t.end - t.start) * 10) / 10 : null,
      words: `${words.slice(0, 8).join(' ')}${words.length > 8 ? '…' : ''}`,
    };
  });
}

const FB_NEXT = 'final_fb.next.mp4';

/**
 * Make the Facebook version of a render: { file, seconds, sceneIds, dropped, droppedPoints } or null when the video fits.
 * keep: optional creator-chosen sceneIds list; passed to fbParts (overrides planFbCut when given).
 * Overwrite safety: writes to final_fb.next.mp4 first, then renames over final_fb.mp4 only after success,
 * so a failed re-cut never destroys the existing file.
 */
export async function makeFbVersion({ pkg, render, timings, preset = 'veryfast', outsideSource = false, keep = null, join = joinTakes, rename = (src, dest) => fs.renameSync(src, dest) }) {
  const plan = fbParts(pkg, (timings.scenes ?? []).map((t) => ({ sceneId: t.sceneId, start: t.start, end: t.end, ...(Number.isFinite(t.speechEnd) ? { speechEnd: t.speechEnd } : {}) })), render.duration_s, keep);
  if (!plan) return null;
  // keep list was validated at enqueue time, but timings may have changed since — surface the reason so the job can skip honestly.
  if (plan.rejected) return { rejected: plan.rejected };
  // a restore clears a render folder that pointed to another computer to '': never join onto the working folder
  if (typeof render.dir !== 'string' || !render.dir) return { rejected: 'This video has no render folder on this PC. Render it again to make its Facebook version.' };
  const dest = path.join(render.dir, FB_FILE);
  const tmp = path.join(render.dir, FB_NEXT);
  let joined;
  try {
    joined = await join({ segments: plan.parts.map((p) => ({ file: render.video_path, in: p.start, out: p.end })), out: tmp, preset, ...(outsideSource ? { outsideSource } : {}) });
  } catch (err) {
    // Clean up the temp file so there is nothing left behind, then signal failure.
    try { fs.unlinkSync(tmp); } catch { /* already gone or never created */ }
    return null;
  }
  if (!fs.existsSync(joined.file)) return null;
  // On Windows, renameSync may throw EPERM/EACCES when the destination is open in a media player.
  // Clean up the temp file and return a human-readable rejection; the job caller turns it into { skipped }.
  try {
    rename(joined.file, dest);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch { /* already gone */ }
    return { rejected: 'The old Facebook cut is open in another program; close it and try again.' };
  }
  return { file: FB_FILE, seconds: joined.seconds, sceneIds: plan.sceneIds, dropped: plan.dropped, droppedPoints: droppedPoints(pkg, plan.dropped, timings) };
}
