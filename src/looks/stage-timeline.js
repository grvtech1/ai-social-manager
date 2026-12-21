// The timeline of a clip from one of his reels (P08 C5). The Stage engine writes it next to the clip (render.mjs --range: stage.mp4 and timeline.json):
//   { fps, dur, clips: { <id>: { a, b } }, caps: [{ a, b, words: [{ w, t }] }] }   seconds on the whole reel's clock
// The app reads it, never runs the engine. Its identity is the timing hash the Stage receipt makes (render/receipt.mjs: clips in time order named by their ids,
// the captions in time order; the canonical form is the app's content/timing-receipt.js).
//   stageTiming(bytes) -> frozen { fps, durationS, frames, sha256 }   409 timeline_mismatch when the bytes are not such a timeline or it is not 30 fps
import { AppError } from '../core/errors.js';
import { timingSha256 } from '../content/timing-receipt.js';

export const FPS = 30; // the master's frame rate: a clip of another rate is not a clip of this timeline
const isTime = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const mismatch = () => new AppError('timeline_mismatch', 'This timeline does not fit this clip.', { status: 409, hint: 'Choose the clip and its own timeline file.' });

/** The timeline as the receipt hashes it, or null when it is not a Stage timeline. */
function viewOf(tl) {
  if (!tl || typeof tl !== 'object' || tl.fps !== FPS || !isTime(tl.dur) || tl.dur === 0) return null;
  const clips = tl.clips && typeof tl.clips === 'object' ? Object.entries(tl.clips) : [];
  if (!clips.length || !Array.isArray(tl.caps)) return null;
  if (!clips.every(([, c]) => isTime(c?.a) && isTime(c?.b) && c.b > c.a)) return null;
  if (!tl.caps.every((c) => isTime(c?.a) && isTime(c?.b) && Array.isArray(c.words) && c.words.every((w) => typeof w?.w === 'string' && isTime(w?.t)))) return null;
  const sorted = [...clips].sort(([, x], [, y]) => x.a - y.a);
  return {
    ids: sorted.map(([id]) => id),
    scenes: sorted.map(([, c]) => ({ start: c.a, end: c.b })),
    captions: [...tl.caps].sort((x, y) => x.a - y.a).map((c) => ({ start: c.a, end: c.b, words: c.words.map((w) => ({ text: w.w, start: w.t })) })),
  };
}

export function stageTiming(bytes) {
  let tl = null;
  try {
    tl = JSON.parse(Buffer.from(bytes).toString('utf8'));
  } catch {
    throw mismatch();
  }
  const view = viewOf(tl);
  if (!view) throw mismatch();
  return Object.freeze({ fps: FPS, durationS: tl.dur, frames: Math.round(tl.dur * FPS), sha256: timingSha256({ fps: FPS, durationS: tl.dur, scenes: view.scenes, captions: view.captions }, view.ids) });
}
