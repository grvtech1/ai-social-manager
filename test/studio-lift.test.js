// A face that sits high in the clip is moved down so the cards stay above the eyes. In the studio
// only you move: the designed room fills the whole picture (no dark band on top), and the cut-out
// made for the lifted look is cached apart from the plain one.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { freshDb, settingsFor } from './helpers.js';
import { composeStudio, studioBackdropSvg, studioCacheKey } from '../src/media/matte.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { facePlacement, svgToPng } from '../src/media/slides.js';
import { studioLift } from '../src/media/split.js';
import { matchPlan } from '../src/media/studio-match.js';
import { newId } from '../src/core/util.js';

async function lumaAt(file, t, x, y) {
  const raw = path.join(paths.tmp, `px-${newId('px')}.raw`);
  await ffmpeg(['-ss', t.toFixed(2), '-i', file, '-frames:v', '1', '-vf', `crop=16:16:${x}:${y},format=gray`, '-f', 'rawvideo', raw]);
  const b = fs.readFileSync(raw);
  fs.rmSync(raw, { force: true });
  return b.reduce((a, v) => a + v, 0) / b.length;
}

test('the lift is the push-down in the clip\'s own pixels, and says where the face then is', () => {
  // A 1080×1920 clip with the face at 38 %: the same push-down the frame would have had.
  const full = facePlacement({ iw: 1080, ih: 1920, faceY: 0.38 });
  assert.ok(full.shift > 0);
  assert.deepEqual(studioLift(full, 1920, 0.38), { lift: full.shift, faceY: 0.38 + full.shift / 1920 });
  // A 720×1280 clip is scaled up 1.5× for the frame: the lift in its own pixels is smaller.
  const small = facePlacement({ iw: 720, ih: 1280, faceY: 0.38 });
  const s = studioLift(small, 1280, 0.38);
  assert.equal(s.lift % 2, 0, 'even, for the video encoder');
  assert.ok(Math.abs(s.lift - small.shift / 1.5) <= 2);
  // A face low enough already: nothing moves.
  assert.deepEqual(studioLift(facePlacement({ iw: 1080, ih: 1920, faceY: 0.6 }), 1920, 0.6), { lift: 0, faceY: 0.6 });
});

test('a lifted cut-out has its own cache key; no lift keeps the key clips already have', () => {
  const s = settingsFor(freshDb());
  assert.equal(studioCacheKey('abc', s, 'clear', 'rvm', 0), studioCacheKey('abc', s, 'clear', 'rvm'));
  assert.notEqual(studioCacheKey('abc', s, 'clear', 'rvm', 346), studioCacheKey('abc', s, 'clear', 'rvm'));
});

test('in the studio only you move down: the room still fills the top of the picture', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const settings = settingsFor(freshDb());
  const dir = path.join(paths.tmp, `lift-${Date.now()}`);
  fs.mkdirSync(dir, { recursive: true });
  try {
    // A flat grey-blue "you" and a matte that keeps a centre rectangle (y 320–960 of 1280).
    const clip = path.join(dir, 'cam.mp4');
    await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x445566:s=720x1280:r=30:d=2', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=2', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', clip]);
    const matte = path.join(dir, 'matte.mkv');
    await ffmpeg(['-f', 'lavfi', '-i', 'color=c=black:s=256x448:r=15:d=2', '-vf', 'drawbox=x=64:y=112:w=128:h=224:color=white:t=fill,format=gray', '-c:v', 'ffv1', matte]);
    const backdrop = path.join(dir, 'backdrop.png');
    fs.writeFileSync(backdrop, svgToPng(studioBackdropSvg(settings)));
    const plain = await composeStudio({ dir, video: clip, matte, backdrop, out: path.join(dir, 'plain.mp4') });
    const lifted = await composeStudio({ dir, video: clip, matte, backdrop, out: path.join(dir, 'lifted.mp4'), lift: 200 });
    // You moved down 200 px: where your top was is now the room, and below your old bottom is you.
    assert.ok(await lumaAt(plain, 1, 352, 340) > 70, 'without a lift you start at 320');
    assert.ok(await lumaAt(lifted, 1, 352, 340) < 55, 'lifted, that spot is the studio');
    assert.ok(await lumaAt(lifted, 1, 352, 1100) > 70, 'lifted, you reach down to 1160');
    // The top of the picture is the same studio in both: no dark band.
    const top = [await lumaAt(plain, 1, 100, 40), await lumaAt(lifted, 1, 100, 40)];
    assert.ok(Math.abs(top[0] - top[1]) < 3, `the room on top is unchanged (${top.map((x) => x.toFixed(0)).join(' vs ')})`);
    // The colour-matched studio (the "clear" profile) moves you the same way. A bright "you",
    // since the match grades a mid-grey down close to the room.
    const bright = path.join(dir, 'bright.mp4');
    await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0xd8d8d8:s=720x1280:r=30:d=2', '-pix_fmt', 'yuv420p', bright]);
    const matched = await composeStudio({ dir, video: bright, matte, backdrop, out: path.join(dir, 'matched.mp4'), match: matchPlan({ shadows: 40, mids: 110, highlights: 200 }), lift: 200 });
    const m = [await lumaAt(matched, 1, 352, 340), await lumaAt(matched, 1, 352, 1100), await lumaAt(matched, 1, 100, 40)];
    assert.ok(m[0] < 55 && m[1] > 90, `matched: the room where you were, you lower down (${m.map((x) => x.toFixed(0)).join(', ')})`);
    assert.ok(Math.abs(m[2] - top[0]) < 6, 'matched: the room fills the top too');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
