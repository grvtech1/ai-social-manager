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
