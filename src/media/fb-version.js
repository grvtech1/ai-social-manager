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

/**
 * The parts of the finished video the Facebook version keeps: { parts: [{ start, end, sceneIds }],
 * seconds, sceneIds, dropped } (neighbouring points joined into one part), or null when the video fits.
 * sceneTimings: the render's [{ sceneId, start, end }]; total: the video's length. Time outside the
 * points (an end screen after the last one) stays with the point next to it.
 */
export function fbParts(pkg, sceneTimings, total) {
  if (!(total > REEL_MAX_SECONDS) || !sceneTimings.length) return null;
  const durations = Object.fromEntries(sceneTimings.map((t) => [t.sceneId, t.end - t.start]));
  const inPoints = sceneTimings.reduce((s, t) => s + (t.end - t.start), 0);
  const cut = planFbCut(pkg, { durations, limit: REEL_MAX_SECONDS - SAFETY - Math.max(0, total - inPoints) });
  const keep = new Set(cut.sceneIds);
  const first = sceneTimings[0].sceneId;
  const last = sceneTimings.at(-1).sceneId;
  const parts = sceneTimings.filter((t) => keep.has(t.sceneId)).reduce((acc, t) => {
    const start = t.sceneId === first ? 0 : t.start;
    const end = t.sceneId === last ? total : t.end;
    const prev = acc.at(-1);
    return prev && Math.abs(prev.end - start) < 0.05
      ? [...acc.slice(0, -1), { ...prev, end, sceneIds: [...prev.sceneIds, t.sceneId] }]
      : [...acc, { start, end, sceneIds: [t.sceneId] }];
  }, []);
  const seconds = Math.round(parts.reduce((s, p) => s + (p.end - p.start), 0) * 10) / 10;
  return { parts, seconds, sceneIds: cut.sceneIds, dropped: cut.dropped };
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

/** Make the Facebook version of a render: { file, seconds, sceneIds, dropped, droppedPoints } or null when the video fits. */
export async function makeFbVersion({ pkg, render, timings, preset = 'veryfast', outsideSource = false, join = joinTakes }) {
  const plan = fbParts(pkg, (timings.scenes ?? []).map((t) => ({ sceneId: t.sceneId, start: t.start, end: t.end })), render.duration_s);
  if (!plan) return null;
  const out = path.join(render.dir, FB_FILE);
  const joined = await join({ segments: plan.parts.map((p) => ({ file: render.video_path, in: p.start, out: p.end })), out, preset, ...(outsideSource ? { outsideSource } : {}) });
  if (!fs.existsSync(joined.file)) return null;
  return { file: FB_FILE, seconds: joined.seconds, sceneIds: plan.sceneIds, dropped: plan.dropped, droppedPoints: droppedPoints(pkg, plan.dropped, timings) };
}
