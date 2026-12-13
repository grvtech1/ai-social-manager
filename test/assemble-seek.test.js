// The exact seek: a part planned from source frame f0 must start on frame f0 (never one later). The source's luma
// carries its frame number (indexed-take-fixture.js), so the joined picture says which source frame each output frame came from.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { ffmpegVersion } from '../src/media/ffmpeg.js';
import { joinArgs, joinTakes } from '../src/media/assemble.js';
import { frameNumbers, indexedTake } from './indexed-take-fixture.js';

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
