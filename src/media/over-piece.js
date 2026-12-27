// One picture or clip over his words as a piece of the video: 1080x1920, exactly its frames, no sound, nothing see-through.
//   full   it fills the picture.
//   above  it stands in the upper part and he below: the app's own half picture with the clip on top (slides.js splitFrame).
//   print  he stays as he is, and it hangs as a paper print in the free space above his head.
// A clip plays as it is and holds its last picture when it is shorter than the words. A picture grows very slowly.
import fs from 'node:fs';
import path from 'node:path';
import { invalid } from '../core/errors.js';
import { BT709, readColours, TO_BT709 } from './encoder.js';
import { ffmpeg, locateFfmpeg, probe, runBinary } from './ffmpeg.js';
import { svgToPngAsync } from './slides.js';
import { coverCrop, displaySize, fitOverFill, SEG } from './split.js';

const FPS = 30;
const [W, H] = [1080, 1920];
const GROW = 0.035; // the app's slow zoom (render.js motionFilter)
// The most of a file that filling the box may cut away: a phone's own 20:9 picture fills the video, a square one is shown whole.
const MOST_CUT = 0.22;
// Taller than this (a captured page): its top is shown at full width, whole it would be a thin strip.
const PAGE_TALL = 2.4;
const PAPER = '#F7F2E6';
const EDGE = 22; // px of paper round the print
const TURN = -2; // degrees: as a print lies on a desk
const TALLEST_PRINT = 0.8; // width : height; a taller file is cut to it, or the print would be a stamp
const PRINT_FOCUS = 0.3; // what stays of a taller file: its upper part, where a face or the head of a page is
const even = (n) => 2 * Math.round(n / 2);
const rad = (Math.abs(TURN) * Math.PI) / 180;
const [COS, SIN] = [Math.cos(rad), Math.sin(rad)];

/** The size of a file as it is shown. A phone stores a photo sideways and says so in the photo itself, which only a decoded picture tells. */
export async function shownSize(file, moving) {
  if (moving) return displaySize(file);
  const { stdout } = await runBinary(locateFfmpeg().ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-read_intervals', '%+#1', '-show_entries', 'frame=width,height:frame_side_data=rotation', '-of', 'json', file], { timeoutMs: 60_000 });
  const [frame] = JSON.parse(stdout).frames ?? [];
  if (!frame) throw invalid(`This picture could not be read (${path.basename(file)}). Choose another one.`);
  const turned = Math.abs(Number(frame.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0)) % 180 === 90;
  return turned ? { iw: frame.height, ih: frame.width } : { iw: frame.width, ih: frame.height };
}

/**
 * How a file of iw x ih fills w x h: { fit: true } whole over a soft fill of itself, or { fit: false, focus } cut to fill it,
 * round `focus` of its height. `whole`: never cut (an AI picture carries its maker's mark in a corner).
 */
export function fillOf({ iw, ih }, { w, h }, whole = false) {
  const [file, box] = [iw / ih, w / h];
  if (!whole && 1 / file > PAGE_TALL && file < box) return { fit: false, focus: 0 };
  const cut = 1 - Math.min(file / box, box / file);
  return whole || cut > MOST_CUT ? { fit: true } : { fit: false, focus: 0.5 };
}

/** The print in `zone` (the free space above his head): { hole, x, y } the picture's window and the centre of the print. As large as it fits turned. */
export function printOf(zone, { iw, ih }, whole = false) {
  const shape = whole ? iw / ih : Math.max(TALLEST_PRINT, iw / ih);
  const edge = 2 * EDGE * (COS + SIN);
  const w = Math.min((zone.w - edge) / (COS + SIN / shape), (zone.h - edge) / (SIN + COS / shape));
  return { hole: { w: even(w), h: even(w / shape) }, x: zone.x + zone.w / 2, y: zone.y + zone.h / 2 };
}

/** The paper of the print with its soft shadow, and nothing where the picture is. The whole video's size, so it is laid at 0,0. */
export function printPaperSvg({ hole, x, y }) {
  const [w, h] = [hole.w + 2 * EDGE, hole.h + 2 * EDGE];
  const sheet = (dy, more) => `<rect x="${x - w / 2}" y="${y - h / 2 + dy}" width="${w}" height="${h}" rx="2" ${more}/>`;
  const blur = (id, size) => `<filter id="${id}" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="${size}"/></filter>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">`
    + `<defs>${blur('near', 5)}${blur('soft', 22)}`
    + `<mask id="open"><rect width="${W}" height="${H}" fill="#fff"/><rect x="${x - hole.w / 2 + 1}" y="${y - hole.h / 2 + 1}" width="${hole.w - 2}" height="${hole.h - 2}" fill="#000" transform="rotate(${TURN} ${x} ${y})"/></mask></defs>`
    + `<g mask="url(#open)"><g transform="rotate(${TURN} ${x} ${y})">${sheet(20, 'fill="#1c140c" fill-opacity="0.42" filter="url(#soft)"')}${sheet(4, 'fill="#1c140c" fill-opacity="0.3" filter="url(#near)"')}${sheet(0, `fill="${PAPER}" stroke="#7a6a52" stroke-opacity="0.35" stroke-width="1.5"`)}</g></g></svg>`;
}

/** Grows by GROW over `frames`, round the middle. Not zoompan: it moves by whole pixels, and a still picture trembles by one (measured 27 Dec; here 0.03 px). */
function grow(frames) {
  const [x, y] = ['W', 'H'].map((side) => `${side}*(1-1/(1+${GROW}*on/${frames}))/2`);
  return `perspective=x0='${x}':y0='${y}':x1='W-${x}':y1='${y}':x2='${x}':y2='H-${y}':x3='W-${x}':y3='H-${y}':interpolation=cubic:sense=source:eval=frame`;
}

/** A drawn PNG in the colours of the video, still see-through. */
const SEEN_THROUGH = 'format=rgba,scale=out_range=tv:out_color_matrix=bt709,format=yuva420p';
const SEE_THROUGH = /^(rgba|bgra|argb|abgr|ya\d|pal8|gbrap|yuva)/;
/** A picture with see-through parts (a logo) lies on paper: without it they would come out black. */
const onPaper = (pix) => (SEE_THROUGH.test(pix ?? '') ? `format=rgba,split=2[pic][und];[und]drawbox=x=0:y=0:w=iw:h=ih:color=0x${PAPER.slice(1)}@1:t=fill:replace=1[sheet];[sheet][pic]overlay=format=rgb,` : '');

/** Input 0, the file, as a w x h stream of `frames` frames from 0 on, in the colours of the video. `fill`: how it fills that (fillOf). */
function fileGraph({ probed, fill: { fit, focus }, w, h, moving, frames }) {
  const pix = probed.streams.find((s) => s.codec_type === 'video')?.pix_fmt;
  // square pixels first, or the picture would be stretched
  const read = `${readColours(probed)}${moving ? '' : onPaper(pix)}scale=w=iw*sar:h=ih,setsar=1,${TO_BT709}`;
  if (moving) {
    // start_time: with an uneven clip (a phone records its screen only when it changes) the picture that is up at that second, as the player shows it
    return `[0:v]fps=${FPS}:start_time=0,${read},${fit ? fitOverFill(w, h) : coverCrop(w, h, focus)},setsar=1,tpad=stop_mode=clone:stop_duration=${(frames / FPS + 1).toFixed(3)}`;
  }
  // shown whole, it starts a little smaller and has just its full width when it has grown: no edge of it is cut
  return `[0:v]${read},${fit ? fitOverFill(w, h, '', 1 / (1 + GROW)) : coverCrop(w, h, focus)},setsar=1,format=yuv420p,loop=loop=${frames - 1}:size=1:start=0,settb=1/${FPS},setpts=N,${grow(frames)}`;
}

/** Where a clip starts to be read: never past its last picture, which then stays. */
function startOf(probed, from) {
  const seconds = Number(probed.streams.find((s) => s.codec_type === 'video')?.duration ?? probed.format?.duration);
  return Number.isFinite(seconds) ? Math.max(0, Math.min(from, seconds - 0.1)) : from;
}

/**
 * Makes one piece. file, moving, whole; place; frames; from: the clip's second to start at (a clip); tag: the "AI-generated"
 * label { file, x, y }; for `above` and `print` the talk: him, his picture for that place (the lower half alone, or the whole
 * frame) and at, his frame under the first one; half (splitFrame with the clip on top); zone (insertCardBox). Returns the file.
 */
export async function encodeOver({ dir, out, file, moving, whole = false, place, frames, from = 0, tag = null, him = null, at = 0, half = null, zone = null, signal }) {
  const probed = await probe(file);
  const size = await shownSize(file, moving);
  const start = moving ? startOf(probed, from) : 0;
  const inputs = [...(start > 0 ? ['-noaccurate_seek', '-ss', start.toFixed(3)] : []), '-i', file];
  if (place !== 'full') inputs.push(...(at > 0 ? ['-ss', ((at - 0.5) / FPS).toFixed(4)] : []), '-i', him);
  const you = `[1:v]setpts=PTS-STARTPTS,trim=end_frame=${frames},setsar=1[you]`;
  const fileIn = (w, h, fill = fillOf(size, { w, h }, whole)) => fileGraph({ probed, fill, w, h, moving, frames });
  const graph = [];
  let mark = tag;
  if (place === 'above') {
    const { clipH, seamY, seamBand, x, top } = half;
    graph.push(
      `${fileIn(W, clipH)},drawbox=x=0:y=${clipH - seamBand}:w=iw:h=${seamBand}:color=black@0.35:t=fill[up]`,
      you,
      `[up][you]vstack=inputs=2,drawbox=x=0:y=${seamY - 3}:w=iw:h=6:color=white@0.22:t=fill[made]`,
    );
    mark = { x, y: top + 16 };
  } else if (place === 'print') {
    const print = printOf(zone, size, whole);
    const [w, h] = [print.hole.w + 4, print.hole.h + 4]; // a little under the paper on each side
    const [tw, th] = [even(w * COS + h * SIN) + 2, even(w * SIN + h * COS) + 2];
    const paper = path.join(dir, out.replace(/\.mp4$/, '.png'));
    fs.writeFileSync(paper, await svgToPngAsync(printPaperSvg(print)));
    inputs.push('-i', paper);
    graph.push(
      `${fileIn(w, h, { fit: false, focus: PRINT_FOCUS })},format=yuva420p,rotate=a=${((TURN * Math.PI) / 180).toFixed(5)}:ow=${tw}:oh=${th}:c=none[turned]`,
      `[2:v]${SEEN_THROUGH}[paper]`,
      you,
      `[you][turned]overlay=${even(print.x - tw / 2)}:${even(print.y - th / 2)}[hung]`,
      '[hung][paper]overlay=0:0[made]',
    );
    mark = { x: Math.round(print.x - print.hole.w / 2 + 14), y: Math.round(print.y + print.hole.h / 2 - 74) };
  } else {
    graph.push(`${fileIn(W, H)}[made]`);
  }
  if (tag) {
    graph.push(`[${inputs.filter((x) => x === '-i').length}:v]${SEEN_THROUGH}[tag]`, `[made][tag]overlay=${mark.x}:${mark.y}[labelled]`);
    inputs.push('-i', tag.file);
  }
  const last = `[${tag ? 'labelled' : 'made'}]${TO_BT709},${BT709}[v]`;
  await ffmpeg([...inputs, '-filter_complex', [...graph, last].join(';'), '-map', '[v]', ...SEG, '-frames:v', String(frames), out], { cwd: dir, timeoutMs: 10 * 60_000, signal });
  return path.join(dir, out);
}
