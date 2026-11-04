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

import { WORDS_PER_SECOND } from '../scripting/fb-cut.js';

// The estimate shares the video by words, which only means something if the script could really have been spoken in
// a video of that length. His pace is WORDS_PER_SECOND (2.6, the number the script is timed by); anything outside
// 1 to 4 words a second means the package is not this video's script (a re-edited video, a different cut, a script
// written for another length), and the shares would be invented. 1 is well under a slow, pausing delivery; 4 is
// well over a fast one.
export const MIN_WORDS_PER_SECOND = 1;
export const MAX_WORDS_PER_SECOND = 4;

const wordCount = (text) => String(text ?? '').split(/\s+/).filter(Boolean).length;

/**
 * Whether the script's words fit the video's length at a speaking pace:
 * { ok, wordsPerSecond, reason } (reason only when not ok). Words are counted as written (a point with no words
 * counts as zero here, unlike in the shares).
 */
export function speechRateCheck(scenes, durationS) {
  const total = Number(durationS);
  if (!Array.isArray(scenes) || !scenes.length || !(total > 0)) return { ok: false, wordsPerSecond: 0, reason: 'there are no points or no video length to estimate from' };
  const words = scenes.reduce((sum, s) => sum + wordCount(s.narration), 0);
  const wordsPerSecond = words / total;
  const rate = `${words} words over ${total.toFixed(0)} s is ${wordsPerSecond.toFixed(1)} words a second`;
  if (wordsPerSecond > MAX_WORDS_PER_SECOND) return { ok: false, wordsPerSecond, reason: `the script has too many words for this video (${rate}; speech is about ${WORDS_PER_SECOND})` };
  if (wordsPerSecond < MIN_WORDS_PER_SECOND) return { ok: false, wordsPerSecond, reason: `the script has too few words for this video (${rate}; speech is about ${WORDS_PER_SECOND})` };
  return { ok: true, wordsPerSecond };
}

/**
 * Estimated [{ sceneId, start, end }] for the package's scenes over a video of durationS seconds: contiguous from 0
 * to the end, each point's share = its words (a point with no words counts as one). An empty list when there is
 * nothing to estimate. Check speechRateCheck first: this does not judge whether the shares make sense.
 */
export function estimateSceneTimings(scenes, durationS) {
  const total = Number(durationS);
  if (!Array.isArray(scenes) || !scenes.length || !(total > 0)) return [];
  const weights = scenes.map((s) => Math.max(1, wordCount(s.narration)));
  const sum = weights.reduce((a, b) => a + b, 0);
  const wordsBefore = weights.reduce((acc, w) => [...acc, acc[acc.length - 1] + w], [0]); // words before each point, and the total
  const edges = [...wordsBefore.slice(0, -1).map((w) => (total * w) / sum), total];
  return scenes.map((s, i) => ({ sceneId: s.id, start: edges[i], end: edges[i + 1] }));
}
