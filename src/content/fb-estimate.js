// Point times for a finished video that arrived with neither scene timings nor a caption file (a video edited
// outside the app: the captions are burned into the picture). The Facebook cut needs to know where each point
// starts and ends; without them the job used to skip, and the video could never go to Facebook.
//
// This is an ESTIMATE, never a measurement: each point gets a share of the video in proportion to its words.
// A cut made from it is always marked "needs review" (src/content/fb-version-job.js): the publisher refuses it
// until he has watched the joins and clicked "Facebook cut looks good".
//
// Checked on 3 Nov 2026 against the one real video that has captions to compare with (the PHP2Shell reel, 8 points,
// 143 s; the true edges taken from its captions by src/media/align.js): the estimate was 0.9 s off on average and
// 1.5 s at worst. Moving each edge to the nearest pause in the sound was tried and made it worse (mean 0.9-1.3 s,
// worst 2.7 s: a 143 s reel has 50+ pauses, and the nearest one is rarely the end of a point), so it is not used.

const wordCount = (text) => String(text ?? '').split(/\s+/).filter(Boolean).length;

/**
 * Estimated [{ sceneId, start, end }] for the package's scenes over a video of durationS seconds: contiguous from 0
 * to the end, each point's share = its words (a point with no words counts as one). An empty list when there is
 * nothing to estimate.
 */
export function estimateSceneTimings(scenes, durationS) {
  const total = Number(durationS);
  if (!Array.isArray(scenes) || !scenes.length || !(total > 0)) return [];
  const weights = scenes.map((s) => Math.max(1, wordCount(s.narration)));
  const sum = weights.reduce((a, b) => a + b, 0);
  let words = 0;
  const edges = [0, ...weights.slice(0, -1).map((w) => (words += w, (total * words) / sum)), total];
  return scenes.map((s, i) => ({ sceneId: s.id, start: edges[i], end: edges[i + 1] }));
}
