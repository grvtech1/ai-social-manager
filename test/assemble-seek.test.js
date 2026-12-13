// The exact seek: a part planned from source frame f0 must start on frame f0 (never one later). The source's luma
// carries its frame number (16 + 4 * N), so the joined picture says which source frame each output frame came from.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { joinArgs, joinTakes } from '../src/media/assemble.js';

const SOURCE_FRAMES = 48;
const STEP = 4; // luma per frame: a lossy encode moves a level by a step or two
const PLAIN = 4; // pixels per side of the grey frame we read back

async function indexedTake(dir) {
  const file = path.join(dir, 'indexed.mov');
  await ffmpeg(['-f', 'lavfi', '-i', `color=c=black:s=360x640:r=30:d=${SOURCE_FRAMES / 30 + 0.1}`, '-vf', "geq=lum='16+4*N':cb=128:cr=128,format=yuv420p",
    '-c:v', 'libx264', '-preset', 'ultrafast', '-qp', '0', '-g', '12', '-frames:v', String(SOURCE_FRAMES), file]);
  return file;
}

/** The source frame number of each frame of `video` (from its luma). */
async function frameNumbers(video, dir) {
  const raw = path.join(dir, 'frames.raw');
  await ffmpeg(['-i', video, '-vf', `crop=${PLAIN}:${PLAIN}:0:0,format=yuv420p`, '-f', 'rawvideo', raw]);
  const buf = fs.readFileSync(raw);
  const per = PLAIN * PLAIN * 3 / 2; // yuv420p: the luma plane comes first
  return Array.from({ length: buf.length / per }, (_, i) => Math.round((buf[i * per] - 16) / STEP));
}

test('a part planned from source frame f0 starts on frame f0, whatever f0 mod 3 is', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  fs.mkdirSync(paths.tmp, { recursive: true });
  const dir = fs.mkdtempSync(path.join(paths.tmp, 'join-seek-'));
  try {
    const take = await indexedTake(dir);
    const wrong = [];
    for (let f0 = 1; f0 <= 12; f0 += 1) {
      const n = 9;
      const out = path.join(dir, `seek${f0}.mp4`);
      await joinTakes({ segments: [{ file: take, in: f0 / 30, out: (f0 + n) / 30, f0, f1: f0 + n, frames: n }], out, preset: 'ultrafast' });
      const got = await frameNumbers(out, dir);
      if (got[0] !== f0 || got[1] !== f0 + 1) wrong.push(`f0 ${f0} (mod 3 = ${f0 % 3}) starts ${got}`);
    }
    assert.deepEqual(wrong, [], 'every part starts on its planned first frame');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('joinArgs: -ss is rounded down to the millisecond, never up past the frame', () => {
  const at = (inSeconds) => { const a = joinArgs([{ file: 'a.mp4', in: inSeconds, out: inSeconds + 1 }], { 'a.mp4': { hdr: false, audio: false } }, 'o.mp4'); return a[a.indexOf('-ss') + 1]; };
  assert.equal(at(2 / 30), '0.066');
  assert.equal(at(3 / 30), '0.100', 'a frame time that is exact in milliseconds is kept');
  assert.equal(at(1 / 30), '0.033');
  assert.equal(at(0), '0.000');
  assert.equal(at(90 / 30), '3.000');
});
