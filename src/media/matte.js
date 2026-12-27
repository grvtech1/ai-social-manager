// Studio background for your own camera clips. A portrait-matting model (MODNet, Apache-2.0,
// ~25 MB, runs on this PC; in the cloud render a full-resolution video model, matte-rvm.py)
// separates you from the room; you are colour-graded and placed on a
// designed, out-of-focus studio backdrop in the brand colours. Your face, voice and lip-sync are
// exactly as recorded; only the room behind you changes (and the descriptions say so).
import { spawn } from 'node:child_process';
import { behind } from '../core/priority.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { paths } from '../config.js';
import { ffmpeg, locateFfmpeg, probe } from './ffmpeg.js';
import { HAZE, darkLevel, hazeFilter } from './haze.js';
import { STUDIO_MATCH, matchPlan, studioLightSvg } from './studio-match.js';
import { PHOTO_GRADE_VERSION, roomMatchedBackdrop } from './backdrop-grade.js';
import { measureShirtWall, shirtWallAdvice } from './shirt-wall.js';
import { svgToPng } from './slides.js';
import { INTERMEDIATE_CRF } from './split.js';
import { silhouette } from './silhouette.js';
import { IntegrationError } from '../core/errors.js';
import { jobSignal } from '../core/job-context.js';
import { canonicalJson, sha256, sha256File } from '../core/util.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const MATTE_MODEL = 'Xenova/modnet';
// Matte size and rate: 256×448 at 15 fps keeps hair edges clean (scaled up and softened) at
// ~0.3 s a frame on a laptop CPU; the in-between frames are blended.
const MATTE = { width: 256, height: 448, fps: 15 };
const FPS = 30;
// Raise this whenever the worker, the edge finish or the composition changes what a cached clip
// looks like in a way the cache key's other parts do not already capture.
// v4: a face-first video moves you down inside the studio (the room fills the top of the picture).
// v5: the finished matte is kept beside the clip (text can then sit behind you).
export const STUDIO_PIPELINE_VERSION = 'studio-sdr-709-v6'; // invalidate guessed neck/face measurements in cached composites
export const STUDIO_GRADES = Object.freeze({
  neutral: 'null',
  crisp: 'eq=contrast=1.035:saturation=1.025,unsharp=5:5:0.25',
  warm: 'eq=brightness=0.03:contrast=1.05:saturation=1.08:gamma=1.04,colorbalance=rs=0.03:gs=0.01:bs=-0.03',
  // After the haze measured in the clip is taken out (haze.js): local contrast, then fine detail.
  clear: 'unsharp=13:13:0.5:13:13:0,unsharp=5:5:0.35',
});

// How the cut-out edge is finished: matte values under `cut` become background, `gain` brings
// the solid part back to full, and a small blur softens the edge. A bright room behind a
// darker person glows into their outline, so that edge is first pulled in by one matte pixel
// (`erode`, about 4 px of the picture) and cut harder; a wall far brighter than you (a window,
// white tiles in daylight) glows twice as deep, and is pulled in by two.
export const MATTE_EDGES = Object.freeze({
  normal: { erode: 0, cut: 32, gain: 1.16, blur: 1.4 },
  tight: { erode: 1, cut: 90, gain: 1.55, blur: 2 },
  tightest: { erode: 2, cut: 90, gain: 1.55, blur: 2.2 },
});
const BRIGHT_ROOM = 35; // the room is this much brighter than you (0-255)
const GLARING_ROOM = 80;

// The full-resolution cut-out (matte-rvm.py, on a GPU) is sharp at the picture's own size: a
// lighter finish, and the pull-in for a bright room counted in picture pixels (about 4 and 8).
export const MATTE_EDGES_FULL = Object.freeze({
  normal: { erode: 0, cut: 20, gain: 1.08, blur: 1.2 },
  tight: { erode: 4, cut: 60, gain: 1.3, blur: 1.8 },
  tightest: { erode: 8, cut: 70, gain: 1.35, blur: 2.2 },
});
export const RVM_MODEL = 'PeterL1n/RobustVideoMatting:resnet50';
const RVM = { full: true, fps: FPS };

/**
 * Which cut-out this machine uses: 'rvm' where the cloud render set ASM_MATTE_ENGINE=rvm and a
 * Python to run it (ASM_PYTHON), else 'modnet' (this PC).
 */
export const matteEngine = () => (process.env.ASM_MATTE_ENGINE === 'rvm' && process.env.ASM_PYTHON ? 'rvm' : 'modnet');
export const edgesFor = (engine) => (engine === 'rvm' ? MATTE_EDGES_FULL : MATTE_EDGES);

/**
 * What any cut-out of a clip depends on, for a cache key: the matte's size and rate, the edge finishes and the rule
 * that picks one, the model. (The studio's own key, studioCacheInput, keeps its older shape.)
 */
export const cutOutInput = (engine = 'modnet') => ({
  matte: engine === 'rvm' ? RVM : MATTE,
  edges: { ...edgesFor(engine), brightRoom: BRIGHT_ROOM, glaringRoom: GLARING_ROOM },
  model: engine === 'rvm' ? RVM_MODEL : MATTE_MODEL,
  engine,
});

/** The edge finish for a clip, from the brightness of you and of the room behind you. */
export function edgeFor({ youLuma = null, roomLuma = null } = {}) {
  if (!Number.isFinite(youLuma) || !Number.isFinite(roomLuma)) return 'normal';
  const brighter = roomLuma - youLuma;
  return brighter >= GLARING_ROOM ? 'tightest' : brighter >= BRIGHT_ROOM ? 'tight' : 'normal';
}

/**
 * Everything that shapes a cached studio clip: the recording, the colour profile and its
 * filter, the backdrop, the matte settings, the edge finishes and the rule that picks one, the
 * model, the pipeline version and how far you were moved down (`lift`). A change to any of them
 * gives a new key, so a clip cut out under an older look is never reused for a new one.
 * `photoHash`: the sha256 of your own studio photo, when the video uses one (with the version of
 * the grade that matches it to your room, so photo clips made before it are not reused).
 */
export function studioCacheInput(videoHash, settings, grade = 'neutral', engine = 'modnet', lift = 0, photoHash = null) {
  if (!Object.hasOwn(STUDIO_GRADES, grade)) throw new IntegrationError('Unknown studio colour profile');
  const filter = grade === 'clear' ? { after: STUDIO_GRADES.clear, haze: HAZE, match: STUDIO_MATCH } : STUDIO_GRADES[grade];
  const edges = { ...edgesFor(engine), brightRoom: BRIGHT_ROOM, glaringRoom: GLARING_ROOM };
  const backdrop = photoHash ? `photo:${photoHash}:${PHOTO_GRADE_VERSION}` : studioBackdropSvg(settings);
  // The MODNet entry is exactly what it was before the full-resolution cut-out existed, so
  // clips already in the cache keep their keys.
  return engine === 'rvm'
    ? { videoHash, grade, filter, backdrop, matte: RVM, edges, model: RVM_MODEL, engine, pipeline: STUDIO_PIPELINE_VERSION, ...(lift ? { lift } : {}) }
    : { videoHash, grade, filter, backdrop, matte: MATTE, edges, model: MATTE_MODEL, pipeline: STUDIO_PIPELINE_VERSION, ...(lift ? { lift } : {}) };
}

export const studioCacheKey = (videoHash, settings, grade = 'neutral', engine = 'modnet', lift = 0, photoHash = null) => sha256(canonicalJson(studioCacheInput(videoHash, settings, grade, engine, lift, photoHash))).slice(0, 32);

// A photo of a real studio is a sharp picture of a room: behind a person filmed with a phone it
// is softened a little, like the shallow depth of field of a camera focused on the face.
const PHOTO_DEPTH_BLUR = 4;

/**
 * The studio behind you, as a 1080×1920 PNG in `dir`: your own studio photo (filled to the
 * frame, softly out of focus) when given, else the designed studio.
 */
export async function backdropImage({ dir, settings, file = null }) {
  const out = path.join(dir, 'studio_backdrop.png');
  if (!file) {
    fs.writeFileSync(out, svgToPng(studioBackdropSvg(settings)));
    return out;
  }
  await ffmpeg(['-y', '-i', file, '-frames:v', '1', '-vf', `scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,gblur=sigma=${PHOTO_DEPTH_BLUR},format=rgb24`, out], { cwd: dir });
  return out;
}

/** Moves a layer `lift` pixels down inside W×H (the rows that come in on top are empty). */
const lower = (W, H, lift) => (lift ? `,pad=${W}:${H + lift}:0:${lift},crop=${W}:${H}:0:0` : '');

const CACHE_MAX_BYTES = 1.5 * 1024 ** 3; // about fifteen clips; each is ~90 MB
/** The matte kept beside a cached studio clip: `<clip>.mp4` + this. */
export const MATTE_SUFFIX = '.matte.mkv';
/** The kept matte of a studio clip, or null when it was made before mattes were kept. */
export const studioMatteOf = (clip) => (clip && fs.existsSync(clip + MATTE_SUFFIX) ? clip + MATTE_SUFFIX : null);

/**
 * Keep the studio cache under `maxBytes`: the least recently used clips are removed first,
 * each with its notes and matte files; the most recent clip always stays. Notes and mattes
 * whose clip is gone are removed too. Clips still being written (`.part.mp4`) are left alone.
 * @returns {{ removed: number, freedBytes: number }}
 */
export function pruneStudioCache(cacheDir, { maxBytes = CACHE_MAX_BYTES } = {}) {
  if (!fs.existsSync(cacheDir)) return { removed: 0, freedBytes: 0 };
  const names = fs.readdirSync(cacheDir);
  for (const note of names.filter((n) => n.endsWith('.mp4.json') && !names.includes(n.slice(0, -'.json'.length)))) fs.rmSync(path.join(cacheDir, note), { force: true });
  for (const m of names.filter((n) => n.endsWith(MATTE_SUFFIX) && !names.includes(n.slice(0, -MATTE_SUFFIX.length)))) fs.rmSync(path.join(cacheDir, m), { force: true });
  const clips = names
    .filter((n) => n.endsWith('.mp4') && !n.endsWith('.part.mp4'))
    .map((n) => ({ file: path.join(cacheDir, n), ...fs.statSync(path.join(cacheDir, n)) }))
    .map((c) => ({ ...c, size: c.size + (fs.existsSync(c.file + MATTE_SUFFIX) ? fs.statSync(c.file + MATTE_SUFFIX).size : 0) }))
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
  // Newest first: a clip stays while the running total fits (the newest stays regardless).
  const { drop } = clips.reduce((acc, clip, i) => (i === 0 || acc.kept + clip.size <= maxBytes ? { ...acc, kept: acc.kept + clip.size } : { ...acc, drop: [...acc.drop, clip] }), { kept: 0, drop: [] });
  for (const clip of drop) {
    fs.rmSync(clip.file, { force: true });
    fs.rmSync(`${clip.file}.json`, { force: true });
    fs.rmSync(clip.file + MATTE_SUFFIX, { force: true });
  }
  return { removed: drop.length, freedBytes: drop.reduce((a, c) => a + c.size, 0) };
}

/**
 * What "clear" does for this clip: the haze filter measured in it (null for a normal clip,
 * which then only gets the gentle "crisp" look). A failed measurement counts as no haze.
 */
export async function clearPlan(video, log = () => {}) {
  const dark = await darkLevel(video).catch((err) => {
    log(`haze measurement skipped (${String(err.message).slice(0, 160)})`, null, 'warn');
    return Number.NaN;
  });
  const haze = hazeFilter(dark);
  log(haze ? `clear haze: the clip's blacks sit at ${dark} (16 = black), corrected` : `clear haze: blacks are normal (${dark}), nothing to remove`);
  return { haze, filter: haze ? `${haze},${STUDIO_GRADES.clear}` : STUDIO_GRADES.crisp };
}

export const matteModelReady = () => fs.existsSync(path.join(paths.models, ...MATTE_MODEL.split('/'), 'onnx', 'model.onnx'));

/** The program that makes the matte: the CPU worker (Node), or the full-resolution one (Python). */
function workerCommand(engine) {
  if (engine !== 'rvm') return [process.execPath, [path.join(here, 'matte-worker.mjs')]];
  // A test (or another machine) may supply its own worker script that speaks the same protocol.
  return [process.env.ASM_PYTHON, [process.env.ASM_MATTE_RVM_SCRIPT || path.join(here, 'matte-rvm.py')]];
}

// `label`: what the cut-out is for, in its log lines and errors ('studio background', 'depth'). A cancelled job stops
// the worker: it settles once the worker has exited, so its files can be removed.
function runWorker(input, { timeoutMs, log, engine = 'modnet', label = 'studio background', signal = jobSignal() }) {
  const what = label[0].toUpperCase() + label.slice(1);
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const [command, args] = workerCommand(engine);
    const child = behind(spawn(command, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }));
    let buf = '';
    let stderr = '';
    let done = null;
    let error = null;
    let aborted = false;
    const abort = () => {
      aborted = true;
      child.kill();
    };
    signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(() => {
      child.kill();
      reject(new IntegrationError(`${what} (cut-out) timed out`, { retryable: true }));
    }, timeoutMs);
    child.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line.startsWith('{')) continue;
        try {
          const ev = JSON.parse(line);
          if (ev.event === 'done') done = ev;
          if (ev.event === 'error') error = ev.message;
          if (ev.event === 'loaded' && ev.device === 'cuda') log(`${label}: the cut-out runs on the GPU`);
          if (ev.event === 'gpu_unavailable') log(`${label}: GPU unavailable, using the CPU (${ev.message})`);
          if (ev.event === 'progress' && ev.frames % 150 === 0) log(`${label}: ${ev.frames} frames cut out`);
        } catch {
          // ignore non-JSON library output
        }
      }
    });
    child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-3000); });
    child.on('error', (e) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      reject(new IntegrationError(`The cut-out could not start: ${e.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (aborted) reject(signal.reason);
      else if (code !== 0 || error || !done) reject(new IntegrationError(`${what} failed: ${(error ?? stderr).slice(0, 300)}`, { hint: 'The cut-out model (~25 MB) downloads on first use — check the internet connection.' }));
      else resolve(done);
    });
    child.stdin.end(JSON.stringify(input));
  });
}

/**
 * Your matte of `video`, written to `out`, from the cut-out this machine uses: full resolution and steady from frame
 * to frame on a GPU in the cloud render, falling back to the standard one; else MODNet on this PC. Returns
 * { r (what the worker measured: youLuma, roomLuma, youTones, frames), engine (the cut-out that made it) }, or null
 * when the model is missing and may not be downloaded here (tests, offline). `rate`: fewer frames a second, for a cut-out
 * that is only measured.
 */
export async function cutOut({ video, out, prefilter = null, rate = null, label = 'studio background', log = () => {} }) {
  const modnetMissing = process.env.ASM_NO_MODEL_DOWNLOADS === '1' && !matteModelReady();
  const skipped = () => {
    log(`${label} skipped: the cut-out model is not downloaded`);
    return null;
  };
  const common = { ffmpeg: locateFfmpeg().ffmpeg, video, out, prefilter };
  if (matteEngine() === 'rvm') {
    // If it cannot run, the standard cut-out below still makes the matte.
    try {
      const { W, H } = await shownSize(video);
      const r = await runWorker({ ...common, width: W, height: H, fps: rate ?? FPS }, { timeoutMs: 60 * 60_000, log, engine: 'rvm', label });
      log(`${label}: full-resolution cut-out (${r.engine ?? 'rvm'})`);
      return { r, engine: 'rvm' };
    } catch (err) {
      if (jobSignal()?.aborted) throw err; // a cancelled job: no second cut-out
      log(`${label}: the full-resolution cut-out failed, using the standard one (${String(err.message).slice(0, 200)})`, null, 'warn');
      fs.rmSync(out, { force: true });
    }
  }
  if (modnetMissing) return skipped();
  const r = await runWorker({ ...common, cacheDir: paths.models, model: MATTE_MODEL, ...MATTE, ...(rate ? { fps: rate } : {}) }, { timeoutMs: 60 * 60_000, log, label });
  return { r, engine: 'modnet' };
}

/**
 * The designed studio backdrop (1080×1920, blurred like a shallow depth of field): charcoal
 * wall with acoustic panels, a warm lamp on the left, a shelf with a brand-accent light strip.
 */
export function studioBackdropSvg(settings) {
  const accent = settings.brand.colors.accent;
  const panels = [0, 1, 2, 3].flatMap((c) => [0, 1, 2].map((r) => `<rect x="${110 + c * 225}" y="${150 + r * 250}" width="200" height="225" rx="10" fill="#2e333d" stroke="#1d2027" stroke-width="10"/>`)).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920"><defs>
<linearGradient id="wall" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#262a33"/><stop offset="1" stop-color="#14161c"/></linearGradient>
<radialGradient id="lamp" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#ffcf8a" stop-opacity="0.95"/><stop offset="0.35" stop-color="#ffb066" stop-opacity="0.45"/><stop offset="1" stop-color="#ffb066" stop-opacity="0"/></radialGradient>
<radialGradient id="strip" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="${accent}" stop-opacity="0.55"/><stop offset="1" stop-color="${accent}" stop-opacity="0"/></radialGradient>
<radialGradient id="vig" cx="0.5" cy="0.45" r="0.75"><stop offset="0.55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.55"/></radialGradient>
<filter id="dof" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="16"/></filter></defs>
<rect width="1080" height="1920" fill="url(#wall)"/>
<g filter="url(#dof)">${panels}
<rect x="0" y="1180" width="1080" height="740" fill="#181a20"/>
<ellipse cx="200" cy="820" rx="300" ry="300" fill="url(#lamp)"/>
<path d="M150 760 L250 760 L280 860 L120 860 Z" fill="#f2c98f"/><rect x="190" y="860" width="20" height="110" fill="#8a6a45"/>
<rect x="90" y="968" width="260" height="14" rx="4" fill="#3a3f4a"/><rect x="700" y="1000" width="330" height="16" rx="4" fill="#3a3f4a"/>
<ellipse cx="865" cy="1022" rx="230" ry="60" fill="url(#strip)"/>
<rect x="720" y="905" width="70" height="95" rx="8" fill="#e8e8e8" opacity="0.8"/><rect x="830" y="880" width="90" height="120" rx="6" fill="#3d4f7a"/>
<circle cx="965" cy="930" r="48" fill="#2f5a3a"/><circle cx="1000" cy="905" r="38" fill="#386b45"/><rect x="950" y="950" width="50" height="50" rx="6" fill="#ddd"/></g>
<rect width="1080" height="1920" fill="url(#vig)"/></svg>`;
}

/**
 * The filter graph that lays you over the studio as graded by `look` (inputs: clip, matte, backdrop).
 * `grain`: a moving camera grain on the backdrop only (a photo is cleaner than a phone's picture of you).
 */
function plainGraph({ W, H, edge, look, lift = 0, keepMatte = false, grain = 0 }) {
  const { erode, cut, gain, blur } = edge;
  return [
    `[1:v]${'erosion,'.repeat(erode)}scale=${W}:${H}:flags=bicubic,framerate=fps=${FPS},lut=y='clip((val-${cut})*${gain},0,255)',gblur=sigma=${blur},format=gray${lower(W, H, lift)}${keepMatte ? ',split=2[m][mo]' : '[m]'}`,
    `[0:v]scale=${W}:${H}:out_color_matrix=bt709:out_range=tv,format=yuv444p,setsar=1,fps=${FPS},settb=1/${FPS},setpts=N,${look},scale=in_color_matrix=bt709:in_range=tv:out_range=pc,format=rgb24${lower(W, H, lift)}[p0]`,
    '[p0][m]alphamerge[p]',
    `[2:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1,${grain > 0 ? `format=yuv444p,noise=c0s=${grain}:c0f=t+u,` : ''}format=rgb24[bg]`,
    '[bg][p]overlay=0:0:shortest=1:format=rgb,scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p[v]',
  ].join(';');
}

/**
 * The same, matched to the studio's light (studio-match.js): your tones and colour graded, the
 * lamp-side light laid over you, the blurred room wrapped over your outline, and a fine grain
 * over the whole picture. Extra inputs: 3 = the light layer, 4 = the backdrop blurred.
 */
function matchedGraph({ W, H, edge, look, match, lift = 0, keepMatte = false }) {
  // You and your matte move down together; the light and the room stay where they are.
  const { erode, cut, gain, blur } = edge;
  const cover = `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1,format=gbrp`;
  return [
    `[1:v]${'erosion,'.repeat(erode)}scale=${W}:${H}:flags=bicubic,framerate=fps=${FPS},lut=y='clip((val-${cut})*${gain},0,255)',gblur=sigma=${blur},format=gray${lower(W, H, lift)},split=${keepMatte ? '3[m][m2][mo]' : '2[m][m2]'}`,
    `[0:v]scale=${W}:${H}:out_color_matrix=bt709:out_range=tv,format=yuv444p,setsar=1,fps=${FPS},settb=1/${FPS},setpts=N,${look},${match.yuv},scale=in_color_matrix=bt709:in_range=tv:out_range=pc,format=gbrp,${match.rgb}${lower(W, H, lift)}[p0]`,
    `[3:v]${cover}[lt]`,
    `[p0][lt]blend=all_mode=softlight:all_opacity=${match.light}:shortest=1[p1]`,
    // Light wrap, inside your outline only: your own pixels take on the blurred room, fully (`wrap`)
    // on the outline and fading over the blur's width. A bright wall glows into your outline, and once
    // you are graded darker that glow shows as a pale rim: this is what takes it away. Laying the blurred
    // room over the finished picture instead drew a ring where it met the sharp room.
    `[4:v]${cover}[soft]`,
    `[m2]scale=iw/4:ih/4,gblur=sigma=${match.wrapBlur},negate,scale=${W}:${H}:flags=bilinear,format=gray,lut=y='min(val*${match.wrapGain},255)*${match.wrap}',format=gbrp[band]`,
    '[p1][soft][band]maskedmerge[p2]',
    '[p2][m]alphamerge[p]',
    `[2:v]${cover}[bg]`,
    `[bg][p]overlay=0:0:shortest=1:format=gbrp,scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p${match.grain > 0 ? `,noise=c0s=${match.grain}:c0f=t+u` : ''}[v]`,
  ].join(';');
}

/** The two still layers the match needs, written next to the backdrop: [light, blurred backdrop]. */
async function matchLayers({ dir, backdrop, W, H, shade = 1 }) {
  const light = path.join(dir, 'studio_light.png');
  const soft = path.join(dir, 'studio_backdrop_soft.png');
  fs.writeFileSync(light, svgToPng(studioLightSvg(W, H)));
  try {
    // Blurred, and shaded: next to the lamp the unshaded room laid a bright haze over your cheek.
    await ffmpeg(['-i', backdrop, '-vf', `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},gblur=sigma=45,format=rgb24,lutrgb=r='val*${shade}':g='val*${shade}':b='val*${shade}'`, '-frames:v', '1', soft], { cwd: dir });
  } catch (err) {
    // The caller only cleans up the layers it was handed: remove what was already written.
    fs.rmSync(light, { force: true });
    fs.rmSync(soft, { force: true });
    throw err;
  }
  return [light, soft];
}

/** The clip's picture size as it is shown (rotation applied), rounded to even numbers. */
export async function shownSize(video) {
  const info = await probe(video);
  const v = info.streams.find((s) => s.codec_type === 'video');
  if (!v) throw new IntegrationError('The clip has no picture');
  const rot = Number(v.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0);
  const [w, h] = Math.abs(rot) % 180 === 90 ? [v.height, v.width] : [v.width, v.height];
  const even = (n) => Math.round(n / 2) * 2;
  return { info, v, W: even(w), H: even(h) };
}

/**
 * You (colour-graded) over the backdrop, through the matte: scaled up, blended to 30 fps,
 * edges tightened a little (no halo from a bright wall) and softened. With `match`, you are
 * also graded and lit to sit in the studio. `lift` moves you (not the room) that many pixels
 * down. Audio is kept as is.
 */
export async function composeStudio({ dir, video, matte, backdrop, out, grade = 'neutral', colour = null, edge = 'normal', match = null, engine = 'modnet', lift = 0, matteOut = null, grain = 0 }) {
  if (!Object.hasOwn(STUDIO_GRADES, grade)) throw new IntegrationError('Unknown studio colour profile');
  // `colour`: the filter already worked out for this clip (the "clear" plan); else the grade's own.
  const look = colour ?? (grade === 'clear' ? (await clearPlan(video)).filter : STUDIO_GRADES[grade]);
  const { info, v, W, H } = await shownSize(video);
  if (['smpte2084', 'arib-std-b67'].includes(v.color_transfer)) throw new IntegrationError('The studio compositor needs an SDR recording', { hint: 'Export an SDR version of this HDR clip before adding the studio background.' });
  const edges = edgesFor(engine);
  const frame = { W, H, edge: edges[edge] ?? edges.normal, look, lift: Math.max(0, Math.min(Math.round(lift / 2) * 2, H - 2)), keepMatte: Boolean(matteOut), grain };
  // The stills loop for ever, so every still and the output are cut at the clip's length. A clip
  // with no sound (one that went through the jump cuts) gives `-shortest` nothing to stop at, and
  // the matched graph then ran on until the disk filled. Without a known length there is no match.
  const seconds = Number(info.format?.duration);
  const timed = Number.isFinite(seconds) && seconds > 0;
  const matching = match && timed ? match : null;
  const layers = matching ? await matchLayers({ dir, backdrop, W: frame.W, H: frame.H, shade: matching.wrapShade ?? 1 }) : [];
  const still = (file) => ['-loop', '1', '-framerate', String(FPS), ...(timed ? ['-t', (seconds + 0.2).toFixed(3)] : []), '-i', file];
  try {
    await ffmpeg(['-i', video, '-i', matte, ...still(backdrop), ...layers.flatMap(still), '-filter_complex', matching ? matchedGraph({ ...frame, match: matching }) : plainGraph(frame), '-map', '[v]', '-map', '0:a?',
      '-c:v', 'libx264', '-preset', 'superfast', '-crf', String(INTERMEDIATE_CRF), '-pix_fmt', 'yuv420p', '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-c:a', 'copy', '-shortest', ...(timed ? ['-t', seconds.toFixed(3)] : []), out,
      // The finished matte, frame for frame with the clip (full-range grey keeps 0–255 exact).
      ...(matteOut ? ['-map', '[mo]', '-an', '-c:v', 'libx264', '-preset', 'superfast', '-crf', '10', '-pix_fmt', 'gray', ...(timed ? ['-t', seconds.toFixed(3)] : []), matteOut] : [])], { cwd: dir, timeoutMs: 30 * 60_000 });
  } finally {
    for (const file of layers) fs.rmSync(file, { force: true });
  }
  return out;
}

/**
 * Where you were found in a studio clip and how far you were moved down: { faceY (0–1 of the
 * recording, as measured from your outline), lift (pixels of the recording) }, or {} for a clip
 * placed from a set face height.
 */
export function studioPlacement(file) {
  try {
    const { faceY = null, lift = null } = JSON.parse(fs.readFileSync(`${file}.json`, 'utf8'));
    return Number.isFinite(faceY) ? { faceY, lift: Number.isFinite(lift) ? lift : 0 } : {};
  } catch {
    return {};
  }
}

/** Brightness of you and of the room measured for a studio clip: { youLuma, roomLuma }, or {} when not recorded. */
export function studioStats(file) {
  try {
    const { youLuma = null, roomLuma = null, shirtWallDe = null, shirtWallClose = false } = JSON.parse(fs.readFileSync(`${file}.json`, 'utf8'));
    return { youLuma, roomLuma, shirtWallDe, shirtWallClose };
  } catch {
    return {}; // a clip cached before these were kept: no advice from it, nothing to fail
  }
}

/**
 * Your clip with the studio background, cached by the clip's content (a re-render with the same
 * cuts reuses it; a cached clip needs no model). Returns the clip's path, or null when the
 * model is missing and may not be downloaded here (tests, offline): the video then keeps the
 * room as recorded. `autoLift(faceY)`: your face height is measured from your outline once the
 * cut-out is made, and this gives how far to move you down for it (instead of a fixed `lift`);
 * the measurement is kept with the clip (studioPlacement).
 */
export async function studioClip({ dir, video, settings, grade = 'neutral', lift = 0, autoLift = null, backdropFile = null, log = () => {} }) {
  const cacheDir = path.join(paths.data, 'cache', 'studio');
  fs.mkdirSync(cacheDir, { recursive: true });
  const hash = await sha256File(video);
  const photoHash = backdropFile ? await sha256File(backdropFile) : null;
  const cachedFor = (engine) => path.join(cacheDir, `${studioCacheKey(hash, settings, grade, engine, autoLift ? 'auto' : lift, photoHash)}.mp4`);
  const wanted = matteEngine();
  const ready = cachedFor(wanted);
  if (fs.existsSync(ready)) {
    log('studio background: reusing the cut-out made earlier for this clip');
    // "Last used" drives which clips the cache gives up first.
    try {
      fs.utimesSync(ready, new Date(), new Date());
    } catch (err) {
      log(`studio cache: could not mark the clip as used (${String(err.message).slice(0, 120)})`, null, 'warn');
    }
    return ready;
  }
  const modnetMissing = process.env.ASM_NO_MODEL_DOWNLOADS === '1' && !matteModelReady();
  if (wanted === 'modnet' && modnetMissing) {
    log('studio background skipped: the cut-out model is not downloaded');
    return null;
  }
  let backdrop = await backdropImage({ dir, settings, file: backdropFile });
  if (backdropFile) log('studio background: your own studio photo, softly out of focus');
  const matte = path.join(dir, 'studio_matte.mkv');
  const t = Date.now();
  // A hazy clip is cleared before the cut-out too: the model finds hair and shoulders more
  // surely in a picture with real blacks.
  const plan = grade === 'clear' ? await clearPlan(video, log) : null;
  const cut = await cutOut({ video, out: matte, prefilter: plan?.haze ?? null, log });
  if (!cut) return null;
  const { r, engine } = cut;
  // Cached under the cut-out that actually made it, so a standard clip is never taken for a full-resolution one.
  const cached = cachedFor(engine);
  const tmp = `${cached.slice(0, -'.mp4'.length)}.part.mp4`;
  const tmpMatte = `${tmp}${MATTE_SUFFIX}`;
  try {
    const edge = edgeFor(r);
    if (edge !== 'normal') log(`studio background: the room behind you is bright (${r.roomLuma} against ${r.youLuma}), edge trimmed further in`);
    // A shirt the colour of the wall leaves the cut-out little to go by: QC says so (the original room is then safer).
    const shirtWall = await measureShirtWall(video, dir).catch(() => null);
    if (shirtWallAdvice(shirtWall)) log(`studio background: your shirt is close in colour to the wall (ΔE ${Math.round(shirtWall.de)}): the edges may show`, null, 'warn');
    // "Clear" also matches you to the designed studio's light, from your measured shadows, mid-tones and
    // highlights. Your own studio photo is brought to your light instead (you stay as recorded).
    if (backdropFile) {
      const { W, H } = await shownSize(video);
      backdrop = await roomMatchedBackdrop({ dir, video, matte, backdrop, W, H, log });
    }
    const match = grade === 'clear' && !backdropFile ? matchPlan(r.youTones) : null;
    if (match) log(`studio background: matched to the studio light${r.youTones ? ` (your shadows ${r.youTones.shadows}, mid-tones ${r.youTones.mids}, highlights ${r.youTones.highlights} of 255)` : ''}`);
    // Your face height from your outline (not a guessed one), then how far down to move you for it.
    const shape = autoLift ? await silhouette(matte, { dir }).catch((err) => {
      log(`studio background: could not measure where your face is (${String(err.message).slice(0, 160)})`, null, 'warn');
      return null;
    }) : null;
    const placed = autoLift ? { faceY: shape?.faceY ?? null, lift: shape ? autoLift(shape.faceY) : 0 } : { faceY: null, lift };
    if (shape) log(`studio background: your face centre is at ${Math.round(shape.faceY * 100)}% of the picture (head top ${Math.round(shape.headTop * 100)}%)${placed.lift ? `, moved down ${placed.lift}px` : ''}`);
    await composeStudio({ dir, video, matte, backdrop, out: tmp, grade, colour: plan?.filter ?? null, edge, match, engine, lift: placed.lift, matteOut: tmpMatte, grain: backdropFile ? STUDIO_MATCH.grain : 0 });
    // What was measured while cutting out, kept beside the cached clip (QC's recording advice reads it). The notes and
    // the matte go in before the clip: a clip in the cache always has both beside it.
    fs.writeFileSync(`${cached}.json`, JSON.stringify({ youLuma: r.youLuma ?? null, roomLuma: r.roomLuma ?? null, youTones: r.youTones ?? null, shirtWallDe: Number.isFinite(shirtWall?.de) ? Math.round(shirtWall.de) : null, shirtWallClose: Boolean(shirtWallAdvice(shirtWall)), edge, matched: Boolean(match), cutout: engine, ...(placed.faceY !== null ? { faceY: placed.faceY, lift: placed.lift } : {}) }));
    fs.renameSync(tmpMatte, cached + MATTE_SUFFIX);
    fs.renameSync(tmp, cached);
  } finally {
    fs.rmSync(tmp, { force: true });
    fs.rmSync(tmpMatte, { force: true });
    fs.rmSync(matte, { force: true });
    // A clip that did not make it into the cache leaves no notes or matte of its own there.
    if (!fs.existsSync(cached)) for (const f of [`${cached}.json`, cached + MATTE_SUFFIX]) fs.rmSync(f, { force: true });
  }
  log(`studio background: ${r.frames} frames cut out and placed in the studio in ${Math.round((Date.now() - t) / 1000)}s`);
  // Housekeeping only: a failure here must not cost the render it follows.
  try {
    const pruned = pruneStudioCache(cacheDir);
    if (pruned.removed) log(`studio cache: removed ${pruned.removed} older clip(s), ${Math.round(pruned.freedBytes / 1e6)} MB freed`);
  } catch (err) {
    log(`studio cache: clean-up skipped (${String(err.message).slice(0, 120)})`, null, 'warn');
  }
  return cached;
}
