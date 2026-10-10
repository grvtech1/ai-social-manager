// Diagnostics for a render before the creator reviews it: a 1-fps contact sheet, a whole-face
// edge-energy comparison with the source recording, a side-by-side still, and the captions.
//   node scripts/creator/review.mjs --video final.mp4 --source take.mp4 --out review/
// The edge-energy number is a proxy only: it averages the whole face at five positions in each
// clip (not the same moments), so sharp eyes or added grain/sharpening can hide a soft or
// artificial mouth. It can raise an alarm (exit 1 when clearly lower) but never passes the
// mouth/teeth identity, voice or delivery reviews; the 1-fps sheet also misses fast mouth defects.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { ffmpeg, probe } from '../../src/media/ffmpeg.js';

const { values } = parseArgs({ options: { video: { type: 'string' }, source: { type: 'string' }, out: { type: 'string' }, srt: { type: 'string' } } });
if (!values.video || !values.out) {
  console.error('Usage: node scripts/creator/review.mjs --video <final.mp4> [--source <take.mp4>] --out <dir> [--srt captions.srt]');
  process.exit(2);
}
fs.mkdirSync(values.out, { recursive: true });
const out = (f) => path.join(values.out, f);
const duration = async (f) => Number((await probe(f)).format.duration);

// The face is found by its skin colour (YCbCr skin range, in the middle of the frame), then its
// detail is measured at one fixed size, so a moved or zoomed face compares fairly.
const SOFTER = 0.7; // edge energy under 70 % of the recording's: an alarm worth looking at (not a % of identity)
const SAMPLES = [0.12, 0.3, 0.5, 0.7, 0.88];
const W = 540;
const H = 960;
const N = 320; // the face is measured at N×N

async function rawFrame(file, t, vf, bytes) {
  const raw = out(`f-${path.basename(file)}-${t.toFixed(2)}.raw`);
  await ffmpeg(['-y', '-ss', t.toFixed(2), '-i', file, '-frames:v', '1', '-vf', vf, '-f', 'rawvideo', raw]);
  const b = fs.readFileSync(raw);
  fs.rmSync(raw, { force: true });
  if (b.length < bytes) throw new Error(`short frame from ${file}`);
  return b;
}

/** The face box (in 540×960 frame pixels) from skin-coloured pixels, or null. */
function faceBox(rgb) {
  const rows = new Array(H).fill(0);
  const cols = new Array(W).fill(0);
  for (let y = 0; y < Math.round(H * 0.7); y += 1) {
    for (let x = Math.round(W * 0.15); x < Math.round(W * 0.85); x += 1) {
      const i = (y * W + x) * 3;
      const [r, g, b] = [rgb[i], rgb[i + 1], rgb[i + 2]];
      const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
      const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
      if (cb > 77 && cb < 127 && cr > 135 && cr < 173 && r > 60) { rows[y] += 1; cols[x] += 1; }
    }
  }
  const span = (arr) => {
    const max = Math.max(...arr);
    if (max < 8) return null;
    const on = arr.map((v) => v >= max * 0.3);
    return [on.indexOf(true), on.lastIndexOf(true)];
  };
  const [y1, y2] = span(rows) ?? [];
  const [x1, x2] = span(cols) ?? [];
  if (y1 === undefined || x1 === undefined || y2 - y1 < 40 || x2 - x1 < 40) return null;
  // The face, not the neck or arms: as tall as it is wide, from the top of the skin.
  const w = x2 - x1;
  return { x: x1, y: y1, w, h: Math.min(y2 - y1, Math.round(w * 1.1)) };
}

/** Fine detail in the face at time t (mean absolute Laplacian at N×N), or null without a face. */
async function detail(file, t) {
  const fit = `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}`;
  const box = faceBox(await rawFrame(file, t, `${fit},format=rgb24`, W * H * 3));
  if (!box) return null;
  const crop = `scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,crop=${box.w * 2}:${box.h * 2}:${box.x * 2}:${box.y * 2},scale=${N}:${N}:flags=area,format=gray`;
  const p = await rawFrame(file, t, crop, N * N);
  let sum = 0;
  for (let y = 1; y < N - 1; y += 1) for (let x = 1; x < N - 1; x += 1) {
    const i = y * N + x;
    sum += Math.abs(4 * p[i] - p[i - 1] - p[i + 1] - p[i - N] - p[i + N]);
  }
  return sum / ((N - 2) * (N - 2));
}
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

const vDur = await duration(values.video);
await ffmpeg(['-y', '-i', values.video, '-vf', 'fps=1,scale=216:-2,tile=12x5', '-frames:v', '1', out('sheet.jpg')]);
const summary = { video: values.video, seconds: Math.round(vDur * 10) / 10, sheet: out('sheet.jpg') };

if (values.source) {
  const sDur = await duration(values.source);
  // Not the same moments (the render is cut), but the same face throughout: medians compare.
  const vd = [];
  const sd = [];
  for (const q of SAMPLES) {
    const a = await detail(values.video, q * vDur);
    const b = await detail(values.source, q * sDur);
    if (a !== null) vd.push(a);
    if (b !== null) sd.push(b);
  }
  if (!vd.length || !sd.length) throw new Error('No face found to compare (is it a talking-head video?)');
  const ratio = median(vd) / median(sd);
  summary.wholeFaceEdgeEnergy = {
    render: Math.round(median(vd) * 10) / 10,
    recording: Math.round(median(sd) * 10) / 10,
    ratio: Math.round(ratio * 100) / 100,
    alarm: ratio < SOFTER,
    meaning: ratio < SOFTER ? 'ALARM: much less fine detail than the recording across the face; look at it' : 'no alarm from this proxy; it does not show the mouth is fine',
  };
  const at = 0.3;
  await ffmpeg(['-y', '-ss', (at * sDur).toFixed(2), '-i', values.source, '-ss', (at * vDur).toFixed(2), '-i', values.video, '-frames:v', '1',
    '-filter_complex', '[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,scale=540:960[a];[1:v]scale=540:960[b];[a][b]hstack', out('recording-vs-render.png')]);
  summary.compare = out('recording-vs-render.png');
}

const srt = values.srt ?? path.join(path.dirname(values.video), 'captions.srt');
if (fs.existsSync(srt)) {
  const cues = fs.readFileSync(srt, 'utf8').trim().split(/\r?\n\r?\n/).map((b) => b.split(/\r?\n/)).map(([, time, ...text]) => `${time.replace(/,\d+/g, '')}  ${text.join(' ')}`);
  fs.writeFileSync(out('captions.txt'), cues.join('\n'));
  summary.captions = { count: cues.length, file: out('captions.txt') };
}
summary.stillNeedsCreator = ['mouth, lips and teeth vs the real take (continuous playback, native crop, phone size)', 'voice and delivery with sound at normal speed', 'captions against the spoken words'];
console.log(JSON.stringify(summary, null, 1));
if (summary.wholeFaceEdgeEnergy?.alarm) process.exitCode = 1;
