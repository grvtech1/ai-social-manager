// One piece of "Show something real over the words" (src/media/over-piece.js), made from made-up files and read back: its
// frames, which picture of a clip it begins with, how a file fills it, and its colours. Its measures: over-words-place.test.js;
// the finished video: over-words-render.test.js.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ffmpeg, probe } from '../src/media/ffmpeg.js';
import { fillAbove } from '../public/v5/features/edit/over.shape.js';
import { insertCardBox } from '../src/media/insert-overlay.js';
import { encodeOver, shownSize } from '../src/media/over-piece.js';
import { splitFrame, svgToPngAsync } from '../src/media/slides.js';
import { labelTagPng } from '../src/media/split.js';
import { assertBt709, folder, near, PHONE, RED, redStill, redVideo, shown, skip } from './colour-helpers.js';
import { defaultSettings } from './helpers.js';
import { decode } from './insert-trace-fixture.js';
import { colourIn, numberedClip, numberIn, UPPER } from './over-words-video.js';

const settings = defaultSettings();
const half = splitFrame(settings, 'clipTop');
const zone = insertCardBox({ safeTop: settings.production.safeArea.top, headTopY: 745 });
const PAPER = [247, 242, 230];
const GREEN = [40, 160, 70];
const FRAMES = 12;

const piece = (dir, options) => encodeOver({ dir, out: 'over_0.mp4', moving: false, place: 'full', frames: FRAMES, half, zone, ...options });
const read = async (dir, file) => decode(file, dir, 'read');
const svg = async (dir, name, w, h, inside) => {
  const file = path.join(dir, name);
  fs.writeFileSync(file, await svgToPngAsync(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${inside}</svg>`));
  return file;
};
/** How many px wide and high (of 1080x1920) the picture's own red is in frame k. The wash behind it is a quarter darker and does not count. */
function redPart({ buf }, k = 0) {
  const on = [];
  for (let y = 0; y < 320; y += 1) for (let x = 0; x < 180; x += 1) {
    const c = colourIn(buf, k, { x: x * 6, y: y * 6, w: 6, h: 6 });
    if (Math.hypot(c[0] - RED[0], c[1] - RED[1], c[2] - RED[2]) < 40) on.push([x, y]);
  }
  const side = (i) => (Math.max(...on.map((p) => p[i])) - Math.min(...on.map((p) => p[i])) + 1) * 6;
  return { w: side(0), h: side(1) };
}

test('a clip: exactly its frames, silent, from the second he chose; when it is over its last picture stays', { skip }, async (t) => {
  const dir = folder(t);
  const file = await numberedClip(dir, 'clip', { seconds: 1, offset: 100 });
  const out = await piece(dir, { file, moving: true, from: 0.7 });
  const info = await probe(out);
  assert.deepEqual(info.streams.map((x) => x.codec_type), ['video']);
  assert.deepEqual([info.streams[0].width, info.streams[0].height, info.streams[0].r_frame_rate], [1080, 1920, '30/1']);
  await assertBt709(out);
  const { buf, count } = await read(dir, out);
  assert.equal(count, FRAMES);
  assert.deepEqual(Array.from({ length: count }, (_, k) => numberIn(buf, k)), [121, 122, 123, 124, 125, 126, 127, 128, 129, 129, 129, 129]);
});

test('a clip that starts after its own end shows its last picture', { skip }, async (t) => {
  const dir = folder(t);
  const file = await numberedClip(dir, 'clip', { seconds: 1, offset: 100 });
  const { buf, count } = await read(dir, await piece(dir, { file, moving: true, from: 4 }));
  assert.equal(count, FRAMES);
  assert.ok(numberIn(buf, 0) >= 126 && numberIn(buf, count - 1) === 129);
});

test('a clip whose pictures come unevenly begins with the one a player shows at that second', { skip }, async (t) => {
  const dir = folder(t);
  const even = await numberedClip(dir, 'even', { seconds: 3, offset: 100 });
  const file = path.join(dir, 'uneven.mp4');
  await ffmpeg(['-i', even, '-vf', "select='not(between(n,30,50))'", '-fps_mode', 'vfr', '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', file]);
  const { buf } = await read(dir, await piece(dir, { file, moving: true, from: 1.5, frames: 12 }));
  const seen = Array.from({ length: 12 }, (_, k) => numberIn(buf, k));
  assert.equal(seen[0], 129, `the picture of before the gap is still up at 1.5 s: ${seen}`);
  assert.ok(seen.indexOf(151) >= 5 && seen.indexOf(151) <= 7, `the next one comes at 1.7 s: ${seen}`);
});

test('a wide picture is shown whole over a wash of its own colours, a tall one fills the video; a circle stays a circle', { skip }, async (t) => {
  const dir = folder(t);
  const circle = (w, h) => `<rect width="${w}" height="${h}" fill="rgb(${GREEN})"/><circle cx="${w / 2}" cy="${h / 2}" r="${w / 5}" fill="rgb(${RED})"/>`;
  for (const [w, h] of [[1600, 900], [1080, 2300], [1000, 1000]]) {
    const at = await read(dir, await piece(dir, { file: await svg(dir, 'circle.png', w, h, circle(w, h)) }));
    const { w: wide, h: high } = redPart(at, FRAMES - 1);
    assert.ok(Math.abs(wide - high) <= 12, `${w}x${h}: ${wide} by ${high}`);
    assert.ok(Math.abs(wide - 432) <= 18, `${w}x${h}: its full width is the width of the video: ${wide}`);
    const corners = [[0, 0], [1050, 0], [0, 1890], [1050, 1890]].map(([x, y]) => colourIn(at.buf, FRAMES - 1, { x, y, w: 30, h: 30 }));
    assert.ok(corners.every((c) => c[1] > 60), `${w}x${h}: no black edge: ${JSON.stringify(corners)}`);
    if (w >= h) for (const c of corners) near(c, `${w}x${h}: the wash, a quarter darker`, GREEN.map((v) => v * 0.75), 14);
  }
});

test('the wash behind it goes from colour to colour without a step', { skip }, async (t) => {
  const dir = folder(t);
  const halves = '<rect width="1600" height="900" fill="rgb(224, 140, 20)"/><rect x="800" width="800" height="900" fill="rgb(40, 110, 80)"/>';
  const { buf } = await read(dir, await piece(dir, { file: await svg(dir, 'halves.png', 1600, 900, halves) }));
  const row = Array.from({ length: 90 }, (_, k) => colourIn(buf, FRAMES - 1, { x: k * 12, y: 300, w: 12, h: 12 }));
  const steps = row.slice(1).map((c, k) => Math.max(...c.map((v, i) => Math.abs(v - row[k][i]))));
  assert.ok(Math.max(...steps) <= 14, `12 px further on the colour is ${Math.max(...steps)} away at x = ${12 * (1 + steps.indexOf(Math.max(...steps)))}: ${steps}`);
});

test('a picture grows slowly and evenly; it begins whole and ends at its full width', { skip }, async (t) => {
  const dir = folder(t);
  const file = await svg(dir, 'wide.png', 1600, 900, `<rect width="1600" height="900" fill="rgb(${GREEN})"/><rect x="480" y="130" width="640" height="640" fill="rgb(${RED})"/>`);
  const at = await read(dir, await piece(dir, { file, frames: 30 }));
  const [start, end] = [redPart(at, 0).w, redPart(at, 29).w];
  assert.ok(end - start >= 6 && end - start <= 24, `from ${start} to ${end}`);
});

/** A JPEG with the note "turn me a quarter to the right" that phones write into a photo (EXIF orientation 6). */
function sideways(file, out) {
  const tiff = Buffer.from([0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0]);
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const size = Buffer.alloc(2);
  size.writeUInt16BE(body.length + 2);
  const jpeg = fs.readFileSync(file);
  fs.writeFileSync(out, Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xff, 0xe1]), size, body, jpeg.subarray(2)]));
  return out;
}

test('a photo that a phone stored sideways stands upright and is not cut as if it lay', { skip }, async (t) => {
  const dir = folder(t);
  // stored 1600 x 900 with red at its left third: turned to the right it is 900 x 1600 with red at the top
  const png = await svg(dir, 'lying.png', 1600, 900, `<rect width="1600" height="900" fill="rgb(${GREEN})"/><rect width="530" height="900" fill="rgb(${RED})"/>`);
  const jpg = path.join(dir, 'lying.jpg');
  await ffmpeg(['-i', png, '-q:v', '2', '-pix_fmt', 'yuvj444p', jpg]);
  const file = sideways(jpg, path.join(dir, 'photo.jpg'));
  assert.deepEqual(await shownSize(file, false), { iw: 900, ih: 1600 });
  const { buf } = await read(dir, await piece(dir, { file }));
  near(colourIn(buf, 0, { x: 480, y: 300, w: 120, h: 120 }), 'its top', RED, 12);
  near(colourIn(buf, 0, { x: 480, y: 1500, w: 120, h: 120 }), 'its lower part', GREEN, 12);
});

test('the see-through parts of a logo lie on paper, not on black', { skip }, async (t) => {
  const dir = folder(t);
  const file = await svg(dir, 'logo.png', 900, 1600, `<circle cx="450" cy="800" r="200" fill="rgb(${RED})"/>`);
  const { buf } = await read(dir, await piece(dir, { file }));
  near(colourIn(buf, 0, { x: 510, y: 930, w: 60, h: 60 }), 'the logo', RED, 6);
  near(colourIn(buf, 0, { x: 60, y: 200, w: 60, h: 60 }), 'round it', PAPER, 6);
});

test('the colours stay those of the file, whatever numbers it was made with', { skip }, async (t) => {
  const dir = folder(t);
  const files = [
    [await redStill(path.join(dir, 'red.png')), false],
    [await redVideo(path.join(dir, 'hd.mp4'), 'bt709', 'bt709'), true],
    [await redVideo(path.join(dir, 'sd.mp4'), 'smpte170m', 'smpte170m'), true],
    [await redVideo(path.join(dir, 'silent.mp4'), 'bt709'), true],
  ];
  for (const [file, moving] of files) near(await shown(await piece(dir, { file, moving }), PHONE, 540, 960), path.basename(file), RED, 4);
});

test('as a print: he is the same picture beside it, in step, and the file hangs in the free space above his head', { skip }, async (t) => {
  const dir = folder(t);
  const him = await numberedClip(dir, 'him', { seconds: 2, offset: 300 });
  const file = await redStill(path.join(dir, 'red.png'), '900x1600');
  const tall = path.join(dir, 'him-tall.mp4');
  await ffmpeg(['-i', him, '-vf', 'scale=1080:1920:flags=neighbor:out_color_matrix=bt709,format=yuv420p', '-an', '-bf', '2', '-c:v', 'libx264', '-preset', 'superfast', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', tall]);
  const out = await piece(dir, { file, place: 'print', him: tall, at: 17 });
  const { buf, count } = await read(dir, out);
  assert.deepEqual(Array.from({ length: count }, (_, k) => numberIn(buf, k)), Array.from({ length: FRAMES }, (_, k) => 317 + k));
  near(await shown(out, PHONE, 540, zone.y + Math.round(zone.h / 2)), 'the print', RED, 4);
  near(await shown(out, PHONE, 540, zone.y + 16), 'its paper edge', PAPER, 14);
});

/** His lower half, as the presenter encode makes it: here plain green. */
async function lowerHalf(dir, seconds) {
  const lower = path.join(dir, 'lower.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', `color=c=0x28A046:s=1080x${half.presH}:r=30:d=${seconds}`, '-vf', 'scale=out_range=tv:out_color_matrix=bt709,format=yuv420p', '-c:v', 'libx264', '-preset', 'superfast', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', lower]);
  return lower;
}

test('above him: the clip in the upper part, he in the lower one, both in step', { skip }, async (t) => {
  const dir = folder(t);
  const file = await numberedClip(dir, 'clip', { seconds: 2, offset: 300 });
  const out = await piece(dir, { file, moving: true, place: 'above', him: await lowerHalf(dir, 1), at: 3 });
  const { buf, count } = await read(dir, out);
  assert.deepEqual(Array.from({ length: count }, (_, k) => numberIn(buf, k, UPPER)), Array.from({ length: FRAMES }, (_, k) => 300 + k));
  near(await shown(out, PHONE, 540, half.seamY + 300), 'his part', GREEN, 4);
});

test('above him a picture too tall for that half is as wide as the video and goes down once, where the player has it at each second', { skip }, async (t) => {
  const dir = folder(t);
  // 3:4, so 340 px too tall there; black to row 900 of its 1440, then white
  const size = { iw: 900, ih: 1200 };
  const file = await svg(dir, 'tall.png', 900, 1200, '<rect width="900" height="1200" fill="#fff"/><rect width="900" height="750" fill="#000"/>');
  const him = await lowerHalf(dir, 4);
  const frames = 96;
  /** The row of the video at which its black ends, in each frame, at x (above the dark band of the seam). */
  const rows = async (options, x = 510) => {
    const { buf, count } = await read(dir, await piece(dir, { file, place: 'above', him, ...options }));
    return Array.from({ length: count }, (_, k) => 960 * (1 - colourIn(buf, k, { x, y: 0, w: 60, h: 960 })[0] / 255));
  };
  const seen = await rows({ frames });
  const rule = (k) => 900 - 340 * fillAbove(size, { w: 1080, h: half.clipH }, { seconds: frames / 30, at: k / 30 }).focus;
  assert.deepEqual([rule(0), rule(frames - 1)], [900, 560]);
  const off = seen.map((y, k) => Math.abs(y - rule(k)));
  assert.ok(Math.max(...off) <= 8, `the furthest is ${Math.max(...off)} px off, in frame ${off.indexOf(Math.max(...off))}`);
  // a section of the video that starts in the middle of it: the picture is where it is by then
  const part = await rows({ frames: 12, since: 42, of: frames }, 0);
  part.forEach((y, k) => assert.ok(Math.abs(y - rule(42 + k)) <= 8, `frame ${k} of the section: ${y}, not ${rule(42 + k)}`));
  // too short to be read on the way: its top, up to the edges of the video
  const short = await rows({ frames: FRAMES }, 0);
  assert.ok(short.every((y) => Math.abs(y - 900) <= 16), `${short}`);
});

test('an AI picture is shown whole, with the label "AI-generated" on it', { skip }, async (t) => {
  const dir = folder(t);
  const file = await svg(dir, 'made.png', 1080, 1920, `<rect width="1080" height="1920" fill="rgb(${GREEN})"/><rect width="1080" height="60" y="1860" fill="rgb(${RED})"/>`);
  const tag = { file: labelTagPng(dir, settings, 'AI-generated', 'tag_ai.png').file, x: settings.production.safeArea.left, y: settings.production.safeArea.top + 24 };
  const plain = await read(dir, await piece(dir, { file, whole: true }));
  const { buf } = await read(dir, await piece(dir, { file, whole: true, tag }));
  near(colourIn(buf, FRAMES - 1, { x: 480, y: 1878, w: 60, h: 24 }), 'its lowest edge is there, where a maker puts a mark', RED, 25);
  const box = { x: tag.x + 12, y: tag.y + 12, w: 60, h: 30 };
  assert.notDeepEqual(colourIn(buf, 0, box), colourIn(plain.buf, 0, box));
});
