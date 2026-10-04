// Haze removal for washed-out camera clips (a dirty lens, or a bright wall behind you).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { defaultSettings } from './helpers.js';
import { paths, ensureDataDirs } from '../src/config.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { HAZE, darkLevel, hazeFilter, hazeLevels } from '../src/media/haze.js';
import { MATTE_EDGES, STUDIO_GRADES, edgeFor, studioCacheKey } from '../src/media/matte.js';
import { STUDIO_GRADE_NAMES } from '../src/content/package-schema.js';

test('a clip with normal blacks is left alone', () => {
  assert.equal(hazeLevels(30), null, 'blacks 14 codes above video black are ordinary');
  assert.equal(hazeFilter(30), null);
  assert.equal(hazeLevels(Number.NaN), null);
});

test('a washed-out clip gets its black point, contrast and colour back', () => {
  const lv = hazeLevels(76);
  assert.equal(lv.offset, 76 - 16 - HAZE.margin, 'the haze above video black, less a safety margin');
  assert.ok(lv.gain > 1.3 && lv.gain < 1.6, `gain ${lv.gain}`);
  // The darkest part of the picture lands just above video black, never below it.
  const mapped = 16 + (76 - 16 - lv.offset) * lv.gain;
  assert.ok(mapped >= 16 && mapped <= 16 + HAZE.margin * lv.gain + 0.01, `black lands at ${mapped}`);
  const f = hazeFilter(76);
  assert.match(f, /^lutyuv=/);
  // Haze is added light: taking it out scales colour by the same gain as brightness.
  assert.equal(f.split(`*${lv.gain}`).length - 1, 3, 'luma and both chroma planes use one gain');
  assert.match(f, /eq=gamma=1\.\d+/);
});

test('extreme readings are capped so a dark scene is never blown out', () => {
  const lv = hazeLevels(200);
  assert.equal(lv.gain, HAZE.maxGain);
  assert.ok(lv.offset <= HAZE.maxOffset);
  assert.ok(lv.gamma <= 1 + HAZE.maxGammaLift + 1e-9);
});

test('the colour profiles offered in the app are the ones the compositor knows', () => {
  assert.deepEqual(Object.keys(STUDIO_GRADES).sort(), [...STUDIO_GRADE_NAMES].sort());
  assert.ok(STUDIO_GRADE_NAMES.includes('clear'));
});

test('a bright room behind a darker person gets the tighter cut-out edge', () => {
  assert.equal(edgeFor({ youLuma: 119, roomLuma: 232 }), 'tightest', 'a glaring wall (the 507 recording)');
  assert.equal(edgeFor({ youLuma: 110, roomLuma: 160 }), 'tight', 'a bright wall');
  assert.ok(MATTE_EDGES.tightest.erode > MATTE_EDGES.tight.erode);
  assert.equal(edgeFor({ youLuma: 110, roomLuma: 60 }), 'normal', 'dark room');
  assert.equal(edgeFor({ youLuma: 120, roomLuma: 140 }), 'normal', 'a little brighter is not a glowing wall');
  assert.equal(edgeFor({ youLuma: null, roomLuma: null }), 'normal', 'nothing measured');
  assert.equal(edgeFor(), 'normal');
  assert.ok(MATTE_EDGES.tight.erode > MATTE_EDGES.normal.erode && MATTE_EDGES.tight.cut > MATTE_EDGES.normal.cut);
});

test('the studio cache keeps earlier cut-outs and separates the haze profile', () => {
  const s = defaultSettings();
  assert.notEqual(studioCacheKey('abc', s, 'clear'), studioCacheKey('abc', s, 'crisp'));
  assert.equal(studioCacheKey('abc', s, 'neutral'), studioCacheKey('abc', s), 'neutral is still the default profile');
  assert.throws(() => studioCacheKey('abc', s, 'sepia'), /colour profile/);
});

test('measures a hazy clip and clears it (real frames)', { skip: !ffmpegVersion() && 'FFmpeg not installed', timeout: 120_000 }, async () => {
  ensureDataDirs();
  const dir = fs.mkdtempSync(path.join(paths.data, 'haze-'));
  const hazy = path.join(dir, 'hazy.mp4');
  const clean = path.join(dir, 'clean.mp4');
  // A picture with true blacks (black ground, a white and a blue block), then the same with a
  // veil of light over it (blacks lifted 60 codes, everything flattened).
  const src = ['-f', 'lavfi', '-i', 'color=c=black:s=360x640:r=30:d=2'];
  const picture = 'drawbox=x=40:y=60:w=280:h=200:color=white:t=fill,drawbox=x=40:y=320:w=280:h=200:color=0x3355AA:t=fill,scale=out_range=tv,format=yuv420p';
  const enc = ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '12', '-pix_fmt', 'yuv420p', '-color_range', 'tv'];
  await ffmpeg([...src, '-vf', picture, ...enc, clean], { cwd: dir });
  await ffmpeg([...src, '-vf', `${picture},lutyuv=y='16+60+(val-16)*0.68':u='128+(val-128)*0.68':v='128+(val-128)*0.68'`, ...enc, hazy], { cwd: dir });
  const [cleanLevel, hazyLevel] = [await darkLevel(clean), await darkLevel(hazy)];
  assert.ok(cleanLevel < 16 + HAZE.margin + HAZE.minOffset, `clean clip reads ${cleanLevel}`);
  assert.ok(hazyLevel > 65 && hazyLevel < 90, `hazy clip reads ${hazyLevel}`);
  assert.equal(hazeFilter(cleanLevel), null);
  const fixed = path.join(dir, 'fixed.mp4');
  await ffmpeg(['-i', hazy, '-vf', hazeFilter(hazyLevel), ...enc, fixed], { cwd: dir });
  const after = await darkLevel(fixed);
  // 60 codes of veil before; now within 20 of black (the safety margin plus the mid-tone lift).
  assert.ok(after <= 36, `blacks after clearing: ${after}`);
  assert.ok(after >= 16, 'nothing pushed below video black');
  fs.rmSync(dir, { recursive: true, force: true });
});
