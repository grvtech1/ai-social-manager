// Facebook Reels take at most 90 s (src/publishing/facebook.js). A longer video gets a shorter cut
// for Facebook, planned before recording (AI Edit plan, stages 1 and 7): the hook, the points that
// carry the sourced facts, the closing ask — in their order, as many as fit at his speaking pace.
// After the recording, the points' real lengths replace the estimates.
import { REEL_MAX_SECONDS } from '../publishing/facebook.js';

// Hinglish at his pace (15 Oct takes: 171 words in about 66 s) ≈ 2.6 words a second.
export const WORDS_PER_SECOND = 2.6;
// A little under the limit: the cut's own pauses and the platform's rounding.
export const FB_TARGET_SECONDS = REEL_MAX_SECONDS - 2;

const words = (text) => String(text ?? '').split(/\s+/).filter(Boolean).length;

/** A point's length in seconds: measured when known, else from its words. */
export const pointSeconds = (scene, durations = null) => (Number.isFinite(durations?.[scene.id]) ? durations[scene.id] : words(scene.narration) / WORDS_PER_SECOND);

/**
 * Which points make the Facebook cut: { needed, sceneIds, seconds, totalSeconds, dropped }.
 * needed is false when the whole video fits (every point is in). Otherwise the hook and the
 * closing ask always stay; then the points with sourced facts, then the takeaway, then the rest,
 * each only if it still fits; the cut keeps the video's order.
 * durations: { [sceneId]: seconds } from a render, or null to estimate from the words.
 */
export function planFbCut(pkg, { durations = null, limit = FB_TARGET_SECONDS } = {}) {
  const scenes = pkg.scenes;
  const secs = Object.fromEntries(scenes.map((s) => [s.id, pointSeconds(s, durations)]));
  const totalSeconds = scenes.reduce((t, s) => t + secs[s.id], 0);
  const round = (x) => Math.round(x * 10) / 10;
  if (totalSeconds <= limit) return { needed: false, sceneIds: scenes.map((s) => s.id), seconds: round(totalSeconds), totalSeconds: round(totalSeconds), dropped: [] };
  const must = scenes.filter((s, i) => i === 0 || s.role === 'hook' || (i === scenes.length - 1 && s.role === 'cta'));
  const rank = (s) => (s.claimIds?.length ? 0 : s.role === 'takeaway' ? 1 : s.role === 'demo' ? 2 : 3);
  const rest = scenes.filter((s) => !must.includes(s)).map((s, i) => ({ s, i })).sort((a, b) => rank(a.s) - rank(b.s) || a.i - b.i).map(({ s }) => s);
  const chosen = rest.reduce((kept, s) => {
    const used = kept.reduce((t, k) => t + secs[k.id], 0);
    return used + secs[s.id] <= limit ? [...kept, s] : kept;
  }, must);
  const ids = new Set(chosen.map((s) => s.id));
  const sceneIds = scenes.filter((s) => ids.has(s.id)).map((s) => s.id);
  return {
    needed: true,
    sceneIds,
    seconds: round(sceneIds.reduce((t, id) => t + secs[id], 0)),
    totalSeconds: round(totalSeconds),
    dropped: scenes.filter((s) => !ids.has(s.id)).map((s) => s.id),
  };
}
