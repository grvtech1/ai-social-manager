// Covers made in the app (14 Oct): his best frames from the take behind a render, cut out and laid into the cover
// looks (pro, blast, depth), as candidates he chooses from in Studio → Cover. It runs as a job on this PC:
//   - the frame picker and the cut-out refiner are the Python scripts in scripts/creator/look (MediaPipe/OpenCV,
//     run by the Python named as pythonExe in data/local-tools.json);
//   - the cut-out itself is the app's own MODNet worker (matte-worker.mjs).
// Every run writes a new folder: nothing made earlier is replaced. His face stays the take's own pixels.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { locateFfmpeg, runBinary } from './ffmpeg.js';
import { svgToPngAsync } from './slides.js';
import { parseLine, proThumbnailSvg, thumbnailSvg } from './thumbnail.js';
import { coverCrops } from './cover-crops.js';
import { eyesCheck, numberCheck } from './cover-checks.js';
import { EXCITING_LOOKS, excitingThumbnailSvg } from './thumb-looks.js';
import { PROP_NAMES } from './thumb-props.js';
import { MATTE_MODEL } from './matte.js';
import { paths } from '../config.js';
import { locatePython } from '../core/local-tools.js';
import { insideDir } from '../core/safe-paths.js';
import { AppError } from '../core/errors.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LOOK_SCRIPTS = path.join(HERE, '..', '..', 'scripts', 'creator', 'look');
const WORKER = path.join(HERE, 'matte-worker.mjs');
export const COVER_LOOKS = Object.freeze(['pro', ...EXCITING_LOOKS]);
// Crops (one look, three pictures of one frame, no cut-out) are drawn in thumbnail.js's own 'bold' look: they are listed and chosen
// like any cover, but a request for looks never names it.
export const CROP_LOOK = 'bold';
export const KNOWN_LOOKS = Object.freeze([...COVER_LOOKS, CROP_LOOK]);
const MATTE_SIZE = Object.freeze({ width: 512, height: 896 }); // MODNet's own scale; refined at full size
const LETTERS = 'ABCD';
export const RUN_NAME = /^\d{8}T\d{6}Z(-\d+)?$/;
export const COVER_ID = /^[1-4][A-D]$/;
const bad = (message, hint = null) => new AppError('validation_failed', message, { status: 422, hint });

// Characters that are not text: XML refuses them (the whole run would fail), and a draft could carry them in.
const NOT_TEXT = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/** The request, checked: line (2–60 characters, "*word*" = accent), badge (≤ 14), prop, looks, frames (1–4). crops: true = one look, the three crops of each frame (one frame unless asked). */
export function coverRequest({ line, badge = '', prop = '', looks = COVER_LOOKS, frames, crops = false } = {}) {
  const text = String(line ?? '').replace(/\s+/g, ' ').trim();
  if (text.replace(/\*/g, '').length < 2 || text.length > 60 || !parseLine(text).length) throw bad('The cover line needs 2–60 characters', 'Mark the word to colour with *stars*, for example: ChatGPT *BHOOL* gaya?'); // hinglish-ok: Hinglish cover hook example in error message hint
  const tag = String(badge ?? '').trim();
  if (NOT_TEXT.test(text) || NOT_TEXT.test(tag)) throw bad('The cover line or badge has a character that is not text', 'Type the line again.');
  // "*baar baar*" would print its stars on the cover: the stars go around one word.
  if (parseLine(text).some((x) => x.w.includes('*'))) throw bad('Put the *stars* around one word', 'For example: ChatGPT ko baar baar *INTRO*?');
  if (tag.length > 14) throw bad('The badge is at most 14 characters (for example "1 FIX")');
  if (prop && !PROP_NAMES.includes(prop)) throw bad(`Unknown prop "${String(prop).slice(0, 20)}"`, `Use ${PROP_NAMES.join(', ')} or none.`);
  const cropped = crops === true;
  const list = cropped ? [CROP_LOOK] : [...new Set((Array.isArray(looks) ? looks : String(looks).split(',')).map((l) => String(l).trim()).filter(Boolean))];
  if (!list.length || (!cropped && list.some((l) => !COVER_LOOKS.includes(l)))) throw bad(`Looks are ${COVER_LOOKS.join(', ')}`);
  const n = Number(frames === undefined ? (cropped ? 1 : 3) : frames);
  if (!Number.isInteger(n) || n < 1 || n > 4) throw bad('Between 1 and 4 frames');
  return Object.freeze({ line: text, badge: cropped ? '' : tag, prop: cropped ? '' : prop || '', looks: Object.freeze(list), frames: n, ...(cropped ? { crops: true } : {}) });
}

/** The programs a run uses. Tests pass their own. */
export function defaultRunners() {
  const python = locatePython();
  const { ffmpeg, ffprobe } = locateFfmpeg();
  return {
    ffmpeg,
    ffprobe,
    python: (args) => runBinary(python, ['-I', ...args], { timeoutMs: 20 * 60_000 }),
    matte: (request) => runBinary(process.execPath, [WORKER], { input: JSON.stringify(request), timeoutMs: 15 * 60_000 }),
    exec: (bin, args) => runBinary(bin, args, { timeoutMs: 5 * 60_000 }),
  };
}

const lastJson = (stdout, what) => {
  try {
    return JSON.parse(String(stdout).trim().split('\n').at(-1));
  } catch {
    throw new AppError('cover_tool_failed', `${what} gave no result`, { hint: 'Check that the Python named as pythonExe has mediapipe and opencv-python.' });
  }
};

/** A new, empty run folder under <render dir>/covers. */
export function newRunDir(renderDir, now = new Date()) {
  const base = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const root = path.join(renderDir, 'covers');
  fs.mkdirSync(root, { recursive: true });
  for (let i = 0; i < 100; i += 1) {
    const name = i ? `${base}-${i}` : base;
    try {
      fs.mkdirSync(path.join(root, name));
      return { name, dir: path.join(root, name) };
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
  throw new AppError('cover_run_busy', 'Too many cover runs at the same moment');
}

/** A still frame with the video's look: written next to it, then put in its place (never half-written). */
async function polishStill(file, look, run) {
  const tmp = `${file}.look.png`;
  await run.exec(run.ffmpeg, ['-v', 'error', '-y', '-protocol_whitelist', 'file', '-i', file, '-vf', `scale=out_range=tv,format=yuv444p,${look}`, '-frames:v', '1', tmp]);
  fs.renameSync(tmp, file);
}

// His cut-out for one frame: MODNet on a 2-frame lossless clip of the still, refined at full size by thumb_cutout.py.
async function cutoutOf(still, i, dir, run) {
  const clip = path.join(dir, `still_${i + 1}.mkv`);
  const matte = path.join(dir, `matte_${i + 1}.mkv`);
  const mattePng = path.join(dir, `matte_${i + 1}.png`);
  // -protocol_whitelist file: FFmpeg only ever reads local files here (a path that is really a URL is refused).
  await run.exec(run.ffmpeg, ['-v', 'error', '-y', '-protocol_whitelist', 'file', '-loop', '1', '-i', still.file, '-t', '2', '-r', '1', '-c:v', 'libx264rgb', '-qp', '0', clip]);
  const said = (await run.matte({ cacheDir: paths.models, model: MATTE_MODEL, ffmpeg: run.ffmpeg, video: clip, out: matte, fps: 1, ...MATTE_SIZE })).stdout;
  if (!/"event":"done","frames":[1-9]/.test(said)) throw new AppError('cover_cutout_failed', 'The cut-out made no frame', { hint: 'Try again; if it repeats, check the cut-out model in Setup → Studio.' });
  await run.exec(run.ffmpeg, ['-v', 'error', '-y', '-protocol_whitelist', 'file', '-i', matte, '-frames:v', '1', mattePng]);
  const r = lastJson((await run.python([path.join(LOOK_SCRIPTS, 'thumb_cutout.py'), still.file, mattePng, dir])).stdout, 'The cut-out refiner');
  for (const f of [clip, matte]) fs.rmSync(f, { force: true });
  // Hair touching the top of the take: moving him down would show a flat cut (thumb-looks.js keeps him in place).
  return { file: r.cutout, outline: r.outline, edges: r.edges, topTouch: Array.isArray(r.bbox) && r.bbox[1] <= 3 };
}

// "AI avatar" on every cover made from an AI avatar clip (honest labels, CLAUDE.md), big enough to read at the size a
// phone shows a cover (14 Oct: a 30 px label was about 7 px on the phone).
const AI_TAG = '<g><rect x="56" y="246" width="372" height="98" rx="49" fill="#000000" fill-opacity="0.78" stroke="#FFFFFF" stroke-width="5"/>'
  + '<text x="242" y="313" text-anchor="middle" font-family="Inter" font-size="54" font-weight="800" fill="#FFFFFF">AI avatar</text></g>';
export const withAiTag = (svg) => svg.replace(/<\/svg>\s*$/, `${AI_TAG}</svg>`);

const PICK_EXTRA = 3; // the picker offers a few more moments than wanted, so weak ones can be left out
const MIN_GAP_S = 8;  // 14 Oct real run: picks 6 s apart were the same pose twice
// His whole head is in the frame: hair (about 3/4 of a face-height above the face centre) below the top edge.
export const wholeHead = (s) => s.face.cy - s.face.h * 0.75 >= 0;

/**
 * The `n` frames to use, in the picker's order of preference: whole-head frames first (14 Oct real run: the top pick
 * had his head cut at the top of the take), different moments (at least MIN_GAP_S apart), then whatever is left.
 */
export function chooseFrames(stills, n) {
  const picked = [];
  const apart = (s, gap) => picked.every((p) => p.take !== s.take || Math.abs(p.t - s.t) >= gap);
  const take = (s, gap) => {
    if (picked.length < n && !picked.includes(s) && apart(s, gap)) picked.push(s);
  };
  for (const s of stills) if (wholeHead(s)) take(s, MIN_GAP_S);
  for (const s of stills) take(s, MIN_GAP_S);
  for (const s of stills) take(s, 0);
  return picked;
}

/**
 * Make the candidates: frames from `take` (the original clip, never an edited final), each cut out and drawn in
 * every requested look. Writes PNGs + covers.json into `dir` and returns the manifest
 * { line, badge, prop, take, candidates: [{ id, file, look, t, issues, edges }] }.
 * With request.crops the frames are not cut out: each gets its three crops (see drawCrops). `checks` = { detector, claim } for the
 * eyes and number checks of the crops (none: both say they were not checked).
 */
export async function makeCovers({ take, takeName = null, dir, request, avatar = false, run = defaultRunners(), log = () => {}, look = null, checks = null }) {
  const req = coverRequest(request);
  if (!take || !fs.existsSync(take)) throw new AppError('cover_take_missing', 'The clip this video was made from is not on this PC any more', { hint: 'Upload the clip again in Studio → Layout & media, then make the covers.' });
  const framesDir = path.join(dir, 'frames');
  fs.mkdirSync(framesDir, { recursive: true });
  log(`finding his best ${req.frames} moment(s) in ${path.basename(take)}`);
  const args = [path.join(LOOK_SCRIPTS, 'thumb_frames.py'), framesDir, take, '--top', String(req.frames + PICK_EXTRA), '--fps', '1', '--expressive', '--ffmpeg', run.ffmpeg, '--ffprobe', run.ffprobe];
  const offered = lastJson((await run.python(args)).stdout, 'The frame picker');
  if (!Array.isArray(offered) || !offered.length) throw new AppError('cover_no_frames', 'No usable frame of his face was found in the clip', { hint: 'A clip where he faces the camera with his eyes open works best.' });
  const stills = chooseFrames(offered, req.frames);
  for (const s of offered) if (!stills.includes(s) && s.file && path.dirname(path.resolve(s.file)) === path.resolve(framesDir)) fs.rmSync(s.file, { force: true });
  // The video's look (src/media/look.js), when it has one: the cover shows the same face as the video (PLAYBOOK §19).
  if (look) {
    for (const s of stills) await polishStill(s.file, look, run);
    log(`cover frames: the video's light polish applied`);
  }
  // Each frame with its cut-out, kept with paths relative to the covers folder so later runs can draw on them.
  const rel = (p) => path.relative(path.dirname(dir), p).split(path.sep).join('/');
  const frames = [];
  for (const [i, still] of stills.entries()) {
    if (req.crops) {
      frames.push({ n: i + 1, t: still.t, face: still.face, width: still.width, height: still.height, still: rel(still.file) });
      continue;
    }
    log(`cover frame ${i + 1}/${stills.length}: cut-out`);
    const cut = await cutoutOf(still, i, dir, run);
    frames.push({ n: i + 1, t: still.t, face: still.face, width: still.width, height: still.height, topTouch: cut.topTouch,
      still: rel(still.file), cutout: rel(cut.file), outline: rel(cut.outline), edges: cut.edges ? rel(cut.edges) : null });
  }
  return drawCovers({ frames, dir, req, take: takeName ?? path.basename(take), avatar, log, checks });
}

// Drawing a cover holds the app's one thread for about a second: between covers the dashboard gets its turn.
const breathe = () => new Promise((resolve) => setImmediate(resolve));

/**
 * The three crops of one frame (A close, B medium, C wide) in the bold look, drawn on the take's own pixels: no cut-out, no Python and
 * no generated picture. Each carries the eyes and number checks (advice only): { eyes, number }.
 */
async function drawCrops({ f, still, req, dir, avatar, checks, headCut, log }) {
  const made = [];
  for (const [i, crop] of coverCrops(still).entries()) {
    let drawn;
    let png;
    try {
      drawn = thumbnailSvg({ still, line: req.line, look: CROP_LOOK, badge: req.badge, crop });
      png = await svgToPngAsync(avatar ? withAiTag(drawn.svg) : drawn.svg);
    } catch (err) {
      log(`cover frame ${f.n}, ${crop.name}: skipped (${err.message})`, null, 'warn');
      continue;
    }
    const id = `${f.n}${LETTERS[i]}`;
    const file = `cover-${id}-${CROP_LOOK}.png`;
    fs.writeFileSync(path.join(dir, file), png);
    await breathe();
    const eyes = await eyesCheck(path.join(dir, file), { detector: checks?.detector });
    const number = numberCheck({ line: req.line, claim: checks?.claim });
    made.push({ id, file, look: CROP_LOOK, crop: crop.name, t: f.t, issues: [...headCut, ...crop.issues.map((i) => i.sentence ?? i), ...drawn.issues], edges: null, checks: { eyes, number } });
  }
  return made;
}

/** The candidates for `frames` (records as kept in covers.json) in every requested look, written into `dir`. */
async function drawCovers({ frames, dir, req, take, avatar, from = null, log, checks = null }) {
  const root = path.dirname(dir); // <render dir>/covers
  const at = (p) => {
    const file = path.resolve(root, String(p ?? ''));
    if (!insideDir(root, file) || !fs.existsSync(file)) throw new AppError('cover_frames_missing', 'The frames of those covers are gone', { hint: 'Make new covers (untick "same frames").' });
    return file;
  };
  const candidates = [];
  for (const f of frames) {
    const still = { file: at(f.still), width: f.width, height: f.height, face: f.face, t: f.t, topTouch: Boolean(f.topTouch) };
    const headCut = wholeHead(still) ? [] : ['his head is cut at the top of this moment of the clip'];
    if (req.crops) {
      candidates.push(...await drawCrops({ f, still, req, dir, avatar, checks, headCut, log }));
      continue;
    }
    if (!f.cutout) throw new AppError('cover_frames_missing', 'Those covers were made as crops: they have no cut-out', { hint: 'Make new covers (untick "same frames").' });
    const cutout = { file: at(f.cutout), outline: at(f.outline) };
    let letter = 0; // letters count the covers made, so a skipped look leaves no gap (1A, 1B …)
    for (const look of req.looks) {
      let made;
      let png;
      try {
        made = look === 'pro'
          ? proThumbnailSvg({ still, cutout, line: req.line, badge: req.badge, prop: req.prop })
          : excitingThumbnailSvg({ still, cutout, line: req.line, badge: req.badge, prop: req.prop, look });
        png = await svgToPngAsync(avatar ? withAiTag(made.svg) : made.svg);
      } catch (err) {
        log(`cover frame ${f.n}, ${look}: skipped (${err.message})`, null, 'warn');
        continue; // e.g. a clip that is not 1080×1920: the other looks and frames still come
      }
      const id = `${f.n}${LETTERS[letter]}`;
      letter += 1;
      const file = `cover-${id}-${look}.png`;
      fs.writeFileSync(path.join(dir, file), png);
      await breathe();
      // One note for a cut head: the look's own "hair touches the top" says the same thing again.
      const issues = headCut.length ? [...headCut, ...made.issues.filter((x) => !/hair touches the top/.test(x))] : made.issues;
      candidates.push({ id, file, look, t: f.t, issues, edges: f.edges ?? null });
    }
  }
  if (!candidates.length) throw new AppError('cover_none', 'No cover could be drawn from this clip', { hint: 'The cover looks need a 1080×1920 portrait clip of him.' });
  const manifest = { line: req.line, badge: req.badge, prop: req.prop, take, avatar, from, ...(req.crops ? { crops: true } : {}), createdAt: new Date().toISOString(), frames, candidates };
  fs.writeFileSync(path.join(dir, 'covers.json'), JSON.stringify(manifest, null, 1));
  log(`${candidates.length} cover(s) ready to choose from`);
  return manifest;
}

/**
 * New words (badge, picture, looks) on the frames of an earlier run `fromRun`: no Python and no cut-out, so it
 * takes seconds. The new run is its own folder; the frames stay where they were made.
 */
export async function redrawCovers({ fromRun, dir, request, log = () => {}, checks = null }) {
  coverRequest(request); // refuse a bad request before any file is read
  if (!RUN_NAME.test(String(fromRun ?? ''))) throw bad('Unknown set of covers');
  let source;
  try {
    source = JSON.parse(fs.readFileSync(path.join(path.dirname(dir), fromRun, 'covers.json'), 'utf8'));
  } catch {
    throw new AppError('cover_frames_missing', 'That set of covers is gone', { hint: 'Make new covers (untick "same frames").' });
  }
  const req = coverRequest(source.crops === true ? { ...request, crops: true } : request); // a crops run is redrawn as crops
  if (!Array.isArray(source.frames) || !source.frames.length || !source.frames.every((f) => f && typeof f.still === 'string')) {
    throw new AppError('cover_frames_missing', 'Those covers were made before frames were kept', { hint: 'Make new covers once (untick "same frames"); later word changes are then quick.' });
  }
  const frames = source.frames.slice(0, 4).map((f, i) => ({ ...f, n: i + 1 }));
  log(`new words on the ${frames.length} frame(s) of ${fromRun}`);
  return drawCovers({ frames, dir, req, take: source.take, avatar: Boolean(source.avatar), from: fromRun, log, checks });
}

/** Every finished run of a render, newest first: [{ run, ...manifest }]. Unreadable runs are skipped. */
export function listCoverRuns(renderDir) {
  const root = path.join(renderDir, 'covers');
  if (!fs.existsSync(root)) return [];
  // covers.json is the app's own file, but it is read as untrusted: the folder name wins, and only candidates in the
  // exact shape the app writes are listed (id, look, and the file name made from them).
  const wellFormed = (c) => c && COVER_ID.test(String(c.id)) && KNOWN_LOOKS.includes(c.look) && c.file === `cover-${c.id}-${c.look}.png`;
  return fs.readdirSync(root).filter((n) => RUN_NAME.test(n)).sort().reverse().flatMap((run) => {
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(root, run, 'covers.json'), 'utf8'));
      const candidates = Array.isArray(manifest?.candidates) ? manifest.candidates.filter(wellFormed) : [];
      if (!candidates.length) return [];
      return [{
        ...manifest,
        run,
        from: RUN_NAME.test(String(manifest.from ?? '')) ? manifest.from : null,
        line: String(manifest.line ?? ''),
        candidates: candidates.map((c) => ({ ...c, issues: Array.isArray(c.issues) ? c.issues.map(String) : [] })),
      }];
    } catch {
      return [];
    }
  });
}
