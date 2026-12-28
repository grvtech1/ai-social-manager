// His picture moved down with his own wall going on above it: measured on the pixels of the app's own encode of a made-up take, a red head before a textured wall.
import './helpers.js';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { freshDb, settingsFor } from './helpers.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { coverFaceSvg, svgToPng } from '../src/media/slides.js';
import { encodePresenter, JUMP_ZOOM } from '../src/media/split.js';
import { wallAbove } from '../src/media/wall-above.js';
import { wallRows } from '../public/v5/features/edit/place.rule.js';
import { roomSvg } from './room-fixture.js';

const [W, H] = [1080, 1920];
const HAIR = 520;
const FACE = 768;
const SHIFT = 300;
const skip = !ffmpegVersion() && 'FFmpeg not installed';

const SECONDS = 1.6;
let folder = null;
after(() => folder && fs.rmSync(folder, { recursive: true, force: true }));

/** The take, its matte, and pictures of what the app makes of them; made once for all the tests. */
let ready = null;
const made = () => { ready ??= make(); return ready; };
async function make() {
  fs.mkdirSync(paths.tmp, { recursive: true });
  const dir = fs.mkdtempSync(path.join(paths.tmp, 'wall-above-'));
  folder = dir;
  const at = (name) => path.join(dir, name);
  fs.writeFileSync(at('room.png'), svgToPng(roomSvg({ hair: HAIR, face: FACE })));
  fs.writeFileSync(at('matte.png'), svgToPng(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="${W}" height="${H}"/><rect x="200" width="600" height="${H}" fill="#fff"/></svg>`));
  const clip = (from, to, grain) => ffmpeg(['-y', '-loop', '1', '-framerate', '30', '-t', String(SECONDS), '-i', at(from), '-vf', `scale=out_color_matrix=bt709:out_range=tv${grain},format=yuv420p`, '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '16', at(to)]);
  await clip('room.png', 'take.mp4', ',noise=alls=5:allf=t');
  await clip('matte.png', 'matte.mp4', '');
  const settings = settingsFor(freshDb('wall-above'));
  const encode = (out, more) => encodePresenter({ dir, settings, pkg: { presenter: { mode: 'camera' } }, asset: { path: at('take.mp4') }, total: SECONDS, narrationWav: null, frame: { presH: H }, sceneStarts: [0], cutTimes: [0.8], faceAt: FACE / H, stand: { cropY: 0, shift: 0, hairAt: HAIR }, out, ...more });
  const grey = async (file, seconds) => {
    await ffmpeg(['-y', '-ss', String(seconds), '-i', file, '-frames:v', '1', '-vf', 'format=gray', '-f', 'rawvideo', at('one.gray')]);
    return fs.readFileSync(at('one.gray'));
  };
  return { dir, at, encode, grey, settings };
}

const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
const row = (pic, y) => pic.subarray(y * W, (y + 1) * W);
const differ = (a, b) => { let sum = 0; for (let i = 0; i < a.length; i += 1) sum += Math.abs(a[i] - b[i]); return sum / a.length; };
const rows = (from, to) => Array.from({ length: to - from }, (_, i) => from + i);
/** How much of its fine texture a row has: the mean step from one pixel to the one four further on. */
const texture = (pic, y) => { const line = row(pic, y); let sum = 0; for (let x = 0; x + 4 < W; x += 1) sum += Math.abs(line[x] - line[x + 4]); return sum / (W - 4); };

test('his picture comes down untouched and his wall goes on above it: no seam, no smear, the same light, and still while he is', { skip }, async () => {
  const { encode, grey } = await made();
  const down = { cropY: 0, shift: SHIFT, hairAt: HAIR + SHIFT, measured: true };
  const plain = await grey(await encode('plain.mp4', {}), 0.5);
  const moved = await encode('moved.mp4', { stand: down, faceAt: (FACE + SHIFT) / H });
  const [pic, later] = [await grey(moved, 0.5), await grey(moved, 0.7)];
  assert.ok(differ(pic.subarray(SHIFT * W), plain.subarray(0, (H - SHIFT) * W)) < 3, 'below the join it is his picture, to the pixel');
  // the join is no larger a step than those of his own wall
  const steps = (from, to) => rows(from, to).map((y) => differ(row(pic, y), row(pic, y + 1)));
  const usual = steps(SHIFT + 10, SHIFT + HAIR - 40);
  assert.ok(steps(SHIFT - 3, SHIFT + 2).every((step) => step <= Math.max(...usual)), `${steps(SHIFT - 3, SHIFT + 2)} against ${Math.max(...usual)}`);
  // no band of smear on it: the texture runs on over the join and gets softer slowly
  const wall = mean(rows(SHIFT + 20, SHIFT + 220).map((y) => texture(pic, y)));
  assert.ok(mean(rows(SHIFT - 30, SHIFT).map((y) => texture(pic, y))) > wall * 0.75, 'just above the join it is as sharp as his wall');
  const softness = [SHIFT - 40, SHIFT - 100, SHIFT - 160, SHIFT - 220].map((y) => mean(rows(y - 15, y + 15).map((k) => texture(pic, k))));
  assert.ok(softness.every((v, i) => i === 0 || v <= softness[i - 1] * 1.1), `softer towards the edge of the frame: ${softness}`);
  // the light of the wall, on the left and on the right, at the very top as well
  for (const [x0, x1] of [[0, 360], [720, 1080]]) {
    const light = (from, to) => mean(rows(from, to).map((y) => mean([...row(pic, y).subarray(x0, x1)])));
    const his = light(SHIFT + 20, SHIFT + 300);
    for (const [from, to] of [[0, 40], [100, 200], [SHIFT - 40, SHIFT]]) assert.ok(Math.abs(light(from, to) - his) < 6, `rows ${from} to ${to}, from ${x0}: ${light(from, to)} against ${his}`);
  }
  assert.ok(differ(pic.subarray(0, SHIFT * W), later.subarray(0, SHIFT * W)) <= differ(pic.subarray(SHIFT * W, 2 * SHIFT * W), later.subarray(SHIFT * W, 2 * SHIFT * W)) + 0.2, 'nothing moves up there but the grain');
});

test('the punch-in grows round his own face, and his matte goes through the same move with nothing of him above the join', { skip }, async () => {
  const { at, encode, grey } = await made();
  const stand = { cropY: 0, shift: SHIFT, hairAt: HAIR + SHIFT, measured: true };
  const faceAt = (FACE + SHIFT) / H;
  // his head is darker in grey than the wall round it: its top is the first dark row of the column through it
  const top = (pic) => rows(200, FACE + SHIFT).find((y) => [0, 1, 2, 3].every((k) => pic[(y + k) * W + 540] < 92));
  const file = await encode('moved.mp4', { stand, faceAt });
  const [first, zoomed] = [top(await grey(file, 0.5)), top(await grey(file, 1.2))];
  const grown = FACE + SHIFT - (FACE - HAIR) * (1 + JUMP_ZOOM); // round the middle of his face
  assert.ok(Math.abs(first - (HAIR + SHIFT)) <= 4 && Math.abs(zoomed - grown) <= 4, `his hair at ${first}, in the punch-in at ${zoomed} for ${grown}`);
  const matte = await grey(await encode('moved_matte.mp4', { stand, faceAt, alpha: true, sourceFile: at('matte.mp4') }), 0.5);
  assert.ok(matte.subarray(0, (SHIFT - 2) * W).every((v) => v < 3), 'he is not in the wall above him');
  assert.ok(matte[(SHIFT + 4) * W + 500] > 230 && matte[1500 * W + 500] > 230);
});

test('a gap taller than the wall over his hair is filled back and forth; a head at the very top still gives a few rows', () => {
  assert.deepEqual(wallRows(300, 520), { rows: 300, times: 1 });
  assert.deepEqual(wallRows(480, 200), { rows: 176, times: 3 });
  assert.deepEqual(wallRows(300, 10), { rows: 16, times: 19 });
});

test('the cover stands him in the same place with the same wall, and its title stays above his hair', { skip }, async () => {
  const { at, grey, settings } = await made();
  const place = { scale: 1, cropY: 0, shift: SHIFT, faceAt: (FACE + SHIFT) / H, hairAt: HAIR + SHIFT - 250, measured: true };
  const cover = coverFaceSvg({ presenter: {}, cover: {} }, settings, { file: at('room.png'), width: W, height: H }, 'Ek line jo upar rehti hai', place);
  fs.writeFileSync(at('cover.png'), svgToPng(cover.svg));
  const pic = await grey(at('cover.png'), 0);
  const take = await grey(at('room.png'), 0);
  // left of the title's box, down the frame
  const strip = (from, x0, x1) => (y) => [...row(from, y).subarray(x0, x1)];
  const moved = rows(SHIFT + 5, SHIFT + 250).map((y) => differ(strip(pic, 0, 60)(y), strip(take, 0, 60)(y - SHIFT)));
  assert.ok(mean(moved) < 3, `his picture ${SHIFT} rows lower: ${mean(moved)}`);
  const join = differ(strip(pic, 0, 60)(SHIFT - 1), strip(pic, 0, 60)(SHIFT));
  assert.ok(join < 14, `the join on the cover: ${join}`);
  const [light, his] = [mean(strip(pic, 0, 60)(20)), mean(rows(0, 200).map((y) => mean(strip(take, 0, 60)(y))))];
  assert.ok(Math.abs(light - his) < 8, `the top of the cover has the light of his wall: ${light} against ${his}`);
});

test('a wall of any height keeps the colours of his own: a few rows of it have no stripes', { skip }, async (t) => {
  const dir = fs.mkdtempSync(path.join(paths.tmp, 'wall-colours-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const shift of [2, 8, 18, 36, 72, 102, 120, 140, 300]) {
    const file = path.join(dir, `${shift}.rgb`);
    await ffmpeg(['-filter_complex', `color=c=0xB0A898:s=1080x1920:r=30:d=0.1,format=yuv420p[a];${wallAbove({ w: 1080, h: 1920, shift, hair: 353, from: '[a]', to: '[b]' })};[b]crop=1080:${shift}:0:0,format=rgb24[c]`, '-map', '[c]', '-frames:v', '1', '-f', 'rawvideo', file]);
    const off = fs.readFileSync(file).reduce((most, v, i) => Math.max(most, Math.abs(v - [0xB0, 0xA8, 0x98][i % 3])), 0);
    assert.ok(off <= 6, `${shift} rows of wall: a colour is ${off} off`);
  }
});
