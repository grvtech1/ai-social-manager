// Shared Stats ranking. The caller selects the week before comparing platforms.
import { isHinglish } from '../ideas/ideas.model.js';
export { isHinglish };

export const WEEK_DAYS = 7;
const DAY_MS = 86_400_000;
export const PLATFORMS = Object.freeze(['youtube', 'instagram', 'facebook']);
export const viewsOf = (video, platform) => { const x = video.platforms?.[platform]?.views; return Number.isFinite(x) ? x : null; };
export const ageDays = (video, now) => (now - Date.parse(video.publishedAt)) / DAY_MS;

/** The best video of the last 7 days, ranked on ONE platform: YouTube if any of them has a YouTube number, else Instagram, else Facebook. */
export function bestOf(week, now) {
  for (const platform of PLATFORMS) {
    const ranked = week.filter((v) => viewsOf(v, platform) !== null).sort((a, b) => viewsOf(b, platform) - viewsOf(a, platform) || Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
    if (!ranked.length) continue;
    const v = ranked[0];
    return { id: v.contentId, title: v.title, lang: isHinglish(v.title) ? 'hi-Latn' : '', platform, views: viewsOf(v, platform), days: Math.max(0, Math.floor(ageDays(v, now))), verdict: v.verdict?.text ?? '' };
  }
  return null;
}

export const FIRM_N = 10; // fewer videos in a kind than this: its median is a rough guide

/** { q1, q3 } by linear interpolation, or null under 4 values (a "middle half" of fewer is not a thing). */
export function quartiles(values) {
  const s = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (s.length < 4) return null;
  const at = (p) => { const i = (s.length - 1) * p; const lo = Math.floor(i); return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo); };
  return { q1: at(0.25), q3: at(0.75) };
}
