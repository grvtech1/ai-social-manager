// Black bars around the real picture: a phone used as a laptop webcam (Phone Link, DroidCam)
// sends a landscape 1280×720 frame with your upright picture in the middle. Measured once per
// clip; the render crops to the picture so the face is placed (and sharpened) from what is real.
import path from 'node:path';
import { ffmpeg } from './ffmpeg.js';
import { displaySize } from './split.js';

const SAMPLE_SECONDS = 8;
const MIN_BAR_SHARE = 0.06; // bars narrower than 6 % of the frame are a dark room edge, not bars
// A real picture inside bars has a camera's shape: from a tall phone (9:16 ≈ 0.56, allowing for
// rounding) to a wide 21:9 (≈ 2.4).
const CAMERA_ASPECT = { min: 0.45, max: 2.4 };

/**
 * The picture inside black bars: { x, y, w, h, iw, ih } in shown pixels, or null when the clip
 * has none. Measured over several frames (the union of what was lit), so a dark moment does not
 * shrink it.
 */
export async function activeArea(file) {
  const { iw, ih } = await displaySize(file);
  const { stderr } = await ffmpeg(['-t', String(SAMPLE_SECONDS), '-i', file, '-vf', 'fps=2,cropdetect=limit=24:round=2:reset=0', '-an', '-f', 'null', '-'], { timeoutMs: 2 * 60_000 });
  const crops = [...String(stderr).matchAll(/crop=(\d+):(\d+):(\d+):(\d+)/g)].map((m) => m.slice(1).map(Number));
  if (!crops.length) return null;
  const [w, h, x, y] = crops.at(-1);
  return barsFrom({ w, h, x, y, iw, ih });
}

/**
 * The measured crop as bars, or null when it is (nearly) the whole frame, not centred like bars,
 * or not shaped like a camera picture (a lit person in a dark room is narrower than any camera).
 */
export function barsFrom({ w, h, x, y, iw, ih }) {
  if (!(w > 0 && h > 0 && iw > 0 && ih > 0)) return null;
  const sideBars = (iw - w) / iw >= MIN_BAR_SHARE * 2 && Math.abs(x - (iw - w - x)) <= iw * 0.04;
  const topBars = (ih - h) / ih >= MIN_BAR_SHARE * 2 && Math.abs(y - (ih - h - y)) <= ih * 0.04;
  if (!sideBars && !topBars) return null;
  const even = (n) => Math.floor(n / 2) * 2;
  const area = { x: sideBars ? even(x) : 0, y: topBars ? even(y) : 0, w: sideBars ? even(w) : iw, h: topBars ? even(h) : ih, iw, ih };
  const aspect = area.w / area.h;
  return aspect >= CAMERA_ASPECT.min && aspect <= CAMERA_ASPECT.max ? area : null;
}

/** The clip cropped to its picture (sound kept as it is), written in `dir`. */
export async function cropToArea({ dir, file, area, name = 'presenter_active.mp4' }) {
  const out = path.join(dir, name);
  await ffmpeg(['-i', file, '-vf', `crop=${area.w}:${area.h}:${area.x}:${area.y}`, '-c:v', 'libx264', '-preset', 'superfast', '-crf', '14', '-pix_fmt', 'yuv420p', '-c:a', 'copy', out], { cwd: dir, timeoutMs: 20 * 60_000 });
  return out;
}
