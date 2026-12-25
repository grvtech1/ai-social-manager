// Marker strokes that grow with his voice. Pure.
// His words share the marked boxes between them, in reading order: when he starts a word, the stroke for its share starts
// growing on that frame. A stroke turns at the end of a line and reaches back to the box before it, so there is no hole.

const UNDER = { top: 0.84, height: 0.2 }; // shares of the box height
const THROUGH = { top: 0.1, height: 0.86 };
const OVER = 4; // px two strokes of one line overlap (the darker spot of a second touch)
const END = 5; // px past the last letter

const sameLine = (a, b) => Math.abs(a.y - b.y) < a.h / 2;

/** The boxes [from, to) as one rectangle per line. */
function runsOf(boxes, from, to) {
  const runs = [];
  for (let i = from; i < to; i += 1) {
    const box = boxes[i];
    const last = runs.at(-1);
    if (last && sameLine(last.box, box)) runs[runs.length - 1] = { ...last, right: box.x + box.w };
    else runs.push({ box, left: i && sameLine(boxes[i - 1], box) ? boxes[i - 1].x + boxes[i - 1].w - OVER : box.x - END, right: box.x + box.w });
  }
  return runs.map((r) => ({ ...r, right: r.right + END }));
}

/**
 * boxes: the marked words as they lie (px), in reading order. words: his words { start, end } in video frames.
 * -> [{ x, y, w, h, at, frames }], `at` in frames of the part. `step`: the frames a word's stroke takes, at most.
 */
export function markSegments({ boxes, words, startFrame, step, stroke }) {
  const shape = stroke === 'through' ? THROUGH : UNDER;
  const share = (i) => Math.round((i * boxes.length) / words.length);
  return words.flatMap((word, i) => {
    const runs = runsOf(boxes, share(i), share(i + 1));
    if (!runs.length) return [];
    const length = runs.reduce((sum, r) => sum + r.right - r.left, 0);
    const time = Math.max(2 * runs.length, Math.min(step, word.end - word.start));
    let at = word.start - startFrame;
    return runs.map((r, n) => {
      const rest = word.start - startFrame + time - at;
      const after = runs.length - 1 - n; // each later piece keeps at least a frame
      const frames = after ? Math.min(rest - after, Math.max(1, Math.round((time * (r.right - r.left)) / length))) : rest;
      const made = { x: r.left, y: r.box.y + r.box.h * shape.top, w: r.right - r.left, h: r.box.h * shape.height, at, frames };
      at += frames;
      return made;
    });
  });
}
