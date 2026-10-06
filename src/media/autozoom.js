// Zoom to the action in a screen recording: where the screen changes (a tap, a menu opening,
// typing), the picture eases in on that area and back out, the way an editor zooms a screen
// recording by hand. Measured from the differences between frames: no cursor data needed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ffmpeg, probe } from './ffmpeg.js';

const SAMPLE_FPS = 4;
const SAMPLE_W = 160;
const CHANGED = 24; // a pixel this much brighter or darker than in the frame before has changed
const MIN_AREA = 0.002; // a smaller change is a blinking cursor or a clock, not an action
const FULL_AREA = 0.45; // a change this big (a new screen) is shown whole
const MAX_ZOOM = 2.4;
const MARGIN = 1.7; // the zoomed view shows the changed area with this much room around it
const MIN_HOLD = 1.3; // seconds a view stays before the next move
const EASE = 0.35; // seconds a move takes

/**
 * The box around the changed pixels of one difference frame (w×h grey), ignoring the stray
 * 1 % at each edge (noise, a blinking cursor far away), or null when nothing changed.
 */
export function changedBox(diff, w, h) {
  const xs = [];
  const ys = [];
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) if (diff[y * w + x] >= CHANGED) { xs.push(x); ys.push(y); }
  if (xs.length < 3) return null;
  const pick = (arr, q) => [...arr].sort((a, b) => a - b)[Math.min(arr.length - 1, Math.max(0, Math.floor(q * (arr.length - 1))))];
  return { x1: pick(xs, 0.01) / w, x2: (pick(xs, 0.99) + 1) / w, y1: pick(ys, 0.01) / h, y2: (pick(ys, 0.99) + 1) / h };
}

/** Where the screen changed, sampled a few times a second: [{ t, x1, y1, x2, y2 }] (0–1, t in source seconds from `start`). */
export async function changeBoxes(file, { start = 0, seconds }) {
  const v = (await probe(file)).streams.find((s) => s.codec_type === 'video');
  const rot = Number(v?.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0);
  const [vw, vh] = Math.abs(rot) % 180 === 90 ? [v.height, v.width] : [v.width, v.height];
  const w = SAMPLE_W;
  const h = Math.max(2, Math.round((SAMPLE_W * vh) / vw / 2) * 2);
  const raw = path.join(os.tmpdir(), `asm-zoom-${process.pid}-${Date.now()}.gray`);
  try {
    await ffmpeg(['-ss', start.toFixed(3), '-t', seconds.toFixed(3), '-i', file, '-an',
      '-vf', `fps=${SAMPLE_FPS},scale=${w}:${h}:flags=area,format=gray,tblend=all_mode=difference`, '-f', 'rawvideo', raw], { timeoutMs: 5 * 60_000 });
    const data = fs.readFileSync(raw);
    const boxes = [];
    // Difference frame k compares sampled frames k and k+1: the change shows at the later one.
    for (let k = 0, f = 0; f + w * h <= data.length; k += 1, f += w * h) {
      const box = changedBox(data.subarray(f, f + w * h), w, h);
      if (box) boxes.push({ t: (k + 1) / SAMPLE_FPS, ...box });
    }
    return boxes;
  } finally {
    fs.rmSync(raw, { force: true });
  }
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * The views to show: [{ t, z, cx, cy }] in output seconds (a view holds from its t until the
 * next one; moves take EASE). z = 1 is the whole canvas. `fit` = the share of the canvas the
 * recording fills ({ x, y }: a tall phone recording in a wide area fills its height, not its
 * width), so a change is zoomed by the side it really fills.
 */
export function zoomPlan(boxes, { duration, speed = 1, fit = { x: 1, y: 1 } }) {
  const views = [{ t: 0, z: 1, cx: 0.5, cy: 0.5 }];
  for (const b of boxes) {
    const t = b.t / speed;
    if (t >= duration - MIN_HOLD) break;
    const w = b.x2 - b.x1;
    const h = b.y2 - b.y1;
    const area = w * h;
    if (area < MIN_AREA) continue;
    const target = area >= FULL_AREA
      ? { z: 1, cx: 0.5, cy: 0.5 }
      : { z: clamp(1 / Math.max(w * fit.x * MARGIN, h * fit.y * MARGIN, 1 / MAX_ZOOM), 1, MAX_ZOOM), cx: (b.x1 + b.x2) / 2, cy: (b.y1 + b.y2) / 2 };
    const last = views.at(-1);
    const near = Math.hypot(target.cx - last.cx, target.cy - last.cy) < 0.12 && Math.abs(target.z - last.z) / last.z < 0.25;
    if (near) continue;
    // A view stays at least MIN_HOLD before moving on (the eye needs time to find the spot).
    if (t - last.t < MIN_HOLD) continue;
    views.push({ t: Math.max(0.6, t - 0.15), ...target });
  }
  // Back to the whole screen at the end, so the point closes on its context.
  const last = views.at(-1);
  if (last.z > 1 && duration - last.t > MIN_HOLD + EASE) views.push({ t: duration - EASE - 0.2, z: 1, cx: 0.5, cy: 0.5 });
  return views.map((v) => ({ t: Math.round(v.t * 1000) / 1000, z: Math.round(v.z * 1000) / 1000, cx: Math.round(v.cx * 1000) / 1000, cy: Math.round(v.cy * 1000) / 1000 }));
}

/**
 * An FFmpeg expression of time `T` that eases between the views' values of `key` (each move
 * takes EASE seconds, smoothstep), for zoompan.
 */
export function viewExpr(views, key, T = 'T') {
  let expr = String(views.at(-1)[key]);
  for (let i = views.length - 1; i >= 1; i -= 1) {
    const a = views[i - 1][key];
    const b = views[i][key];
    const t0 = views[i].t;
    const p = `clip((${T}-${t0.toFixed(3)})/${EASE},0,1)`;
    const eased = `(${a}+(${b - a})*(${p})*(${p})*(3-2*(${p})))`;
    expr = `if(lt(${T},${(t0 + EASE).toFixed(3)}),${eased},${expr})`;
  }
  return `if(lt(${T},${views[1]?.t.toFixed(3) ?? '0'}),${views[0][key]},${expr})`;
}

/**
 * The zoompan filter for a recording laid on a padded canvas pw×ph (the recording fitted inside
 * at offset ox, oy with size fw×fh), output s = ow×oh. Views are in recording coordinates.
 */
export function zoomFilter(views, { pw, ph, ox, oy, fw, fh, ow, oh, fps = 30 }) {
  const T = `(on/${fps})`;
  const z = viewExpr(views, 'z', T);
  // The view's centre on the canvas; the window (iw/zoom wide) is kept inside the canvas.
  const cx = `(${ox}+${fw}*(${viewExpr(views, 'cx', T)}))`;
  const cy = `(${oy}+${fh}*(${viewExpr(views, 'cy', T)}))`;
  return `zoompan=z='${z}':x='clip(${cx}-iw/zoom/2,0,iw-iw/zoom)':y='clip(${cy}-ih/zoom/2,0,ih-ih/zoom)':d=1:s=${ow}x${oh}:fps=${fps}`;
}
