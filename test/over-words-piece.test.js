// One piece of "Show something real over the words" (src/media/over-piece.js), made from made-up files and read back: its
// frames, which picture of a clip it begins with, how a file fills it, and its colours. Its measures: over-words-place.test.js;
// the finished video: over-words-render.test.js.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ffmpeg, probe } from '../src/media/ffmpeg.js';
import { fillAbove, seamFor, SLIDE, slideAt } from '../public/v5/features/edit/over.shape.js';
import { frameReader } from '../src/media/footage-render-frames.js';
import { insertCardBox } from '../src/media/insert-overlay.js';
import { encodeOver, shownSize } from '../src/media/over-piece.js';
import { halfOf } from '../src/media/over-captions.js';
import { svgToPngAsync } from '../src/media/slides.js';
import { labelTagPng } from '../src/media/split.js';
import { assertBt709, folder, near, PHONE, RED, redStill, redVideo, shown, skip } from './colour-helpers.js';
import { defaultSettings } from './helpers.js';
import { decode } from './insert-trace-fixture.js';
import { colourIn, halvesAt, numberedClip, numberIn } from './over-words-video.js';

const settings = defaultSettings();
const half = halfOf(settings, { hairAt: 534, neckAt: 1119 });
const zone = insertCardBox({ safeTop: settings.production.safeArea.top, headTopY: 745 });
const PAPER = [247, 242, 230];
const GREEN = [40, 160, 70];
const HEAD = [40, 70, 200];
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

/** His whole picture, as the presenter encode makes it: here plain green, with a made-up head (one block, `wide`) if its rows are given. */
async function himself(dir, seconds, head = null, wall = GREEN, wide = 400) {
  const [hair, chin] = head ?? [0, 0];
  const pic = await svg(dir, 'him.png', 1080, 1920, `<rect width="1080" height="1920" fill="rgb(${wall})"/><rect x="${540 - wide / 2}" y="${hair}" width="${wide}" height="${chin - hair}" fill="rgb(${HEAD})"/>`);
  const him = path.join(dir, 'him.mp4');
  await ffmpeg(['-loop', '1', '-i', pic, '-t', String(seconds), '-r', '30', '-vf', 'scale=out_range=tv:out_color_matrix=bt709,format=yuv420p', '-c:v', 'libx264', '-preset', 'superfast', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', him]);
  return him;
}

/** The first row and the one after the last of a colour in the middle column of frame k. */
async function rowsOf(file, colour, k) {
  const reader = frameReader(file, { first: k, count: 1, width: 1080, height: 1920 });
  try {
    const picture = await reader.next();
    const on = Array.from({ length: 1920 }, (_, y) => y).filter((y) => Math.hypot(...[0, 1, 2].map((c) => picture[4 * (y * 1080 + 540) + c] - colour[c])) < 40);
    return [on[0], on.at(-1) + 1];
  } finally {
    await reader.stop();
  }
}

test('above him: the clip in the upper part, he under it, both in step', { skip }, async (t) => {
  const dir = folder(t);
  const file = await numberedClip(dir, 'clip', { seconds: 2, offset: 300 });
  const out = await piece(dir, { file, moving: true, place: 'above', him: await himself(dir, 1), at: 3 });
  const { buf, count } = await read(dir, out);
  assert.deepEqual(Array.from({ length: count }, (_, k) => numberIn(buf, k, halvesAt(half).upper)), Array.from({ length: FRAMES }, (_, k) => 300 + k));
  near(await shown(out, PHONE, 540, seamFor(half, { iw: 1080, ih: 1920 }).seam + 300), 'his part', GREEN, 4);
});

test('above him, every size of head: his hair is whole under the caption, and his chin above the line of the platform', { skip }, async (t) => {
  const dir = folder(t);
  for (const [who, head, [iw, ih]] of [['usual', [534, 1119], [1600, 1000]], ['near', [200, 1180], [1000, 1000]], ['far', [700, 950], [900, 1200]], ['cut by the edge', [0, 820], [1600, 900]]]) {
    const him = await himself(dir, 1, head);
    const rows = halfOf(settings, { hairAt: head[0], neckAt: head[1] });
    const { seam, captionBottom, scale, y } = seamFor(rows, { iw, ih });
    const file = await svg(dir, 'file.png', iw, ih, `<rect width="${iw}" height="${ih}" fill="rgb(${RED})"/>`);
    const [hair, chin] = await rowsOf(await piece(dir, { file, place: 'above', him, half: rows }), HEAD, 5);
    assert.ok(Math.abs(hair - (y + scale * head[0])) <= 4 && Math.abs(chin - (y + scale * head[1])) <= 4, `${who}: ${hair} to ${chin}, not ${y + scale * head[0]} to ${y + scale * head[1]}`);
    assert.ok(hair >= captionBottom + 6 && hair >= seam - 2, `${who}: the hair begins at ${hair}, the caption ends at ${captionBottom}`);
    assert.ok(chin <= rows.line, `${who}: the chin ends at ${chin}, the platform begins at ${rows.line}`);
  }
});

test('above him, a head that comes very close: the video is made, and he fills his part down to the bottom', { skip }, async (t) => {
  const dir = folder(t);
  const file = await svg(dir, 'file.png', 1920, 1080, `<rect width="1920" height="1080" fill="rgb(${RED})"/>`);
  for (const rows of [1100, 1136, 1150, 1200]) {
    const head = [300, 300 + rows];
    const out = await piece(dir, { file, place: 'above', him: await himself(dir, 1, head), half: halfOf(settings, { hairAt: head[0], neckAt: head[1] }) });
    near(await shown(out, PHONE, 30, 1916), `${rows} rows: the last row`, GREEN, 8);
  }
});

test('above him, a head that makes him smaller: the wall at his sides has its own colour in every column', { skip }, async (t) => {
  const dir = folder(t);
  const wall = [196, 158, 117];
  const file = await svg(dir, 'file.png', 1920, 1080, `<rect width="1920" height="1080" fill="rgb(${RED})"/>`);
  // rows of his head: he gets smaller by a few columns from about 726 on; the last ones leave wider sides. Once green is no proof here: the colours went wrong on some computers only
  for (const rows of [715, 718, 722, 726, 727, 728, 731, 735, 740, 742, 771, 1120, 1132]) {
    const head = [300, 300 + rows];
    const out = await piece(dir, { file, place: 'above', him: await himself(dir, 1, head, wall), half: halfOf(settings, { hairAt: head[0], neckAt: head[1] }) });
    const reader = frameReader(out, { first: 5, count: 1, width: 1080, height: 1920 });
    const picture = await reader.next();
    await reader.stop();
    const off = (x) => Math.max(...wall.map((c, i) => Math.abs(picture[4 * (1800 * 1080 + x) + i] - c)));
    const wrong = Array.from({ length: 1080 }, (_, x) => x).filter((x) => (x < 300 || x > 780) && off(x) > 5);
    assert.deepEqual(wrong.map((x) => `${x}: ${off(x)}`).slice(0, 12), [], `${rows} rows`);
  }
});

test('above him, a head that makes him much smaller: beside him his wall goes on, never a second piece of his head', { skip }, async (t) => {
  const dir = folder(t);
  const file = await svg(dir, 'file.png', 1920, 1080, `<rect width="1920" height="1080" fill="rgb(${RED})"/>`);
  const head = [300, 1500];
  const out = await piece(dir, { file, place: 'above', him: await himself(dir, 1, head, GREEN, 840), half: halfOf(settings, { hairAt: head[0], neckAt: head[1] }) });
  const { buf } = await read(dir, out);
  for (const x of [0, 30, 60, 990, 1020, 1050]) for (let y = 1200; y < 1900; y += 60) near(colourIn(buf, 5, { x, y, w: 30, h: 30 }), `at ${x}, ${y}`, GREEN, 10);
});

test('the rows of the caption go softly from the colour above to the colour below, without a hard edge', { skip }, async (t) => {
  const dir = folder(t);
  const file = await svg(dir, 'two.png', 1600, 1000, '<rect width="1600" height="1000" fill="#207040"/><rect y="560" width="1600" height="440" fill="#e0a020"/>');
  const { seam, up } = seamFor(half, { iw: 1600, ih: 1000 });
  const reader = frameReader(await piece(dir, { file, place: 'above', him: await himself(dir, 1) }), { first: 5, count: 1, width: 1080, height: 1920 });
  const picture = await reader.next();
  await reader.stop();
  const steps = Array.from({ length: seam - up - 14 }, (_, i) => Math.abs(picture[4 * ((up + 4 + i) * 1080 + 540)] - picture[4 * ((up + 3 + i) * 1080 + 540)]));
  assert.ok(Math.max(...steps) <= 12, `a step of ${Math.max(...steps)}`);
});

test('above him the picture comes in while he moves down and goes again while he moves up: no frame jumps, and none shows a gap', { skip }, async (t) => {
  const dir = folder(t);
  const frames = 40;
  const size = { iw: 1600, ih: 1000 };
  const file = await svg(dir, 'file.png', 1600, 1000, `<rect width="1600" height="1000" fill="rgb(${RED})"/>`);
  const out = await piece(dir, { file, place: 'above', him: await himself(dir, 2, [534, 1119]), frames, slide: { arrives: true, leaves: true } });
  const { y } = seamFor(half, size);
  const { buf } = await read(dir, out);
  const hair = Array.from({ length: frames }, (_, k) => {
    const at = Array.from({ length: 320 }, (_, row) => row * 6).find((row) => Math.hypot(...colourIn(buf, k, { x: 510, y: row, w: 60, h: 6 }).map((c, i) => c - HEAD[i])) < 40);
    assert.ok(Array.from({ length: 320 }, (_, row) => colourIn(buf, k, { x: 60, y: row * 6, w: 60, h: 6 })).every((c) => Math.max(...c) > 40), `frame ${k} has black rows: ${Array.from({ length: 320 }, (_, row) => row * 6).filter((row) => Math.max(...colourIn(buf, k, { x: 60, y: row, w: 60, h: 6 })) <= 40)}`);
    return at;
  });
  hair.forEach((row, k) => assert.ok(Math.abs(row - (534 + y * slideAt(k, frames, { arrives: true, leaves: true }))) <= 12, `frame ${k}: his hair at ${row}`));
  // a section that ends 3 frames before the picture: the same frames
  const early = await piece(dir, { out: 'over_1.mp4', file, place: 'above', him: path.join(dir, 'him.mp4'), frames: frames - 3, slide: { arrives: true, leaves: true, rest: 3 } });
  const cut = await read(dir, early);
  for (const k of [0, 5, 20, frames - 8, frames - 5, frames - 4]) near(colourIn(cut.buf, k, { x: 510, y: 540, w: 60, h: 6 }), `frame ${k} of a section`, colourIn(buf, k, { x: 510, y: 540, w: 60, h: 6 }), 12);
  assert.ok(hair[0] > 534 && hair[SLIDE - 1] === hair[SLIDE] && hair.at(-1) > 520, `${hair}`);
});

test('above him a picture too tall for that part is as wide as the video and goes down once, where the player has it at each second', { skip }, async (t) => {
  const dir = folder(t);
  // 3:4, so 1440 rows there; black to row 720 of them, then white
  const size = { iw: 900, ih: 1200 };
  const file = await svg(dir, 'tall.png', 900, 1200, '<rect width="900" height="1200" fill="#fff"/><rect width="900" height="600" fill="#000"/>');
  const him = await himself(dir, 5);
  const { up } = seamFor(half, size);
  const frames = 144;
  /** The row of the video at which its black ends, in each frame. */
  const rows = async (options) => {
    const { buf, count } = await read(dir, await piece(dir, { file, place: 'above', him, ...options }));
    const h = 6 * Math.floor(up / 6);
    return Array.from({ length: count }, (_, k) => h * (1 - colourIn(buf, k, { x: 510, y: 0, w: 60, h })[0] / 255));
  };
  const seen = await rows({ frames });
  const rule = (k) => 720 - (1440 - up) * fillAbove(size, { w: 1080, h: up }, { seconds: frames / 30, at: k / 30 }).focus;
  assert.deepEqual([rule(0), rule(frames - 1)], [720, up - 720]);
  const off = seen.map((y, k) => Math.abs(y - rule(k)));
  assert.ok(Math.max(...off) <= 10, `the furthest is ${Math.max(...off)} px off, in frame ${off.indexOf(Math.max(...off))}`);
  // a section of the video that starts in the middle of it: the picture is where it is by then
  const part = await rows({ frames: 12, since: 60, of: frames });
  part.forEach((y, k) => assert.ok(Math.abs(y - rule(60 + k)) <= 10, `frame ${k} of the section: ${y}, not ${rule(60 + k)}`));
  // too short to be read on the way: its top
  const short = await rows({ frames: FRAMES });
  assert.ok(short.every((y) => Math.abs(y - 720) <= 16), `${short}`);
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
