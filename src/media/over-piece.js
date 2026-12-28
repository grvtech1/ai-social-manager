// One picture or clip over his words as a piece of the video: 1080x1920, exactly its frames, no sound, nothing see-through.
//   full   it fills the picture.
//   above  it stands in the upper part and he below: the app's own half picture with the clip on top (slides.js splitFrame).
//          A picture too tall for that part is as wide as the video and goes down once (over.shape.js fillAbove).
//   print  he stays as he is, and it hangs as a paper print in the free space above his head.
// A clip plays as it is and holds its last picture when it is shorter than the words. A picture grows very slowly.
import fs from 'node:fs';
import path from 'node:path';
import { BAR, boxAbove, COS, EDGE, fillAbove, fillOf, GROW, MIRROR_SIDE, PAPER, PRINT_FOCUS, printOf, seamFor, SIN, sizeAt, SLIDE, SOFT_SIDE, TURN, WASH } from '../../public/v5/features/edit/over.shape.js';
import { invalid } from '../core/errors.js';
import { BT709, readColours, TO_BT709 } from './encoder.js';
import { ffmpeg, locateFfmpeg, probe, runBinary } from './ffmpeg.js';
import { svgToPngAsync } from './slides.js';
import { coverCrop, displaySize, SEG } from './split.js';

const FPS = 30;
const [W, H] = [1080, 1920];
const even = (n) => 2 * Math.round(n / 2);

/** The size of a file as it is shown. A phone stores a photo sideways and says so in the photo itself, which only a decoded picture tells. */
export async function shownSize(file, moving) {
  if (moving) return displaySize(file);
  const { stdout } = await runBinary(locateFfmpeg().ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-read_intervals', '%+#1', '-show_entries', 'frame=width,height:frame_side_data=rotation', '-of', 'json', file], { timeoutMs: 60_000 });
  const [frame] = JSON.parse(stdout).frames ?? [];
  if (!frame) throw invalid(`This picture could not be read (${path.basename(file)}). Choose another one.`);
  const turned = Math.abs(Number(frame.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0)) % 180 === 90;
  return turned ? { iw: frame.height, ih: frame.width } : { iw: frame.width, ih: frame.height };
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

/** Goes down its `way` once, as fillAbove says of its second `at`, in a stream that shows all of it; `since`: the frames of it before the first one here. */
function goDown({ way, rest, moves }, since) {
  const y = `${way}*(3-2*st(0,clip(((on-1+${since})/${FPS}-${rest})/${moves},0,1)))*ld(0)*ld(0)`;
  return `perspective=x0=0:y0='${y}':x1=W:y1='${y}':x2=0:y2='H+${y}':x3=W:y3='H+${y}':interpolation=cubic:sense=source:eval=frame`;
}

/** A drawn PNG in the colours of the video, still see-through. */
const SEEN_THROUGH = 'format=rgba,scale=out_range=tv:out_color_matrix=bt709,format=yuva420p';
const SEE_THROUGH = /^(rgba|bgra|argb|abgr|ya\d|pal8|gbrap|yuva)/;
/** A picture with see-through parts (a logo) lies on paper: without it they would come out black. */
const onPaper = (pix) => (SEE_THROUGH.test(pix ?? '') ? `format=rgba,split=2[pic][und];[und]drawbox=x=0:y=0:w=iw:h=ih:color=0x${PAPER.slice(1)}@1:t=fill:replace=1[sheet];[sheet][pic]overlay=format=rgb,` : '');

/** The whole file over a wash of its own colours, as large as fits in `box` of w x h (all of it without one). `share`: of that size, while it has not grown yet round the middle. */
function overWash(w, h, { share = 1, box = { y: 0, w, h } } = {}) {
  const middle = h / 2 + (box.y + box.h / 2 - h / 2) * share;
  const light = (v, zero) => `${v}=(val-${zero})*${1 - WASH.dark}+${zero}`;
  return `split=2[own][back];[back]format=yuv444p,${coverCrop(WASH.w, even((WASH.w * h) / w), 0.5)},scale=${w}:${h}:flags=bicubic,lutyuv=${light('y', 16)}:${light('u', 128)}:${light('v', 128)}[wash];`
    + `[own]scale=${Math.round(box.w * share)}:${Math.round(box.h * share)}:force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2[whole];[wash][whole]overlay=(W-w)/2:${middle.toFixed(1)}-h/2`;
}

/** Input 0, the file, as a w x h stream of `frames` frames from 0 on, in the colours of the video. `fill`: how it fills that (fillOf, fillAbove); `box`: where a whole one stands (boxAbove). */
function fileGraph({ probed, fill: { fit, focus, glide }, w, h, box, moving, frames, since }) {
  const pix = probed.streams.find((s) => s.codec_type === 'video')?.pix_fmt;
  // square pixels first, or the picture would be stretched
  const read = `${readColours(probed)}${moving ? '' : onPaper(pix)}scale=w=iw*sar:h=ih,setsar=1,${TO_BT709}`;
  if (moving) {
    // start_time: with an uneven clip (a phone records its screen only when it changes) the picture that is up at that second, as the player shows it
    return `[0:v]fps=${FPS}:start_time=0,${read},${fit ? overWash(w, h, { box }) : coverCrop(w, h, focus)},setsar=1,tpad=stop_mode=clone:stop_duration=${(frames / FPS + 1).toFixed(3)}`;
  }
  // shown whole, it starts a little smaller and has just its full width when it has grown: no edge of it is cut
  const filled = fit ? overWash(w, h, { share: 1 / (1 + GROW), box }) : glide ? coverCrop(w, even(h + glide.way), 0) : coverCrop(w, h, focus);
  return `[0:v]${read},${filled},setsar=1,format=yuv420p,loop=loop=${frames - 1}:size=1:start=0,settb=1/${FPS},setpts=N,${glide ? `${goDown(glide, since)},crop=${w}:${h}:0:0` : grow(frames)}`;
}

/** Where a clip starts to be read: never past its last picture, which then stays. */
function startOf(probed, from) {
  const seconds = Number(probed.streams.find((s) => s.codec_type === 'video')?.duration ?? probed.format?.duration);
  return Number.isFinite(seconds) ? Math.max(0, Math.min(from, seconds - 0.1)) : from;
}

/** His whole picture at `scale` in the middle of the video's width; at its sides, which are free then, his wall goes on, softly (MIRROR_SIDE). */
function smaller(scale) {
  const { side, w, h } = sizeAt(scale);
  if (!side) return '';
  const part = side + 8;
  const wide = Math.max(128, 64 * Math.ceil(part / 64)); // gblur can spoil the colours of a picture of a few columns: at 20 of them on one computer and not on another
  const filled = `,scale=${w}:${h},pad=${W}:${h}:${side}:0,fillborders=left=${side}:right=${side}:mode=${side > MIRROR_SIDE ? 'smear' : 'mirror'}`;
  return side < SOFT_SIDE ? filled : `${filled},split=3[mid][l0][r0];[l0]crop=${wide}:${h}:0:0,gblur=14,crop=${part}:${h}:0:0[l];[r0]crop=${wide}:${h}:${W - wide}:0,gblur=14,crop=${part}:${h}:${wide - part}:0[r];`
    + `[mid][l]overlay=0:0[ml];[ml][r]overlay=${W - part}:0`;
}

/** slideAt for ffmpeg. The frame is read from its time: overlay and crop do not count their frames from the same number. */
function slideOf(frames, { arrives, leaves, rest = 0 }) {
  if (frames + rest < 3 * SLIDE || !(arrives || leaves)) return '1';
  const parts = [...(arrives ? [`(round(t*${FPS})+1)/${SLIDE}`] : []), ...(leaves ? [`(${frames + rest}-round(t*${FPS}))/${SLIDE}`] : [])];
  return `(1-pow(1-min(1,${parts.length > 1 ? `min(${parts})` : parts[0]}),3))`;
}

/**
 * Makes one piece. file, moving, whole; place; frames; from: the clip's second to start at (a clip); tag: the "AI-generated"
 * label { file, x, y }; for `above` and `print` the talk: him, his whole picture, and at, his frame under the first one;
 * half (over-captions.js halfOf) and slide ({ arrives, leaves, rest }: over.shape.js slideAt), or zone (insertCardBox). A piece that is
 * a part of a picture's words: since, the frames of them before it, and of, all of them. Returns the file.
 */
export async function encodeOver({ dir, out, file, moving, whole = false, place, frames, from = 0, tag = null, him = null, at = 0, half = null, slide = {}, zone = null, since = 0, of = frames, signal }) {
  const probed = await probe(file);
  const size = await shownSize(file, moving);
  const start = moving ? startOf(probed, from) : 0;
  const inputs = [...(start > 0 ? ['-noaccurate_seek', '-ss', start.toFixed(3)] : []), '-i', file];
  if (place !== 'full') inputs.push(...(at > 0 ? ['-ss', ((at - 0.5) / FPS).toFixed(4)] : []), '-i', him);
  const you = `[1:v]setpts=PTS-STARTPTS,trim=end_frame=${frames},setsar=1[you]`;
  const fileIn = (w, h, fill = fillOf(size, { w, h }, whole), box = undefined) => fileGraph({ probed, fill, w, h, box, moving, frames, since });
  const graph = [];
  let mark = tag;
  if (place === 'above') {
    const { seam, up, scale, y } = seamFor(half, size);
    // smaller, he cannot come down with the file: there is nothing of his picture under it yet
    const e = scale < 1 ? '1' : slideOf(frames, slide);
    graph.push(
      `${fileIn(W, up, fillAbove(size, { w: W, h: up }, { whole, moving, seconds: of / FPS }), boxAbove(size, up))},split=2[pic][all]`,
      // the caption's own rows: the colours of the file, darker, so nothing of it lies under the letters; enlarged in steps, since at one go ffmpeg leaves a hard edge between its two rows
      `[all]scale=${BAR.w}:${BAR.h}:flags=area,${[2, 4, 16].map((n) => `scale=${n * BAR.w}:${n * BAR.h}:flags=bilinear,`).join('')}scale=${W}:${seam - up}:flags=bilinear,drawbox=x=0:y=0:w=iw:h=ih:color=black@${BAR.dark}:t=fill,drawbox=x=0:y=ih-6:w=iw:h=6:color=white@0.22:t=fill[bar]`,
      '[pic][bar]vstack=inputs=2[up]',
      `[1:v]setpts=PTS-STARTPTS,trim=end_frame=${frames},setsar=1${smaller(scale)},pad=${W}:ih+${seam}:0:${seam},crop=${W}:${H}:0:'${seam}-${y}*${e}'[low]`,
      `[low][up]overlay=0:'${seam}*(${e}-1)'[made]`,
    );
    mark = { x: half.x, y: `'${half.top + 32}+${seam}*(${e}-1)'` };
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
