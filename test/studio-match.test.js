// Matching the person to the studio: their tones are graded towards the studio's light
// (deep blacks, a readable face, soft highlights), the lamp side is warmer than the far side,
// and the room is left untouched.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { defaultSettings } from './helpers.js';
import { paths, ensureDataDirs } from '../src/config.js';
import { ffmpeg, ffmpegVersion, probe } from '../src/media/ffmpeg.js';
import { svgToPng } from '../src/media/slides.js';
import { composeStudio, studioBackdropSvg, studioCacheKey } from '../src/media/matte.js';
import { STUDIO_MATCH, matchPlan, studioLightSvg, toneCurve } from '../src/media/studio-match.js';

const pointsOf = (curve) => [...curve.matchAll(/([\d.]+)\/([\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
const rising = (pts) => pts.every(([x, y], i) => i === 0 || (x > pts[i - 1][0] && y > pts[i - 1][1]));

test('a bright, flat clip: shadows down to black, highlights rolled off, face kept readable', () => {
  // Measured on the 507 recording after haze removal (0-255): shadows 51, mid-tones 99, highlights 231.
  const curve = toneCurve({ shadows: 51, mids: 99, highlights: 231 });
  assert.match(curve, /^curves=master='/);
  const pts = pointsOf(curve);
  assert.deepEqual(pts[0], [0, 0]);
  assert.deepEqual(pts[1], [0.2, STUDIO_MATCH.tone.shadows], 'measured shadows land on the studio black');
  assert.deepEqual(pts[2], [0.388, STUDIO_MATCH.tone.mids]);
  assert.deepEqual(pts[3], [0.906, STUDIO_MATCH.tone.highlights], 'shiny highlights are pulled down');
  assert.equal(pts.at(-1)[0], 1);
  assert.ok(rising(pts));
});

test('a clip from a dark room is lifted gently, never pushed past what it holds', () => {
  const pts = pointsOf(toneCurve({ shadows: 20, mids: 70, highlights: 170 }));
  const [, shadow, mid, high] = pts;
  assert.ok(shadow[1] <= shadow[0], 'shadows are never lifted');
  assert.ok(mid[1] > mid[0] && mid[1] - mid[0] <= STUDIO_MATCH.limits.midLift + 1e-9, `mid-tones lifted by ${(mid[1] - mid[0]).toFixed(3)}`);
  assert.ok(high[1] - high[0] <= STUDIO_MATCH.limits.highLift + 1e-9, 'highlights are not stretched');
  assert.ok(rising(pts));
});

test('missing or impossible measurements fall back to a gentle fixed curve', () => {
  const fallback = toneCurve(null);
  assert.ok(rising(pointsOf(fallback)));
  for (const bad of [{}, { shadows: 200, mids: 100, highlights: 50 }, { shadows: 90, mids: 90, highlights: 90 }, { shadows: Number.NaN, mids: 80, highlights: 200 }, { shadows: 0, mids: 255, highlights: 255 }]) {
    const pts = pointsOf(toneCurve(bad));
    assert.ok(rising(pts), `${JSON.stringify(bad)} → ${JSON.stringify(pts)}`);
    assert.ok(pts.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y) && x >= 0 && x <= 1 && y >= 0 && y <= 1));
  }
});

test('the plan holds every part of the match, and its cache key is its own', () => {
  const plan = matchPlan({ shadows: 51, mids: 99, highlights: 231 });
  assert.match(plan.rgb, /^curves=master='[^']+',colorbalance=/);
  assert.match(plan.yuv, /cas=/);
  assert.ok(plan.light > 0 && plan.light < 1 && plan.wrap > 0 && plan.wrap <= 1 && plan.grain >= 0);
  assert.match(studioLightSvg(1080, 1920), /^<svg[^>]+width="1080"[^>]+height="1920"/);
  const s = defaultSettings();
  assert.notEqual(studioCacheKey('abc', s, 'clear'), studioCacheKey('abc', s, 'crisp'));
});

/** Average [r, g, b] of a 24×24 patch of one frame. */
async function rgbAt(dir, file, x, y) {
  const raw = path.join(dir, `px-${x}-${y}.raw`);
  await ffmpeg(['-ss', '0.5', '-i', file, '-frames:v', '1', '-vf', `crop=24:24:${x}:${y},format=rgb24`, '-f', 'rawvideo', raw]);
  const b = fs.readFileSync(raw);
  const sum = [0, 0, 0];
  for (let i = 0; i < b.length; i += 1) sum[i % 3] += b[i];
  return sum.map((v) => v / (b.length / 3));
}

test('real frames: the person takes the studio light, the room stays as designed', { skip: !ffmpegVersion() && 'FFmpeg not installed', timeout: 240_000 }, async () => {
  ensureDataDirs();
  const dir = fs.mkdtempSync(path.join(paths.data, 'match-'));
  const settings = defaultSettings();
  // A flat, bright, slightly warm "person" filling the frame; the matte keeps a wide centre block.
  const clip = path.join(dir, 'cam.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0xC8B8A8:s=720x1280:r=30:d=1', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=1', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', clip]);
  const matte = path.join(dir, 'matte.mkv');
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=black:s=256x448:r=15:d=1', '-vf', 'drawbox=x=32:y=112:w=192:h=224:color=white:t=fill,format=gray', '-c:v', 'ffv1', matte]);
  const backdrop = path.join(dir, 'backdrop.png');
  fs.writeFileSync(backdrop, svgToPng(studioBackdropSvg(settings)));
  const plain = await composeStudio({ dir, video: clip, matte, backdrop, out: path.join(dir, 'plain.mp4'), grade: 'crisp' });
  const match = matchPlan({ shadows: 60, mids: 185, highlights: 215 });
  const matched = await composeStudio({ dir, video: clip, matte, backdrop, out: path.join(dir, 'matched.mp4'), grade: 'clear', colour: 'null', match });
  // Inside the person: left (lamp side) and right, at the same height.
  const [leftPlain, left, right] = [await rgbAt(dir, plain, 180, 620), await rgbAt(dir, matched, 180, 620), await rgbAt(dir, matched, 520, 620)];
  const luma = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  assert.ok(luma(left) < luma(leftPlain) - 25, `the bright flat person is brought down: ${luma(leftPlain).toFixed(0)} → ${luma(left).toFixed(0)}`);
  assert.ok(left[0] - left[2] > right[0] - right[2] + 6, `lamp side warmer than the far side: ${left.map(Math.round)} vs ${right.map(Math.round)}`);
  // The room, far from the person, is the same picture with or without the match (grain aside).
  const [roomPlain, room] = [await rgbAt(dir, plain, 40, 60), await rgbAt(dir, matched, 40, 60)];
  assert.ok(Math.abs(luma(roomPlain) - luma(room)) < 6, `room ${luma(roomPlain).toFixed(1)} vs ${luma(room).toFixed(1)}`);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a clip with no sound still ends at its own length (it once ran until the disk filled)', { skip: !ffmpegVersion() && 'FFmpeg not installed', timeout: 180_000 }, async () => {
  ensureDataDirs();
  const dir = fs.mkdtempSync(path.join(paths.data, 'match-silent-'));
  const settings = defaultSettings();
  // What the jump cuts hand over: picture only, no audio stream.
  const clip = path.join(dir, 'cam.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x8090A0:s=360x640:r=30:d=1.5', '-pix_fmt', 'yuv420p', '-an', clip]);
  const matte = path.join(dir, 'matte.mkv');
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=black:s=256x448:r=15:d=1.5', '-vf', 'drawbox=x=64:y=112:w=128:h=224:color=white:t=fill,format=gray', '-c:v', 'ffv1', matte]);
  const backdrop = path.join(dir, 'backdrop.png');
  fs.writeFileSync(backdrop, svgToPng(studioBackdropSvg(settings)));
  for (const [name, match] of [['matched', matchPlan({ shadows: 60, mids: 130, highlights: 200 })], ['plain', null]]) {
    const out = await composeStudio({ dir, video: clip, matte, backdrop, out: path.join(dir, `${name}.mp4`), grade: 'clear', colour: 'null', match });
    const seconds = Number((await probe(out)).format.duration);
    assert.ok(Math.abs(seconds - 1.5) < 0.15, `${name}: ${seconds} s for a 1.5 s clip`);
  }
  assert.deepEqual(fs.readdirSync(dir).filter((f) => /studio_(light|backdrop_soft)/.test(f)), [], 'the match layers are removed again');
  fs.rmSync(dir, { recursive: true, force: true });
});
