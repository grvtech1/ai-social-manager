// His look (editor plan Phase 3, his decision 1): the light polish he approved on review 104, done by ffmpeg alone,
// inside the presenter encode (no extra encode). One luma curve, fitted to each clip, lifts the face's tones and eases
// a bright wall's: on 104's frames the face went from 111 to 124 and the wall from 179 to 173 (studio-range luma), and
// this curve lands within 1-2 of that (AI-PopUp-work/rechecks/look/fit2.mjs). Then a touch of warmth, a little
// vibrance, sharpening on luma only and a light denoise. Nothing is generated, restored or upscaled (the "Look" rule in
// CLAUDE.md). 104's deeper look, the wall softly blurred behind him, is the "depth" look (depth.js): this polish on him
// inside a clip whose room his matte lets it blur.
import { ffmpeg } from './ffmpeg.js';

// Part of the render fingerprint: a changed recipe renders again.
export const LOOK_VERSION = 1;

const studio = (y) => (y - 16) / 219;
// The face's point on the curve at 1.19x its mean luma gives the face +11% (as approved: the curve moves a face's
// pixels around its mean less than its mean); never past 150, a face already that bright is left as it is.
const FACE_POINT = 1.19;
const FACE_MAX = 150;
// A background brighter than the face by this much (his light wall) is eased to 0.972x; a darker one is left alone.
const WALL_ABOVE_FACE = 20;
const WALL_POINT = 0.972;
// The brightest white a hair below clipping (a phone clip's blown highlights keep a little shape).
const TOP = 0.985;
const DENOISE = 'hqdn3d=1.5:1.5:3:3';
const WARMTH = 'colorbalance=rm=0.02:bm=-0.02';
const VIBRANCE = 'vibrance=intensity=0.08';
const SHARPEN = 'unsharp=5:5:0.5:5:5:0';

/** Fritsch–Carlson monotone cubic through [[x, y], ...] (x and y rising): tangents that never overshoot. */
function tangents(points) {
  const n = points.length;
  const d = points.slice(0, -1).map(([x0, y0], i) => (points[i + 1][1] - y0) / (points[i + 1][0] - x0));
  const m = points.map((_, i) => (i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2));
  // Interval by interval, as the method is defined: a tangent pair too steep for its interval is scaled back.
  for (let i = 0; i < n - 1; i += 1) {
    if (!d[i]) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[i] = t * a * d[i];
      m[i + 1] = t * b * d[i];
    }
  }
  return m;
}

/** The curve as an ffmpeg expression of X (0..1): one Hermite segment per pair of points. */
function curveExpr(points) {
  const m = tangents(points);
  const f = (v) => v.toFixed(5);
  const seg = (i) => {
    const [x0, y0] = points[i];
    const [x1, y1] = points[i + 1];
    const h = x1 - x0;
    const t = `((X-${f(x0)})/${f(h)})`;
    return `(${f(y0)}*(2*pow(${t},3)-3*pow(${t},2)+1)+${f(h * m[i])}*(pow(${t},3)-2*pow(${t},2)+${t})+${f(y1)}*(3*pow(${t},2)-2*pow(${t},3))+${f(h * m[i + 1])}*(pow(${t},3)-pow(${t},2)))`;
  };
  let expr = seg(points.length - 2);
  for (let i = points.length - 3; i >= 0; i -= 1) expr = `if(lt(X,${f(points[i + 1][0])}),${seg(i)},${expr})`;
  return expr;
}

/** The value of the same curve in JS (for tests and checks). */
export function curveAt(points, x) {
  const m = tangents(points);
  // The segment holding x (as the expression's if-chain picks it); the last one from its start to 1 inclusive.
  const k = points.findIndex((p, j) => j < points.length - 1 && x < points[j + 1][0]);
  const i = k < 0 ? points.length - 2 : k;
  const [x0, y0] = points[i];
  const [x1, y1] = points[i + 1];
  const h = x1 - x0;
  const t = (x - x0) / h;
  return y0 * (2 * t ** 3 - 3 * t ** 2 + 1) + h * m[i] * (t ** 3 - 2 * t ** 2 + t) + y1 * (3 * t ** 2 - 2 * t ** 3) + h * m[i + 1] * (t ** 3 - t ** 2);
}

/** The curve's points for a face and a background mean luma (studio range 16..235); null when it changes nothing. */
export function lookPoints({ face, background = null }) {
  if (!Number.isFinite(face) || face < 16 || face >= FACE_MAX) return null;
  const faceAt = [studio(face), studio(Math.min(face * FACE_POINT, FACE_MAX))];
  const points = [[0, 0], faceAt];
  const wall = Number.isFinite(background) && background > face + WALL_ABOVE_FACE ? [studio(background), studio(background * WALL_POINT)] : null;
  // The wall's point only where the curve can still rise through it (a wall just above the face is left out).
  if (wall && wall[1] > faceAt[1] && wall[0] < 0.99) points.push(wall);
  points.push([1, TOP]);
  return points;
}

/**
 * The ffmpeg filters of the look for a clip's measured face and background luma (studio range). Sharpening comes
 * before the curve: the curve's table ends in studio range, so a sharpened edge's overshoot is clipped there instead
 * of reaching the video as 0 or 255 (with no curve, a plain clip does it).
 */
export function lookFilter(measured = {}) {
  const points = lookPoints(measured);
  const curve = points
    ? `lutyuv=y='16+219*clip(st(0,clip((val-16)/219,0,1))*0+${curveExpr(points).replaceAll('X', 'ld(0)')},0,1)'`
    : "lutyuv=y='clip(val,16,235)'";
  return [DENOISE, SHARPEN, curve, WARMTH, VIBRANCE].join(',');
}

/**
 * Which look a video's presenter gets ('polish', 'depth' or 'original'): its own choice; a package without one is as
 * recorded (older videos stay).
 */
export const lookOf = (pkg) => (pkg?.presenter?.mode === 'camera' && pkg.presenter.background !== 'studio' ? pkg.presenter.look ?? 'original' : 'original');

const median = (xs) => {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null;
};

/** Mean luma of a region in frames taken every `step` seconds: [Y, ...]. */
async function regionLuma(file, frameFilter, region, step, cwd) {
  const vf = `select='isnan(prev_selected_t)+gte(t-prev_selected_t\\,${step})',${frameFilter},${region},signalstats,metadata=print:file=-`;
  const { stdout } = await ffmpeg(['-i', file, '-vf', vf, '-an', '-f', 'null', '-'], { cwd, timeoutMs: 5 * 60_000 });
  return [...stdout.matchAll(/lavfi\.signalstats\.YAVG=([\d.]+)/g)].map((m) => Number(m[1]));
}

/**
 * The face's and the background's luma in a clip of w×h (`frameFilter` brings its frames to studio range): the median
 * over frames every few seconds of a box round the face centre (`faceY`, 0–1 of the height, horizontally centred) and
 * of the band above the head. Measured on the clip as recorded, where the face is known to be: a crop that cannot
 * move the face (a clip already 1080×1920) would otherwise put the box on his beard (18 Oct 2026, a 6 Oct take read
 * 52 instead of his skin). { face, background } (background null when no band fits).
 */
export async function measureLook({ file, frameFilter, w, h, faceY, duration, cwd }) {
  const step = Math.max(1, Math.min(4, (duration ?? 30) / 9)).toFixed(2);
  const fy = Math.round(faceY * h);
  const box = { w: Math.round(w * 0.186), h: Math.round(h * 0.078) };
  const face = `crop=${box.w}:${box.h}:${Math.round((w - box.w) / 2)}:${Math.max(0, fy - Math.round(h * 0.04))}`;
  const bandTop = Math.round(h * 0.06);
  const bandBottom = fy - Math.round(h * 0.22);
  const band = bandBottom - bandTop >= h * 0.05 ? `crop=${Math.round(w * 0.8)}:${bandBottom - bandTop}:${Math.round(w * 0.1)}:${bandTop}` : null;
  const faceLuma = median(await regionLuma(file, frameFilter, face, step, cwd));
  const background = band ? median(await regionLuma(file, frameFilter, band, step, cwd)) : null;
  return { face: faceLuma, background };
}
