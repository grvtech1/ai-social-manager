// Covers: his face large without upscaling, huge words inside every platform crop, the accent word marked.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import './helpers.js';
import { H, W, svgToPng } from '../src/media/slides.js';
import { LOOKS, SAFE, fitWords, parseLine, placePicture, proThumbnailSvg, thumbnailSvg } from '../src/media/thumbnail.js';
import { PROP_NAMES, propSvg } from '../src/media/thumb-props.js';

function stillFile(width, height) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'thumb-')), 'still.png');
  fs.writeFileSync(file, svgToPng(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#8a8a8a"/><ellipse cx="${width / 2}" cy="${height * 0.45}" rx="${width * 0.14}" ry="${height * 0.12}" fill="#b07a55"/></svg>`));
  return file;
}

test('the accent word is marked with *…* and keeps its punctuation', () => {
  assert.deepEqual(parseLine(' ChatGPT  *bhool*  gaya? '), [{ w: 'ChatGPT' }, { w: 'bhool', accent: true }, { w: 'gaya?' }]);
  assert.deepEqual(parseLine('AI ko *card?* doge'), [{ w: 'AI' }, { w: 'ko' }, { w: 'card?', accent: true }, { w: 'doge' }]);
  assert.deepEqual(parseLine('*FAKE*?'), [{ w: 'FAKE?', accent: true }]);
});

test('the picture always covers the canvas and the face is never upscaled', () => {
  // 4K take, face 560 px tall: zoom in to the full face size without passing the take's own pixels.
  const big = placePicture({ iw: 2160, ih: 3840, face: { cx: 1080, cy: 1500, h: 560 } });
  assert.ok(big.scale <= 1 && big.scale >= W / 2160);
  assert.ok(big.x <= 0 && big.y <= 0 && big.x + big.w >= W && big.y + big.h >= H, 'no empty edge');
  // A 1080p final: already canvas size, so no zoom at all.
  const small = placePicture({ iw: 1080, ih: 1920, face: { cx: 540, cy: 700, h: 300 } });
  assert.equal(small.scale, 1);
  // His head near the top of the take: the picture moves down (a blurred band fills the top), up to half the canvas.
  const high = placePicture({ iw: 2160, ih: 3840, face: { cx: 1080, cy: 450, h: 640 } });
  assert.ok(high.shift > 0 && high.shift <= H / 2, `shift ${high.shift}`);
  assert.ok(high.y + high.h >= H && high.x <= 0 && high.x + high.w >= W, 'sides and bottom still covered');
  // A face near the edge: the picture stays on the canvas instead of centring the face.
  const edge = placePicture({ iw: 2160, ih: 3840, face: { cx: 100, cy: 3700, h: 400 } });
  assert.ok(edge.x <= 0 && edge.x + edge.w >= W && edge.y + edge.h >= H);
});

test('words shrink to fit three lines; a too-long line is reported, not clipped silently', () => {
  const short = fitWords(parseLine('ChatGPT *bhool* gaya?'), W - 2 * SAFE.side);
  assert.equal(short.overflow, false);
  assert.ok(short.size >= 132, `big words (got ${short.size})`);
  const long = fitWords(parseLine('Ye bahut lambi line hai jo kisi bhi cover par teen line mein kabhi fit nahi ho sakti hai yaar'), W - 2 * SAFE.side);
  assert.equal(long.overflow, true);
});

test('every look renders inside the safe area with the accent colour; problems are named', () => {
  const file = stillFile(1440, 2560);
  const still = { file, width: 1440, height: 2560, face: { cx: 720, cy: 1150, h: 620 } };
  for (const look of LOOKS) {
    const { svg, issues } = thumbnailSvg({ still, line: 'ChatGPT *bhool* gaya?', look, badge: '1 FIX' });
    assert.match(svg, /^<svg[^>]+width="1080" height="1920"/);
    assert.match(svg, /bhool/);
    assert.ok(!issues.some((i) => /safe area/.test(i)), `${look}: ${issues.join('; ')}`);
    const png = svgToPng(svg);
    assert.equal(png.readUInt32BE(16), W);
    assert.equal(png.readUInt32BE(20), H);
  }
  assert.match(thumbnailSvg({ still, line: 'ChatGPT *bhool* gaya?', look: 'bold' }).svg, /fill="#FFD400">bhool</);
  assert.ok(thumbnailSvg({ still, line: 'x', look: 'badge' }).issues.some((i) => /badge/.test(i)));
  const tiny = { file, width: 720, height: 1280, face: { cx: 360, cy: 600, h: 200 } };
  assert.ok(thumbnailSvg({ still: tiny, line: 'AI ko *card* doge?', look: 'bold' }).issues.some((i) => /enlarged/.test(i)));
  assert.throws(() => thumbnailSvg({ still, line: '   ', look: 'bold' }), /line of text/);
  assert.throws(() => thumbnailSvg({ still, line: 'x', look: 'neon' }), /Unknown look/);
});

test('pro look: his cut-out on the topic background, prop off his face, words below the chin', () => {
  const still = { file: stillFile(W, H), width: W, height: H, face: { cx: 500, cy: 560, h: 520 } };
  const cutout = { file: stillFile(W, H), outline: stillFile(W, H) };
  for (const prop of PROP_NAMES) {
    const { svg, issues } = proThumbnailSvg({ still, cutout, line: 'AI ka *FAKE* source?', badge: '3 CHECKS', prop });
    assert.match(svg, /^<svg[^>]+width="1080" height="1920"/);
    assert.match(svg, /FAKE/);
    assert.match(svg, /3 CHECKS/);
    assert.deepEqual(issues, [], `${prop}: ${issues.join('; ')}`);
    assert.equal(svgToPng(svg).readUInt32BE(16), W);
  }
  assert.match(proThumbnailSvg({ still, cutout, line: 'x', prop: 'paper' }).svg, />FAKE</, 'the paper prop carries its stamp');
  const low = { ...still, face: { cx: 540, cy: 1250, h: 520 } };
  assert.ok(proThumbnailSvg({ still: low, cutout, line: 'ChatGPT *bhool* gaya?', prop: 'chat' }).issues.some((i) => /too low/.test(i)));
  assert.throws(() => proThumbnailSvg({ still, cutout: null, line: 'x' }), /cut-out/);
  assert.throws(() => proThumbnailSvg({ still: { ...still, width: 720, height: 1280 }, cutout, line: 'x' }), /1080×1920/);
  assert.throws(() => propSvg('rocket', { x: 0, y: 0 }), /Unknown prop/);
  assert.equal(propSvg('', { x: 0, y: 0 }), '');
});

test('text from a title is escaped, never markup', () => {
  const file = stillFile(1440, 2560);
  const { svg } = thumbnailSvg({ still: { file, width: 1440, height: 2560, face: { cx: 720, cy: 1150, h: 620 } }, line: 'AI <script> & "you"', look: 'box' });
  assert.ok(!svg.includes('<script>'));
  assert.match(svg, /&lt;script&gt;/);
});
