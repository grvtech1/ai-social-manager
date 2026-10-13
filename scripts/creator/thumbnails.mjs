// Covers for a Short/Reel: his best frames from the original take (look/thumb_frames.py), each rendered in
// the chosen looks of src/media/thumbnail.js, plus a sheet to choose from at phone size.
//   node scripts/creator/thumbnails.mjs --out <new folder> --text "ChatGPT *bhool* gaya?" [--badge "1 FIX"]
//        [--prop chat|card|paper] [--looks pro,blast,depth,badge,bold,box] [--python <python with mediapipe>]
//        [--frames 2] [--fps 1] [--prefix 65] <take.mp4>[@from-to] ...
//   node scripts/creator/thumbnails.mjs --frames-from <earlier out folder> --out <new folder> --text "…"   (same frames)
// "*word*" = the word in the accent colour. The out folder must be new or empty: earlier deliveries are
// never overwritten. Use the original take, not an edited final: a cover never upscales his face.
// The "pro" look (the default first look) cuts him out with the app's own MODNet (src/media/matte-worker.mjs,
// on this PC) refined by look/thumb_cutout.py, and puts him on a designed background in the topic's colours,
// with a white sticker edge and the topic prop. It also asks the picker for a livelier face. "blast" and "depth"
// (src/media/thumb-looks.js) use the same cut-out: sunburst + ring + yellow slab, or the big word behind his head.
// The app makes the same covers from Studio → Cover (src/media/covers.js).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { LOOKS, proThumbnailSvg, thumbnailSvg } from '../../src/media/thumbnail.js';
import { EXCITING_LOOKS, excitingThumbnailSvg } from '../../src/media/thumb-looks.js';
import { PROP_NAMES } from '../../src/media/thumb-props.js';
import { svgToPng } from '../../src/media/slides.js';
import { locateFfmpeg } from '../../src/media/ffmpeg.js';
import { paths } from '../../src/config.js';
import { MATTE_MODEL } from '../../src/media/matte.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WORKER = path.join(HERE, '..', '..', 'src', 'media', 'matte-worker.mjs');
const SHEET_CELL = { w: 270, h: 480 }; // roughly a cover's size in YouTube search on a phone
const ALL_LOOKS = ['pro', ...EXCITING_LOOKS, ...LOOKS];
const CUTOUT_LOOKS = new Set(['pro', ...EXCITING_LOOKS]);
const MATTE_SIZE = { width: 512, height: 896 }; // MODNet's own scale (multiples of 32), refined at full size

const { values: opt, positionals: specs } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: 'string' },
    text: { type: 'string' },
    badge: { type: 'string', default: '' },
    prop: { type: 'string', default: '' },
    looks: { type: 'string', default: 'pro,blast,depth' },
    python: { type: 'string', default: 'python' },
    frames: { type: 'string', default: '2' },
    fps: { type: 'string', default: '1' },
    prefix: { type: 'string', default: 'cover' },
    'frames-from': { type: 'string' },
  },
});
const looks = opt.looks.split(',').map((s) => s.trim()).filter(Boolean);
const usage = 'usage: thumbnails.mjs --out <new folder> --text "ChatGPT *bhool* gaya?" [--badge "1 FIX"] [--prop chat|card|paper] [--looks pro,blast,depth] [--python <exe>] [--frames 2] [--prefix 65] <take.mp4>[@from-to] ...';
if (!opt.out || !opt.text || (!specs.length && !opt['frames-from'])) {
  console.error(usage);
  process.exit(2);
}
const badLook = looks.find((l) => !ALL_LOOKS.includes(l));
if (badLook || !looks.length) {
  console.error(`unknown look "${badLook}" (use ${ALL_LOOKS.join(', ')})`);
  process.exit(2);
}
if (opt.prop && !PROP_NAMES.includes(opt.prop)) {
  console.error(`unknown prop "${opt.prop}" (use ${PROP_NAMES.join(', ')})`);
  process.exit(2);
}
const out = path.resolve(opt.out);
// The prefix names files inside `out`; directory parts would write outside the overwrite guard.
const prefix = path.basename(opt.prefix);
// Only an empty frames/ folder left by a failed attempt counts as empty.
const emptyDir = (p) => fs.statSync(p).isDirectory() && !fs.readdirSync(p).length;
const leftovers = fs.existsSync(out) ? fs.readdirSync(out).filter((n) => !(n === 'frames' && emptyDir(path.join(out, n)))) : [];
if (leftovers.length) {
  console.error(`${out} is not empty: choose a new folder (earlier deliveries are never overwritten)`);
  process.exit(2);
}
fs.mkdirSync(path.join(out, 'frames'), { recursive: true });
const wanted = Math.max(1, Math.min(4, Number(opt.frames) || 2));

function run(cmd, args, input = undefined) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, input, windowsHide: true });
  if (r.status !== 0) {
    // r.error = the program could not start at all (e.g. not found); stderr is then empty.
    console.error(`${path.basename(cmd)} failed (${r.status}): ${r.error ? `${r.error.message} ` : ''}${(r.stderr || r.stdout || '').slice(-1500)}`);
    process.exit(1);
  }
  return r.stdout;
}

function pickFrames() {
  const { ffmpeg, ffprobe } = locateFfmpeg();
  const args = ['-I', path.join(HERE, 'look', 'thumb_frames.py'), path.join(out, 'frames'), ...specs, '--top', String(wanted), '--fps', String(Number(opt.fps) || 1), '--ffmpeg', ffmpeg, '--ffprobe', ffprobe];
  if (looks.some((l) => CUTOUT_LOOKS.has(l))) args.push('--expressive');
  const picked = JSON.parse(run(opt.python, args).trim().split('\n').at(-1));
  fs.writeFileSync(path.join(out, 'frames', 'frames.json'), JSON.stringify(picked, null, 1));
  return picked;
}

/** His cut-out for one frame: MODNet (the app's worker) on a 2-frame lossless clip of the still, refined at full size. */
function cutoutOf(still, i) {
  const dir = path.join(out, 'cutout');
  fs.mkdirSync(dir, { recursive: true });
  const { ffmpeg } = locateFfmpeg();
  const clip = path.join(dir, `still_${i + 1}.mkv`);
  const matte = path.join(dir, `matte_${i + 1}.mkv`);
  const mattePng = path.join(dir, `matte_${i + 1}.png`);
  run(ffmpeg, ['-v', 'error', '-y', '-loop', '1', '-i', still.file, '-t', '2', '-r', '1', '-c:v', 'libx264rgb', '-qp', '0', clip]);
  const said = run(process.execPath, [WORKER], JSON.stringify({ cacheDir: paths.models, model: MATTE_MODEL, ffmpeg, video: clip, out: matte, fps: 1, ...MATTE_SIZE }));
  if (!/"event":"done","frames":[1-9]/.test(said)) {
    console.error(`the cut-out made no frame: ${said.slice(-500)}`);
    process.exit(1);
  }
  run(ffmpeg, ['-v', 'error', '-y', '-i', matte, '-frames:v', '1', mattePng]);
  const r = JSON.parse(run(opt.python, ['-I', path.join(HERE, 'look', 'thumb_cutout.py'), still.file, mattePng, dir]).trim().split('\n').at(-1));
  // Hair touching the top of the frame: the exciting looks then keep him where he is (moving shows a flat cut).
  return { file: r.cutout, outline: r.outline, edges: r.edges, topTouch: Array.isArray(r.bbox) && r.bbox[1] <= 3 };
}

function framesFrom(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(path.resolve(dir), 'frames', 'frames.json'), 'utf8'));
  } catch (err) {
    console.error(`--frames-from: cannot read frames/frames.json in ${dir}: ${err.message}`);
    process.exit(2);
  }
}
const stills = opt['frames-from'] ? framesFrom(opt['frames-from']) : pickFrames();
// Every run keeps the frames it used, so its folder can feed the next --frames-from too.
if (opt['frames-from']) fs.writeFileSync(path.join(out, 'frames', 'frames.json'), JSON.stringify(stills, null, 1));

const made = [];
stills.forEach((still, i) => {
  const cut = looks.some((l) => CUTOUT_LOOKS.has(l)) ? cutoutOf(still, i) : null;
  looks.forEach((look, j) => {
    const { svg, issues } = look === 'pro'
      ? proThumbnailSvg({ still, cutout: cut, line: opt.text, badge: opt.badge, prop: opt.prop })
      : EXCITING_LOOKS.includes(look)
        ? excitingThumbnailSvg({ still: { ...still, topTouch: cut.topTouch }, cutout: cut, line: opt.text, badge: opt.badge, prop: opt.prop, look })
        : thumbnailSvg({ still, line: opt.text, look, badge: opt.badge });
    const file = path.join(out, `${prefix}-COVER-${i + 1}${'ABCDEF'[j]}-${look}.png`);
    fs.writeFileSync(file, svgToPng(svg));
    made.push({ file, look, frame: `${still.take} @ ${still.t}s`, issues, edges: cut?.edges ?? null });
  });
});

// The choice sheet: every cover at phone-search size, labelled 1A, 1B, …
const cols = looks.length;
const rows = stills.length;
const label = 34;
const cells = made.map((m, k) => {
  const x = (k % cols) * (SHEET_CELL.w + 12) + 12;
  const y = Math.floor(k / cols) * (SHEET_CELL.h + label + 12) + 12;
  const b64 = fs.readFileSync(m.file).toString('base64');
  const tag = path.basename(m.file).split('-COVER-')[1].replace('.png', '');
  return `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${SHEET_CELL.w}" height="${SHEET_CELL.h}"/><text x="${x + 6}" y="${y + SHEET_CELL.h + 26}" font-family="Inter" font-size="22" font-weight="700" fill="#fff">${tag}</text>`;
}).join('');
const sw = cols * (SHEET_CELL.w + 12) + 12;
const sh = rows * (SHEET_CELL.h + label + 12) + 12;
fs.writeFileSync(path.join(out, `${prefix}-COVERS-sheet-phone-size.png`), svgToPng(`<svg xmlns="http://www.w3.org/2000/svg" width="${sw}" height="${sh}"><rect width="100%" height="100%" fill="#202124"/>${cells}</svg>`));
console.log(JSON.stringify({ out, frames: stills.map((s) => ({ take: s.take, t: s.t, eyesOpen: s.eyes_open, gaze: s.gaze })), covers: made.map((m) => ({ file: path.basename(m.file), issues: m.issues, edges: m.edges })) }, null, 1));
