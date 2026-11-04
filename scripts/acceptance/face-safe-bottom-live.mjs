// Real-footage acceptance for face-first captions (fix/face-safe-bottom-v2). NOT part of the test suite.
//
// Takes ONE frame of the owner's real face-first take (the studio clip of the GitHub VP video, final v44, with its
// cut-out kept beside it in the app's studio cache), measures his head top and neck with the app's own silhouette code,
// builds the captions with the app's own caption builder (buildAss + layoutFrame, exactly as renderContent does) for
// two zones, and burns them onto that one frame with the same libass filter the final mux uses:
//   main  = Setup's bottom safe area as it is (470 px): what main does today
//   fixed = the face-first zone (faceCaptionZone: 200 px)
// For a 1-line and a 2-line caption it prints the caption box (y range, measured on the rendered pixels), the face box
// and the safe line y = 1920 - 200, and saves the stills. Reads the live cache read-only; writes only under --out.
//
//   node scripts/acceptance/face-safe-bottom-live.mjs [--out C:\tmp\safe-bottom] [--t 12] [--video f.mp4] [--matte m.mkv]
//
// Exit 0: the fixed zone keeps every caption above the line and clear of the face. 1: a rule is broken.
// 2: nothing to test (no ffmpeg, no studio clip with a cut-out, or the face could not be measured).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAss } from '../../src/media/captions.js';
import { FACE_CAPTION_SAFE_BOTTOM, captionZoneViolations, faceCaptionZone } from '../../src/media/face-caption-zone.js';
import { ffmpeg, ffmpegVersion, probe } from '../../src/media/ffmpeg.js';
import { silhouette } from '../../src/media/silhouette.js';
import { H, W, layoutFrame } from '../../src/media/slides.js';
import { defaultSettings } from '../../src/core/settings.js';
import { paths } from '../../src/config.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const OUT = path.resolve(arg('out', 'C:\\tmp\\safe-bottom'));
const AT = Number(arg('t', '12'));
// Optional: the y of the bottom of the chin or beard, read by eye from the frame (the app's own neck measure is higher).
const CHIN = Number(arg('chin', '0'));
// The studio clip of the GitHub VP take (same room, shirt and light as 206-github-vp-FINAL-v44.mp4).
const PREFERRED = 'cd16fd628b1bbb66309416e92677c7e3';
const CASES = [
  { name: '1line', text: 'par allocation abhi' },
  { name: '2line', text: 'jo companies GPUs bana rahi hain' },
];

const say = (line = '') => process.stdout.write(`${line}\n`);
const stop = (code, why) => {
  say(why);
  process.exit(code);
};

function liveStudioCache() {
  const roots = [process.env.ASM_DATA_DIR, paths.data];
  let dir = here;
  for (let i = 0; i < 6; i += 1) {
    roots.push(path.join(dir, 'data'));
    dir = path.dirname(dir);
  }
  return roots.filter(Boolean).map((r) => path.join(r, 'cache', 'studio')).find((d) => fs.existsSync(d)) ?? null;
}

function findClip() {
  const video = arg('video', null);
  const matte = arg('matte', null);
  if (video && matte) return { video, matte };
  const cache = liveStudioCache();
  if (!cache) return null;
  const pair = (key) => ({ video: path.join(cache, `${key}.mp4`), matte: path.join(cache, `${key}.mp4.matte.mkv`) });
  const all = fs.readdirSync(cache).filter((f) => f.endsWith('.mp4.matte.mkv')).map((f) => f.replace('.mp4.matte.mkv', ''));
  const keys = [PREFERRED, ...all.sort((a, b) => fs.statSync(pair(b).matte).mtimeMs - fs.statSync(pair(a).matte).mtimeMs)];
  return keys.map(pair).find((p) => fs.existsSync(p.video) && fs.existsSync(p.matte)) ?? null;
}

/** Bounding box of the pixels that differ from the flat grey a caption was burned onto (outline and shadow included). */
function inkBox(rawFile) {
  const data = fs.readFileSync(rawFile);
  let [y0, y1, x0, x1] = [H, -1, W, -1];
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      if (Math.abs(data[y * W + x] - 128) > 12) {
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
      }
    }
  }
  return y1 < 0 ? null : { top: y0, bottom: y1 + 1, left: x0, right: x1 + 1 };
}

/** One frame of the captions at second `at`: on a flat grey (raw gray pixels, to measure) or on the real frame (a still). */
async function burn(assName, { onto, out, at = 0 }) {
  const input = onto === 'grey' ? ['-f', 'lavfi', '-i', `color=c=0x808080:s=${W}x${H}:r=30:d=${at + 1}`] : ['-i', onto];
  const tail = out.endsWith('.gray') ? ['-vf', `subtitles=filename=${assName}:fontsdir=fonts,format=gray`, '-f', 'rawvideo'] : ['-vf', `subtitles=filename=${assName}:fontsdir=fonts`];
  await ffmpeg(['-v', 'error', '-y', ...input, ...tail, ...(at ? ['-ss', String(at)] : []), '-frames:v', '1', out], { cwd: OUT });
}

/** The seconds a caption's pictures change (each word's pop-in is its widest moment): the start of every Dialogue event. */
const eventStarts = (ass) => [...new Set([...ass.matchAll(/^Dialogue: \d+,(\d+):(\d+):(\d+)\.(\d+),/gm)].map((m) => Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 100))].sort((a, b) => a - b);

/** The still with the face band (cyan), the safe line (red) and the default 470 line (yellow) drawn on it. */
async function annotate(from, to, { faceTop, faceBottom, line }) {
  const rule = (y, colour) => `drawbox=x=0:y=${y}:w=iw:h=4:color=${colour}@0.95:t=fill`;
  const rules = [rule(faceTop, '0x00E5FF'), rule(faceBottom, '0x00E5FF'), rule(line, '0xFF2D2D'), rule(H - 470, '0xFFD23F'), ...(CHIN ? [rule(CHIN, '0x39FF14')] : [])];
  await ffmpeg(['-v', 'error', '-y', '-i', from, '-vf', rules.join(','), '-frames:v', '1', to], { cwd: OUT });
}

if (!ffmpegVersion()) stop(2, 'FFmpeg not found: nothing to check.');
const clip = findClip();
if (!clip) stop(2, 'No studio clip with a kept cut-out in the live cache (data/cache/studio): nothing to check.');
fs.mkdirSync(path.join(OUT, 'fonts'), { recursive: true });
for (const f of fs.readdirSync(paths.fonts).filter((n) => n.endsWith('.ttf'))) fs.copyFileSync(path.join(paths.fonts, f), path.join(OUT, 'fonts', f));

const size = (await probe(clip.video)).streams.find((s) => s.codec_type === 'video');
if (size.width !== W || size.height !== H) stop(2, `The studio clip is ${size.width}x${size.height}, not ${W}x${H}: nothing to check.`);
await ffmpeg(['-v', 'error', '-y', '-ss', String(AT), '-i', clip.video, '-frames:v', '1', 'frame.png'], { cwd: OUT });
// Exactly as renderContent measures it: the median over the first 30 s of the cut-out.
const shape = await silhouette(clip.matte, { dir: OUT, seconds: 30 });
if (!shape) stop(2, 'The cut-out has no measurable head and neck: the render keeps the default zone and warns (see the unmeasured test).');
const faceTop = Math.round(shape.headTop * H);
const faceBottom = Math.round(shape.neck * H);
const LINE = H - FACE_CAPTION_SAFE_BOTTOM;

say(`clip    : ${clip.video}`);
say(`cut-out : ${clip.matte}`);
say(`frame   : t = ${AT}s -> ${path.join(OUT, 'frame.png')}`);
say(`face    : head top y = ${faceTop}, neck y = ${faceBottom} (app measure, ${shape.frames} samples)  -> face band ${faceTop}..${faceBottom}`);
say(`safe line: y = ${H} - ${FACE_CAPTION_SAFE_BOTTOM} = ${LINE}   (default zone line: y = ${H - defaultSettings().production.safeArea.bottom})`);
say();

const rows = [];
let broken = 0;
for (const c of CASES) {
  for (const zoneName of ['main', 'fixed']) {
    const base = defaultSettings();
    const zone = faceCaptionZone(base, { face: zoneName === 'fixed', faceMeasured: true });
    const cue = { start: 0, end: 2, text: c.text, faceTop, faceBottom, upperBandOccupied: false };
    const built = buildAss([cue], { settings: zone.settings, frame: layoutFrame(zone.settings) });
    const mode = built.fallbacks[0]?.mode ?? 'below-neck';
    const name = `${c.name}-${zoneName}`;
    fs.writeFileSync(path.join(OUT, `${name}.ass`), built.ass, 'utf8');
    await burn(`${name}.ass`, { onto: 'frame.png', out: `${name}.png` });
    await annotate(path.join(OUT, `${name}.png`), path.join(OUT, `${name}-annotated.png`), { faceTop, faceBottom, line: LINE });
    // The ink box over EVERY frame the caption changes (each word's pop-in), not one frame: the widest/lowest one counts.
    const boxes = [];
    for (const at of eventStarts(built.ass)) {
      await burn(`${name}.ass`, { onto: 'grey', out: `${name}.gray`, at });
      boxes.push(inkBox(path.join(OUT, `${name}.gray`)));
    }
    fs.rmSync(path.join(OUT, `${name}.gray`), { force: true });
    const seen = boxes.filter(Boolean);
    const ink = seen.length ? { top: Math.min(...seen.map((b) => b.top)), bottom: Math.max(...seen.map((b) => b.bottom)), left: Math.min(...seen.map((b) => b.left)), right: Math.max(...seen.map((b) => b.right)), frames: seen.length } : null;
    const planned = built.placements[0];
    const header = built.fallbacks.filter((f) => f.mode === 'header').map((f) => f.index);
    const strays = captionZoneViolations(built.placements, { safeBottom: zone.safeBottom, headerIndexes: header });
    const clearOfFace = ink && (ink.top >= faceBottom || ink.bottom <= faceTop);
    const aboveLine = ink && ink.bottom <= LINE;
    // The app's neck is where the cut-out narrows, which on a bearded face is well above the chin: the chin row below is the
    // one read off the still by eye (--chin), shown next to the app's measure, never used to decide the exit code.
    const clearOfChin = CHIN && ink ? ink.top >= CHIN || ink.bottom <= faceTop : null;
    rows.push({ name, zone: zoneName, mode, safeBottom: zone.safeBottom, planned: { top: planned.bottom - planned.height, bottom: planned.bottom }, ink, aboveLine, clearOfFace, clearOfChin, issues: built.issues.length, strays: strays.length });
    say(`${name.padEnd(12)} zone=${String(zone.safeBottom).padStart(3)} px  placed: ${mode.padEnd(10)}  planned box y ${planned.bottom - planned.height}..${planned.bottom}  measured ink y ${ink?.top}..${ink?.bottom} over ${ink?.frames} frames (x ${ink?.left}..${ink?.right})  above line ${LINE}: ${aboveLine ? 'yes' : 'NO'}  clear of face band ${faceTop}..${faceBottom}: ${clearOfFace ? 'yes' : 'NO'}${CHIN ? `  clear of the chin read by eye (y ${CHIN}): ${clearOfChin ? 'yes' : 'NO'}` : ''}  issues: ${built.issues.length}`);
    if (zoneName === 'fixed' && (!aboveLine || !clearOfFace || strays.length || built.issues.length)) broken += 1;
  }
}
say();
say(JSON.stringify({ faceTop, faceBottom, line: LINE, rows }, null, 1));
say(`stills  : ${OUT}  (*-annotated.png: cyan = face band, red = y ${LINE}, yellow = y ${H - 470}${CHIN ? `, green = chin read by eye y ${CHIN}` : ''})`);
process.exit(broken ? 1 : 0);
