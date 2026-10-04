// Haze removal for washed-out camera clips. A smudged lens or a bright wall behind you lays a
// veil of light over the whole picture: blacks turn grey and colour drains away. The veil is
// measured in the clip itself (how far its darkest region sits above video black) and taken
// out again, which restores contrast and colour together. A clip with normal blacks is left
// untouched. Soft focus is not haze: no filter brings back detail the lens never recorded.
import { ffmpeg } from './ffmpeg.js';

const VIDEO_BLACK = 16;
const LUMA_RANGE = 219;

export const HAZE = Object.freeze({
  margin: 6, // codes of the measured veil left in, so real shadow detail is never clipped
  minOffset: 10, // a smaller veil than this is an ordinary picture
  maxOffset: 90,
  whiteRoom: 14, // highlights may rise this far before they clip
  maxGain: 1.7,
  maxGammaLift: 0.14,
  sampleFrames: 10,
});

/**
 * How dark the darkest region of the clip is (limited-range luma code, 16 = black): each
 * sampled frame is averaged down to 64×114 so noise and single pixels do not count, and the
 * median over the frames is taken. Returns NaN when nothing could be measured.
 */
export async function darkLevel(video) {
  const graph = `fps=1/2,scale=64:114:flags=area:out_range=tv:out_color_matrix=bt709,format=yuv420p,signalstats,metadata=print:key=lavfi.signalstats.YMIN:file=-`;
  const { stdout } = await ffmpeg(['-v', 'error', '-i', video, '-an', '-vf', graph, '-frames:v', String(HAZE.sampleFrames), '-f', 'null', '-'], { timeoutMs: 5 * 60_000 });
  const mins = [...stdout.matchAll(/YMIN=(\d+)/g)].map((m) => Number(m[1])).sort((a, b) => a - b);
  return mins.length ? mins[Math.floor((mins.length - 1) / 2)] : Number.NaN;
}

/** The correction for a measured dark level: { offset, gain, gamma }, or null for a normal clip. */
export function hazeLevels(dark) {
  if (!Number.isFinite(dark)) return null;
  const veil = dark - VIDEO_BLACK - HAZE.margin;
  if (veil < HAZE.minOffset) return null;
  const offset = Math.min(HAZE.maxOffset, Math.round(veil));
  const gain = Math.round(Math.min(HAZE.maxGain, LUMA_RANGE / (LUMA_RANGE - offset - HAZE.whiteRoom)) * 100) / 100;
  // Deeper blacks darken a backlit face; a small mid-tone lift keeps it readable.
  const gamma = Math.round((1 + Math.min(HAZE.maxGammaLift, offset / 500)) * 100) / 100;
  return { offset, gain, gamma };
}

/**
 * The FFmpeg filter that clears the haze (for limited-range YUV frames), or null for a normal
 * clip. Removing added light is "subtract, then stretch" on red, green and blue alike; in YUV
 * that is the same subtraction on luma and the same stretch on luma and both colour planes.
 */
export function hazeFilter(dark) {
  const lv = hazeLevels(dark);
  if (!lv) return null;
  const luma = `clip(${VIDEO_BLACK}+(val-${VIDEO_BLACK + lv.offset})*${lv.gain},16,235)`;
  const chroma = `clip(128+(val-128)*${lv.gain},16,240)`;
  return `lutyuv=y='${luma}':u='${chroma}':v='${chroma}',eq=gamma=${lv.gamma}`;
}
