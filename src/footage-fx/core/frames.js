// The frame rule, stated once for the whole engine. The finished video runs at 30 frames a second. A moment t (seconds on
// the finished video) is on frame round(t * 30). A word covers [frameAt(start), frameAt(end)), at least one frame.
// A part is `frames` whole frames from `startFrame`: frame k of the part is laid on frame startFrame + k of the video.
export const FPS = 30;
export const frameAt = (seconds) => Math.round(seconds * FPS);

export function wordFrames({ start, end }) {
  const first = frameAt(start);
  return { start: first, end: Math.max(first + 1, frameAt(end)) };
}

/** Whether two ranges { startFrame, frames } share a frame. */
export const overlaps = (a, b) => a.startFrame < b.startFrame + b.frames && b.startFrame < a.startFrame + a.frames;
export const holds = (range, frame) => frame >= range.startFrame && frame < range.startFrame + range.frames;

/** Whether the page close-up of a scene covers part frame k: no video picture is read or shown on it. */
export const covers = (scene, k) => Boolean(scene.page) && k >= scene.page.at && k < scene.page.at + scene.page.frames;

/** The frame of the video that input `role` of a part shows on part frame k: its real frames, then the last (or first) held. */
export function sourceFrame(part, role, k) {
  const { first, count } = part.inputs[role];
  return Math.min(first + count - 1, Math.max(first, part.startFrame + k));
}

/** The frame on which a word is stressed: as measured (`word.stress`, seconds), else a third into the word, at most 5 frames. */
export function stressFrame(word) {
  const { start, end } = wordFrames(word);
  if (word.stress === undefined) return start + Math.min(5, Math.round((end - start) * 0.35));
  return Math.min(end - 1, Math.max(start, frameAt(word.stress)));
}
