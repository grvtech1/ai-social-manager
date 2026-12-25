// FFmpeg graph text for the camera effects. Pure. Input [0:v] is the part's own frames of the picture the video already shows
// (the presenter picture for a zoom, the joined picture for a whip); output [v] has the same size and the same number of frames.
// Motion blur: every frame is drawn `subSteps` times, at moments spread over half a frame (a 180 degree shutter), and averaged.
// Only the input's own pixels are used: nothing is mirrored, padded or painted.
import { FPS } from '../frames.js';

const SHUTTER = 0.5;
const num = (x) => Number(x.toFixed(4));

/** The moment (in frames) of sub-step `s` when each frame is drawn `k` times. */
const moment = (s, k) => `(floor(${s}/${k})+${SHUTTER}*((mod(${s},${k})+0.5)/${k}-0.5))`;
const upsample = (k) => `setpts=N/${FPS}/TB,fps=${FPS * k}`;
const average = (k) => `tmix=frames=${k},select='eq(mod(n,${k}),${k - 1})',setpts=N/${FPS}/TB,fps=${FPS}`; // the last fps: else the sub-step rate is written out again

/**
 * A punch-in around `face` (fractions of the picture): 1.00 on the first frame, `scale` from frame `peak` to frame
 * `holdEnd`, 1.00 again on the last frame.
 */
export function zoomGraph({ frames, scale, peak, holdEnd, face, subSteps = 6 }) {
  const t = moment('(on-1)', subSteps); // perspective counts its frames from 1
  const rise = `(${t}-0.5)/${num(peak - 0.75)}`;
  const fall = `(${num(frames - 1.5)}-${t})/${num(frames - 1.75 - holdEnd)}`;
  const z = `st(0,clip(min(${rise},${fall}),0,1));st(1,1+${num(scale - 1)}*ld(0)*ld(0)*(3-2*ld(0)));`;
  // the source rectangle: 1/z of the picture, placed so that the face stays where it is
  const x = `${num(face.x)}*W*(1-1/ld(1))`;
  const y = `${num(face.y)}*H*(1-1/ld(1))`;
  const corners = { x0: x, y0: y, x1: `${x}+W/ld(1)`, y1: y, x2: x, y2: `${y}+H/ld(1)`, x3: `${x}+W/ld(1)`, y3: `${y}+H/ld(1)` };
  const args = Object.entries(corners).map(([name, value]) => `${name}='${z}${value}'`).join(':');
  return `[0:v]${upsample(subSteps)},perspective=${args}:interpolation=cubic:eval=frame,${average(subSteps)}[v]`;
}

/**
 * The change of picture sits in the middle of the input: the first half is shot A, the second half shot B. A and B stand
 * side by side (A's last frame and B's first frame are held where a shot is not running) and a window slides from A to B.
 */
export function whipGraph({ frames, subSteps = 24 }) {
  const half = frames / 2;
  const eased = `st(0,clip((${moment('n', subSteps)}-0.5)/${frames - 2},0,1));2*floor(ow*ld(0)*ld(0)*(3-2*ld(0))/2)`;
  return `[0:v]setpts=N/${FPS}/TB,split[a][b];`
    + `[a]trim=end_frame=${half},tpad=stop_mode=clone:stop=${half}[held_a];`
    + `[b]trim=start_frame=${half},setpts=PTS-STARTPTS,tpad=start_mode=clone:start=${half}[held_b];`
    + `[held_a][held_b]hstack,${upsample(subSteps)},crop=w=iw/2:h=ih:x='${eased}':y=0,${average(subSteps)}[v]`;
}
