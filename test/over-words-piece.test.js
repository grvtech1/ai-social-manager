// One piece of "Show something real over the words" (src/media/over-piece.js), made from made-up files and read back: its
// frames, which picture of a clip it begins with, how a file fills it, and its colours. The finished video: over-words-render.test.js.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ffmpeg, probe } from '../src/media/ffmpeg.js';
import { insertCardBox } from '../src/media/insert-overlay.js';
import { encodeOver, fillOf, printOf, shownSize } from '../src/media/over-piece.js';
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
/** How many px wide and high (of 1080x1920) the red part of frame k is. */
function redPart({ buf }, k = 0) {
  const on = [];
  for (let y = 0; y < 320; y += 1) for (let x = 0; x < 180; x += 1) {
    const c = colourIn(buf, k, { x: x * 6, y: y * 6, w: 6, h: 6 });
    if (Math.hypot(c[0] - RED[0], c[1] - RED[1], c[2] - RED[2]) < 60) on.push([x, y]);
  }
  const side = (i) => (Math.max(...on.map((p) => p[i])) - Math.min(...on.map((p) => p[i])) + 1) * 6;
  return { w: side(0), h: side(1) };
}

test('how a file fills its place: cut when little is lost, else whole; a long page from its top; an AI file never cut', () => {
  const full = { w: 1080, h: 1920 };
  assert.deepEqual(fillOf({ iw: 1080, ih: 1920 }, full), { fit: false, focus: 0.5 });
  assert.deepEqual(fillOf({ iw: 1080, ih: 2400 }, full), { fit: false, focus: 0.5 }, 'a phone screen, 20:9');
  assert.deepEqual(fillOf({ iw: 1920, ih: 1080 }, full), { fit: true });
  assert.deepEqual(fillOf({ iw: 1000, ih: 1000 }, full), { fit: true });
  assert.deepEqual(fillOf({ iw: 1080, ih: 5200 }, full), { fit: false, focus: 0 });
  assert.deepEqual(fillOf({ iw: 1080, ih: 1920 }, full, true), { fit: true });
  assert.deepEqual(fillOf({ iw: 1080, ih: 5200 }, full, true), { fit: true });
});

test('the print is as large as the free space above his head allows, and never leaves it, turned as it hangs', () => {
  const turned = ({ hole }) => ({ w: (hole.w + 44) * Math.cos(Math.PI / 90) + (hole.h + 44) * Math.sin(Math.PI / 90), h: (hole.w + 44) * Math.sin(Math.PI / 90) + (hole.h + 44) * Math.cos(Math.PI / 90) });
  for (const size of [{ iw: 1920, ih: 1080 }, { iw: 1000, ih: 1000 }, { iw: 1080, ih: 1920 }, { iw: 4000, ih: 700 }]) {
    const print = printOf(zone, size);
    const outer = turned(print);
    assert.ok(outer.w <= zone.w + 3 && outer.h <= zone.h + 3, `${JSON.stringify(size)}: ${JSON.stringify(outer)}`);
    assert.ok(outer.w > zone.w - 6 || outer.h > zone.h - 6, 'as large as it fits');
    assert.ok(Math.abs(print.hole.w / print.hole.h - Math.max(0.8, size.iw / size.ih)) < 0.02);
  }
  assert.ok(Math.abs(printOf(zone, { iw: 1080, ih: 1920 }, true).hole.w / printOf(zone, { iw: 1080, ih: 1920 }, true).hole.h - 0.5625) < 0.02, 'an AI file keeps its shape');
});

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

test('a wide picture is shown whole over a soft fill of itself, a tall one fills the video; a circle stays a circle', { skip }, async (t) => {
  const dir = folder(t);
  const circle = (w, h) => `<rect width="${w}" height="${h}" fill="rgb(${GREEN})"/><circle cx="${w / 2}" cy="${h / 2}" r="${w / 5}" fill="rgb(${RED})"/>`;
  for (const [w, h] of [[1600, 900], [1080, 2300], [1000, 1000]]) {
    const at = await read(dir, await piece(dir, { file: await svg(dir, 'circle.png', w, h, circle(w, h)) }));
    const { w: wide, h: high } = redPart(at, FRAMES - 1);
    assert.ok(Math.abs(wide - high) <= 12, `${w}x${h}: ${wide} by ${high}`);
    assert.ok(Math.abs(wide - 432) <= 18, `${w}x${h}: its full width is the width of the video: ${wide}`);
    const corners = [[0, 0], [1050, 0], [0, 1890], [1050, 1890]].map(([x, y]) => colourIn(at.buf, FRAMES - 1, { x, y, w: 30, h: 30 }));
    assert.ok(corners.every((c) => c[1] > 60), `${w}x${h}: no black edge: ${JSON.stringify(corners)}`);
  }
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

test('above him: the clip in the upper part, he in the lower one, both in step', { skip }, async (t) => {
  const dir = folder(t);
  const file = await numberedClip(dir, 'clip', { seconds: 2, offset: 300 });
  const lower = path.join(dir, 'lower.mp4'); // his lower half, as the presenter encode makes it: here plain green, brighter each frame
  await ffmpeg(['-f', 'lavfi', '-i', `color=c=0x28A046:s=1080x${half.presH}:r=30:d=1`, '-vf', 'scale=out_range=tv:out_color_matrix=bt709,format=yuv420p', '-c:v', 'libx264', '-preset', 'superfast', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', lower]);
  const out = await piece(dir, { file, moving: true, place: 'above', him: lower, at: 3 });
  const { buf, count } = await read(dir, out);
  assert.deepEqual(Array.from({ length: count }, (_, k) => numberIn(buf, k, UPPER)), Array.from({ length: FRAMES }, (_, k) => 300 + k));
  near(await shown(out, PHONE, 540, half.seamY + 300), 'his part', GREEN, 4);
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
